import { acessoDaEmpresa } from '../lib/conta.ts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Banco } from '../db.ts';
import { emTransacao } from '../db.ts';
import { ErroHttp } from '../lib/erros.ts';
import { aceitarConvite, consultarConvite } from '../lib/convite-usuario.ts';
import { pedirCodigo, redefinirSenha } from '../lib/redefinir-senha.ts';
import { conferirSenha, gerarHashSenha } from '../lib/senha.ts';
import { esquemaDerrubar, esquemaEmail, esquemaSenha } from '../esquemas.ts';
import { empresaPublica, usuarioPublico } from '../formatos.ts';
import { abrirSessao, acessoDoNavegador, apagarSessao, criarTokenMcp, exigir, gravarSessao } from '../sessao.ts';
import { encerrarAcesso, sairDoAcesso } from '../lib/acessos.ts';
import { config } from '../config.ts';
import { consumirEntrada, criarEntradaDeNovo } from '../lib/entrada-conta.ts';
import { auditar } from '../auditoria.ts';
import { destinoPermitido, emitirCodigo, renovar, revogarConexoes, segredoConfere, trocarCodigo } from '../lib/oauth-mcp.ts';

const MSG_LOGIN = 'E-mail ou senha incorretos.';
/** Versão em vigor dos Termos e da Privacidade (a mesma do site e do Agrega Conta). Mudou o texto, mude a data: todos aceitam de novo. */
export const VERSAO_LEGAL = process.env.VERSAO_LEGAL || '2026-12-13-minuta';

/** Entrada pelo Agrega Conta com o login em uso: a mensagem e o botão que derruba o outro acesso. O script só desabilita o botão no envio. */
const paginaEmUso = (mensagem: string, codigo: string) => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Agrega ERP</title>
<body style="font-family:sans-serif;max-width:480px;margin:24px auto;padding:0 16px;line-height:1.5;color:#1f2328;background:#fff">
<p role="alert">${mensagem}</p>
<form action="/api/auth/conta"><input type="hidden" name="c" value="${codigo}"><input type="hidden" name="derrubar" value="true">
<button style="width:100%;min-height:52px;padding:0 18px;border:2px solid #1f2328;border-radius:12px;background:transparent;color:inherit;font:600 16px sans-serif;cursor:pointer">Derrubar o outro acesso e entrar</button></form>
<p style="font-size:14px;color:#4a4f57">O botão vale por 5 minutos. Depois disso, volte ao Agrega Conta e clique em Acessar de novo.</p>
<script src="/entrada-em-uso.js" defer></script>`;

export function rotasAuth(banco: Banco) {
  return async function (app: FastifyInstance) {
    const corpoPostEntrar = z.object({ email: esquemaEmail, senha: z.string().min(1, 'Informe a senha.'), derrubar: esquemaDerrubar });
    app.post(
      '/entrar',
      { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: corpoPostEntrar } },
      async (req, reply) => {
        const dados = corpoPostEntrar.parse(req.body);
        const r = await banco.query(
          `SELECT u.*, e.ativo AS empresa_ativa, e.modulos_contratados FROM usuarios u
             LEFT JOIN empresas e ON e.id = u.empresa_id
            WHERE lower(u.email) = $1 AND u.excluido_em IS NULL AND NOT u.suporte_agrega`,
          [dados.email],
        );
        const u = r.rows[0];
        // Mesmo tempo de resposta e mesma mensagem para e-mail inexistente ou senha errada.
        const ok = u ? await conferirSenha(dados.senha, u.senha_hash) : await conferirSenha(dados.senha, 'scrypt$16384$8$1$AAAA$AAAA');
        if (!u || !ok || !u.ativo) throw new ErroHttp(401, MSG_LOGIN);
        if (u.empresa_id && !u.empresa_ativa) throw new ErroHttp(403, 'O acesso desta empresa está suspenso.');
        await abrirSessao(banco, req, reply, { id: u.id, perfil: u.perfil, empresaId: u.empresa_id, sessaoVersao: u.sessao_versao }, 'senha', dados.derrubar);
        return { usuario: usuarioPublico(u, u.empresa_id ? u.modulos_contratados : undefined) };
      },
    );

    // "Esqueci a senha": o código de 6 dígitos vai por e-mail. A resposta é sempre a mesma, exista ou não o e-mail.
    const corpoEsqueci = z.object({ email: esquemaEmail });
    app.post('/esqueci', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } }, schema: { body: corpoEsqueci } }, async (req) => {
      await pedirCodigo(banco, corpoEsqueci.parse(req.body).email);
      return { ok: true, mensagem: 'Se o e-mail estiver cadastrado, enviamos um código de 6 dígitos. Ele vale por 15 minutos.' };
    });

    const corpoRedefinir = z.object({ email: esquemaEmail, codigo: z.string().regex(/^\d{6}$/, 'O código tem 6 números.'), novaSenha: esquemaSenha });
    app.post('/redefinir', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } }, schema: { body: corpoRedefinir } }, async (req) => {
      const d = corpoRedefinir.parse(req.body);
      await redefinirSenha(banco, d.email, d.codigo, d.novaSenha, (c, usuarioId) => revogarConexoes(c, usuarioId));
      return { ok: true };
    });

    // Convite por e-mail: a tela mostra quem foi convidado; ao aceitar, a pessoa cria a própria senha e já entra.
    app.get<{ Params: { token: string } }>('/convite/:token', { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req) => {
      return { convite: await consultarConvite(banco, req.params.token) };
    });
    const corpoAceitar = z.object({ senha: esquemaSenha, derrubar: esquemaDerrubar });
    app.post<{ Params: { token: string } }>(
      '/convite/:token/aceitar',
      { config: { rateLimit: { max: 20, timeWindow: '1 hour' } }, schema: { body: corpoAceitar } },
      async (req, reply) => {
        const dados = corpoAceitar.parse(req.body);
        const u = await aceitarConvite(banco, req.params.token, dados.senha);
        const e = u.empresa_id ? (await banco.query('SELECT ativo, modulos_contratados FROM empresas WHERE id = $1', [u.empresa_id])).rows[0] : null;
        if (e && !e.ativo) throw new ErroHttp(403, 'O acesso desta empresa está suspenso.');
        await abrirSessao(banco, req, reply, { id: u.id, perfil: u.perfil, empresaId: u.empresa_id, sessaoVersao: u.sessao_versao }, 'convite', dados.derrubar);
        return { usuario: usuarioPublico(u, e?.modulos_contratados) };
      },
    );

    // Entrada direta pelo Agrega Conta: o link de uso único (60 segundos) vira a sessão e leva à tela inicial.
    app.get<{ Querystring: { c?: string; derrubar?: string } }>('/conta', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
      reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer');
      const e = await consumirEntrada(banco, String(req.query.c ?? ''));
      const u = e
        ? (await banco.query(
            `SELECT u.id, u.perfil, u.empresa_id, u.sessao_versao, u.ativo, emp.ativo AS empresa_ativa FROM usuarios u JOIN empresas emp ON emp.id = u.empresa_id
              WHERE u.id = $1 AND u.excluido_em IS NULL`,
            [e.usuarioId],
          )).rows[0]
        : null;
      if (!u || !u.ativo || !u.empresa_ativa || u.empresa_id !== e!.empresaId) {
        return reply.code(410).type('text/html; charset=utf-8').send('<!doctype html><meta charset="utf-8"><title>Agrega ERP</title><p style="font-family:sans-serif">Este link de acesso já foi usado ou venceu. Volte ao Agrega Conta e clique em Acessar de novo.</p>');
      }
      // O dono segue a regra de um acesso por login; o Suporte Agrega tem acesso próprio, que não barra nem é barrado.
      try {
        await abrirSessao(banco, req, reply, { id: u.id, perfil: u.perfil, empresaId: u.empresa_id, sessaoVersao: u.sessao_versao }, e!.como === 'suporte' ? 'suporte' : 'agrega_conta', req.query.derrubar === 'true');
      } catch (erro) {
        if (!(erro instanceof ErroHttp) || erro.dados?.codigo !== 'login_em_uso') throw erro;
        return reply.code(409).type('text/html; charset=utf-8').send(paginaEmUso(erro.message, await criarEntradaDeNovo(banco, e!)));
      }
      await auditar(banco, { empresaId: u.empresa_id, usuarioId: u.id, acao: 'entrar', entidade: 'entrada_pelo_conta', entidadeId: u.id, depois: { como: e!.como } });
      return reply.redirect('/');
    });

    app.post('/sair', async (req, reply) => {
      apagarSessao(reply);
      const a = acessoDoNavegador(req);
      if (a) await sairDoAcesso(banco, a.usuarioId, a.sid);
      return { ok: true };
    });

    // A tela avisa que há alguém usando (toque, tecla ou rolagem), no máximo uma vez por minuto. Quem grava o uso é o guarda.
    app.post('/atividade', { preHandler: exigir(banco) }, async () => ({ ok: true }));

    app.get('/eu', { preHandler: exigir(banco) }, async (req) => {
      const u = (await banco.query('SELECT * FROM usuarios WHERE id = $1', [req.usuario!.id])).rows[0];
      // Dentro do ambiente de teste, o administrador do sistema aparece como o dono da empresa de teste (a mesma troca do guarda).
      const { ambienteTeste, adminSistema } = req.usuario!;
      if (ambienteTeste && adminSistema) Object.assign(u, { perfil: 'dono', empresa_id: req.usuario!.empresaId });
      let empresa = null;
      let contratados: string[] | undefined;
      if (u.empresa_id) {
        const e = (await banco.query('SELECT * FROM empresas WHERE id = $1', [u.empresa_id])).rows[0];
        empresa = e ? empresaPublica(e) : null;
        contratados = e?.modulos_contratados;
      }
      // Avisos de cobrança do Agrega Conta (faixa, popup); sem Conta configurado ou sem vínculo, não há aviso.
      const cobranca = u.empresa_id && u.perfil !== 'admin_sistema' && !ambienteTeste ? await acessoDaEmpresa(u.empresa_id) : null;
      const aceitou = (await banco.query('SELECT 1 FROM aceites_termos WHERE usuario_id = $1 AND versao = $2 LIMIT 1', [u.id, VERSAO_LEGAL])).rowCount! > 0;
      return { usuario: usuarioPublico(u, contratados), empresa, cobranca: cobranca?.vinculado ? cobranca : null, termosPendente: !aceitou && !u.suporte_agrega, versaoLegal: VERSAO_LEGAL, ambienteTeste: ambienteTeste ? { podeSair: adminSistema } : null };
    });

    // Aceite dos Termos de Uso e da Política de Privacidade: grava versão, data, IP e navegador.
    const corpoAceite = z.object({ aceite: z.literal(true, { errorMap: () => ({ message: 'É preciso aceitar para continuar.' }) }) });
    app.post('/aceitar-termos', { preHandler: exigir(banco), schema: { body: corpoAceite } }, async (req) => {
      corpoAceite.parse(req.body);
      await banco.query('INSERT INTO aceites_termos (usuario_id, versao, ip, user_agent) VALUES ($1, $2, $3, $4)', [req.usuario!.id, VERSAO_LEGAL, req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300)]);
      return { ok: true, versao: VERSAO_LEGAL };
    });

    const corpoPutSenha = z.object({ senhaAtual: z.string().min(1, 'Informe a senha atual.'), novaSenha: esquemaSenha });
    app.put('/senha', { preHandler: exigir(banco), schema: { body: corpoPutSenha } }, async (req, reply) => {
      const dados = corpoPutSenha.parse(req.body);
      if (dados.novaSenha === dados.senhaAtual) throw new ErroHttp(400, 'A nova senha precisa ser diferente da senha atual.');
      const u = (await banco.query('SELECT senha_hash FROM usuarios WHERE id = $1', [req.usuario!.id])).rows[0];
      if (!(await conferirSenha(dados.senhaAtual, u.senha_hash))) throw new ErroHttp(400, 'A senha atual não confere.');
      // Senha nova soma um na versão da sessão: todo token emitido antes (cookie de outro aparelho, Bearer do servidor MCP) deixa de valer.
      // E encerra as conexões de assistentes (Claude, ChatGPT): cada um pede o login de novo. As duas coisas na mesma transação.
      const novoHash = await gerarHashSenha(dados.novaSenha);
      const versao = await emTransacao(banco, async (c) => {
        const v = (await c.query('UPDATE usuarios SET senha_hash = $1, senha_provisoria = false, sessao_versao = sessao_versao + 1, atualizado_em = now() WHERE id = $2 RETURNING sessao_versao', [novoHash, req.usuario!.id])).rows[0].sessao_versao as number;
        await revogarConexoes(c, req.usuario!.id);
        // O acesso deste navegador continua. Trocada por fora dele (assistente), o acesso aberto é encerrado como os outros.
        if (!req.sessaoPorCookie) await encerrarAcesso(c, req.usuario!.id, 'senha_nova', req.usuario!.id);
        return v;
      });
      // Quem trocou continua logado neste navegador, com um token da versão nova.
      if (req.sessaoPorCookie) gravarSessao(reply, { id: req.usuario!.id, empresaId: req.usuario!.empresaId, perfil: req.usuario!.perfil, sessaoVersao: versao, sid: req.sessao!.sid! });
      return { ok: true };
    });

    // ----- OAuth do servidor MCP (assistentes de IA), no mesmo desenho do AIRO -----
    // Os nomes dos campos (code, token, refreshToken) seguem o contrato do AIRO, que o servidor MCP espera.

    // A tela /oauth/authorize confere o endereço de retorno antes de mostrar o login e antes de voltar com "cancelado".
    app.get<{ Querystring: { redirect_uri?: string } }>('/oauth-destino', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => ({
      permitido: destinoPermitido(req.query.redirect_uri, config.mcpCallbacks),
    }));

    // Login da tela de autorização: confere e-mail e senha e devolve um código de uso único (60 s). Não cria sessão no navegador.
    const corpoOauthLogin = z.object({ email: esquemaEmail, senha: z.string().min(1, 'Informe a senha.'), redirectUri: z.string().max(500) });
    app.post(
      '/oauth-login',
      {
        // No preHandler, para o corpo já existir: 5 tentativas por endereço + e-mail a cada 15 minutos.
        preHandler: app.rateLimit({ max: 5, timeWindow: '15 minutes', keyGenerator: (req) => `${req.ip}:${String((req.body as { email?: unknown } | null)?.email ?? '').trim().toLowerCase()}` }),
        schema: { body: corpoOauthLogin },
      },
      async (req) => {
        const dados = corpoOauthLogin.parse(req.body);
        if (!destinoPermitido(dados.redirectUri, config.mcpCallbacks)) throw new ErroHttp(400, 'Endereço de retorno não autorizado.');
        const u = (
          await banco.query(
            `SELECT u.id, u.senha_hash, u.ativo, u.empresa_id, u.senha_provisoria, e.ativo AS empresa_ativa FROM usuarios u
               LEFT JOIN empresas e ON e.id = u.empresa_id
              WHERE lower(u.email) = $1 AND u.excluido_em IS NULL AND NOT u.suporte_agrega`,
            [dados.email],
          )
        ).rows[0];
        // Mesmo tempo de resposta e mesma mensagem para e-mail inexistente ou senha errada.
        const ok = u ? await conferirSenha(dados.senha, u.senha_hash) : await conferirSenha(dados.senha, 'scrypt$16384$8$1$AAAA$AAAA');
        if (!u || !ok || !u.ativo) throw new ErroHttp(401, MSG_LOGIN);
        if (!u.empresa_id) throw new ErroHttp(403, 'A conexão com assistentes é para usuários de uma construtora.');
        if (!u.empresa_ativa) throw new ErroHttp(403, 'O acesso desta empresa está suspenso.');
        if (u.senha_provisoria) throw new ErroHttp(403, 'Entre no Agrega e troque a senha inicial antes de conectar um assistente.');
        return emitirCodigo(banco, u.id, dados.redirectUri);
      },
    );

    // Servidor MCP → API: troca o código de uso único pelo token de sessão e pelo token de renovação.
    // As duas rotas abaixo são só do servidor MCP, que se identifica com o segredo compartilhado (MCP_API_SECRET).
    const exigirServidorMcp = (req: { headers: Record<string, unknown> }) => {
      // 503 = este servidor não tem o segredo configurado; 401 com `codigo` = o segredo apresentado não confere.
      // O servidor MCP trata os dois como falha de configuração, não como sessão encerrada: ninguém é desconectado por isso.
      if (!config.mcpApiSecret) throw new ErroHttp(503, 'A conexão com assistentes não está configurada neste servidor.');
      if (!segredoConfere(req.headers['x-mcp-secret'], config.mcpApiSecret)) throw new ErroHttp(401, 'Servidor MCP não autorizado.', { codigo: 'servidor_mcp_nao_autorizado' });
    };

    const corpoOauthTroca = z.object({ code: z.string().min(32).max(128), redirectUri: z.string().max(500) });
    app.post('/oauth-exchange', { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } }, schema: { body: corpoOauthTroca } }, async (req) => {
      exigirServidorMcp(req);
      const dados = corpoOauthTroca.parse(req.body);
      const r = await trocarCodigo(banco, dados.code, dados.redirectUri, req.ip);
      if (!r) throw new ErroHttp(400, 'Código inválido, vencido ou já usado. Refaça o login.');
      await banco.query('UPDATE usuarios SET ultimo_acesso = now() WHERE id = $1', [r.usuario.id]);
      return { token: criarTokenMcp(r.usuario), refreshToken: r.refreshToken };
    });

    // Servidor MCP → API: renova o token de sessão sem envolver o usuário. O token de renovação usado deixa de valer.
    const corpoOauthRenova = z.object({ refreshToken: z.string().min(32).max(128) });
    app.post('/oauth-refresh', { config: { rateLimit: { max: 60, timeWindow: '15 minutes' } }, schema: { body: corpoOauthRenova } }, async (req) => {
      exigirServidorMcp(req);
      const r = await renovar(banco, corpoOauthRenova.parse(req.body).refreshToken, req.ip);
      if (!r) throw new ErroHttp(401, 'Conexão encerrada. Faça o login de novo.');
      return { token: criarTokenMcp(r.usuario), refreshToken: r.refreshToken };
    });
  };
}
