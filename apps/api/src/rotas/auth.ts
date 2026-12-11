import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Banco } from '../db.ts';
import { emTransacao } from '../db.ts';
import { ErroHttp } from '../lib/erros.ts';
import { conferirSenha, gerarHashSenha } from '../lib/senha.ts';
import { esquemaEmail, esquemaSenha } from '../esquemas.ts';
import { empresaPublica, usuarioPublico } from '../formatos.ts';
import { aparelhoBloqueado, apagarSessao, COOKIE_APARELHO, criarTokenSessao, exigir, exigirSessaoBasica, gravarSessao } from '../sessao.ts';
import { randomBytes } from 'node:crypto';
import { assinarDesafio, lerDesafio, paraB64u, verificarAssercao, verificarRegistro, type DesafioGuardado } from '../lib/webauthn.ts';
import { config } from '../config.ts';
import { destinoPermitido, emitirCodigo, renovar, revogarConexoes, segredoConfere, trocarCodigo } from '../lib/oauth-mcp.ts';

const MSG_LOGIN = 'E-mail ou senha incorretos.';

/** Estado do aparelho desta requisição: tem desbloqueio cadastrado e, se tiver, está bloqueado? */
async function estadoAparelhoDesta(banco: Banco, req: import('fastify').FastifyRequest): Promise<{ cadastrado: boolean; bloqueado: boolean }> {
  const credencial = req.sessaoPorCookie ? req.cookies?.[COOKIE_APARELHO] : undefined;
  if (!credencial || !req.sessao) return { cadastrado: false, bloqueado: false };
  const r = await banco.query('SELECT 1 FROM usuario_aparelhos WHERE usuario_id = $1 AND credencial_id = $2', [req.sessao.sub, credencial]);
  const cadastrado = r.rows.length > 0;
  return { cadastrado, bloqueado: cadastrado && (await aparelhoBloqueado(banco, req)) };
}

export function rotasAuth(banco: Banco) {
  return async function (app: FastifyInstance) {
    const corpoPostEntrar = z.object({ email: esquemaEmail, senha: z.string().min(1, 'Informe a senha.') });
    app.post(
      '/entrar',
      { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: corpoPostEntrar } },
      async (req, reply) => {
        const dados = corpoPostEntrar.parse(req.body);
        const r = await banco.query(
          `SELECT u.*, e.ativo AS empresa_ativa, e.modulos_contratados FROM usuarios u
             LEFT JOIN empresas e ON e.id = u.empresa_id
            WHERE lower(u.email) = $1 AND u.excluido_em IS NULL`,
          [dados.email],
        );
        const u = r.rows[0];
        // Mesmo tempo de resposta e mesma mensagem para e-mail inexistente ou senha errada.
        const ok = u ? await conferirSenha(dados.senha, u.senha_hash) : await conferirSenha(dados.senha, 'scrypt$16384$8$1$AAAA$AAAA');
        if (!u || !ok || !u.ativo) throw new ErroHttp(401, MSG_LOGIN);
        if (u.empresa_id && !u.empresa_ativa) throw new ErroHttp(403, 'O acesso desta empresa está suspenso.');
        await banco.query('UPDATE usuarios SET ultimo_acesso = now() WHERE id = $1', [u.id]);
        // A senha é a alternativa ao aparelho: entrar com ela também libera o aparelho agora.
        gravarSessao(reply, { id: u.id, perfil: u.perfil, empresaId: u.empresa_id, sessaoVersao: u.sessao_versao, desbloqueioEm: Math.floor(Date.now() / 1000) });
        return { usuario: usuarioPublico(u, u.empresa_id ? u.modulos_contratados : undefined) };
      },
    );

    app.post('/sair', async (_req, reply) => {
      apagarSessao(reply);
      return { ok: true };
    });

    app.get('/eu', { preHandler: exigirSessaoBasica(banco) }, async (req) => {
      const u = (await banco.query('SELECT * FROM usuarios WHERE id = $1', [req.usuario!.id])).rows[0];
      let empresa = null;
      let contratados: string[] | undefined;
      if (u.empresa_id) {
        const e = (await banco.query('SELECT * FROM empresas WHERE id = $1', [u.empresa_id])).rows[0];
        empresa = e ? empresaPublica(e) : null;
        contratados = e?.modulos_contratados;
      }
      return { usuario: usuarioPublico(u, contratados), empresa, aparelho: await estadoAparelhoDesta(banco, req) };
    });

    // ---------- desbloqueio pelo aparelho (WebAuthn, sem biblioteca externa) ----------
    const NOME_DESAFIO = 'agrega_desafio';
    const CAMINHO_APARELHO = '/api/auth/aparelho';
    const origem = config.origemPublica;
    const rpId = origem ? new URL(origem).hostname : '';
    const exigirConfigurado = () => {
      if (!origem) throw new ErroHttp(503, 'O desbloqueio pelo aparelho não está configurado neste ambiente.');
    };
    const corpoRegistro = z.object({
      nome: z.string().trim().max(60).optional(),
      resposta: z.object({ attestationObject: z.string().min(1).max(20000), clientDataJSON: z.string().min(1).max(5000) }),
    });
    const corpoAssercao = z.object({
      id: z.string().min(1).max(500),
      resposta: z.object({ authenticatorData: z.string().min(1).max(2000), clientDataJSON: z.string().min(1).max(5000), signature: z.string().min(1).max(500) }),
    });
    const DURACAO_DESAFIO = 300;
    const gravarDesafio = (reply: import('fastify').FastifyReply, dados: DesafioGuardado) => {
      reply.setCookie(NOME_DESAFIO, assinarDesafio(dados, config.jwtSecret), { path: CAMINHO_APARELHO, httpOnly: true, sameSite: 'strict', secure: config.cookieSeguro, maxAge: DURACAO_DESAFIO });
    };
    const lerDesafioDaRequisicao = (req: import('fastify').FastifyRequest, p: DesafioGuardado['p'], usuarioId: string): string => {
      const d = lerDesafio(req.cookies?.[NOME_DESAFIO], config.jwtSecret, Math.floor(Date.now() / 1000));
      if (!d || d.p !== p || d.u !== usuarioId) throw new ErroHttp(400, 'A operação expirou. Tente de novo.');
      return d.d;
    };
    const SENHA_DE_NOVO = 'Não foi possível confirmar o aparelho. Entre com a senha.';

    app.get('/aparelho', { preHandler: exigirSessaoBasica(banco) }, async (req) => ({ disponivel: !!origem, ...(await estadoAparelhoDesta(banco, req)) }));

    app.post('/aparelho/cadastro/opcoes', { preHandler: exigirSessaoBasica(banco) }, async (req, reply) => {
      exigirConfigurado();
      const u = req.usuario!;
      const desafio = paraB64u(randomBytes(32));
      gravarDesafio(reply, { d: desafio, p: 'cadastro', u: u.id, exp: Math.floor(Date.now() / 1000) + DURACAO_DESAFIO });
      const existentes = (await banco.query('SELECT credencial_id FROM usuario_aparelhos WHERE usuario_id = $1', [u.id])).rows;
      return {
        challenge: desafio,
        rp: { id: rpId, name: 'Agrega Construtoras' },
        user: { id: paraB64u(Buffer.from(u.id)), name: u.email, displayName: u.nome },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        attestation: 'none',
        timeout: 60000,
        excludeCredentials: existentes.map((r) => ({ type: 'public-key', id: r.credencial_id })),
      };
    });

    app.post('/aparelho/cadastro', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, preHandler: exigirSessaoBasica(banco), schema: { body: corpoRegistro } }, async (req, reply) => {
      exigirConfigurado();
      const dados = corpoRegistro.parse(req.body);
      const u = req.usuario!;
      const desafio = lerDesafioDaRequisicao(req, 'cadastro', u.id);
      reply.clearCookie(NOME_DESAFIO, { path: CAMINHO_APARELHO });
      let registro: ReturnType<typeof verificarRegistro>;
      try {
        registro = verificarRegistro(dados.resposta, { desafio, origem, rpId });
      } catch {
        throw new ErroHttp(400, SENHA_DE_NOVO);
      }
      try {
        await banco.query(
          'INSERT INTO usuario_aparelhos (usuario_id, credencial_id, chave_publica, contador, nome) VALUES ($1, $2, $3, $4, $5)',
          [u.id, registro.credencialId, JSON.stringify(registro.chave), registro.contador, dados.nome || 'Aparelho'],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new ErroHttp(409, 'Este aparelho já está cadastrado.');
        throw e;
      }
      reply.setCookie(COOKIE_APARELHO, registro.credencialId, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.cookieSeguro, maxAge: 60 * 60 * 24 * 365 });
      // Quem acabou de cadastrar acabou de usar a biometria: o aparelho já sai desbloqueado.
      gravarSessao(reply, { id: u.id, perfil: u.perfil, empresaId: u.empresaId, sessaoVersao: req.sessao?.ver ?? 0, inicio: req.sessao?.ini, desbloqueioEm: Math.floor(Date.now() / 1000) });
      return { ok: true };
    });

    app.post('/aparelho/desbloqueio/opcoes', { preHandler: exigirSessaoBasica(banco) }, async (req, reply) => {
      exigirConfigurado();
      const u = req.usuario!;
      const credencial = req.cookies?.[COOKIE_APARELHO];
      const r = credencial ? await banco.query('SELECT 1 FROM usuario_aparelhos WHERE usuario_id = $1 AND credencial_id = $2', [u.id, credencial]) : null;
      if (!credencial || !r?.rows.length) throw new ErroHttp(404, 'Este aparelho não tem desbloqueio cadastrado.');
      const desafio = paraB64u(randomBytes(32));
      gravarDesafio(reply, { d: desafio, p: 'desbloqueio', u: u.id, exp: Math.floor(Date.now() / 1000) + DURACAO_DESAFIO });
      return { challenge: desafio, rpId, allowCredentials: [{ type: 'public-key', id: credencial }], userVerification: 'required', timeout: 60000 };
    });

    app.post('/aparelho/desbloqueio', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, preHandler: exigirSessaoBasica(banco), schema: { body: corpoAssercao } }, async (req, reply) => {
      exigirConfigurado();
      const dados = corpoAssercao.parse(req.body);
      const u = req.usuario!;
      const desafio = lerDesafioDaRequisicao(req, 'desbloqueio', u.id);
      reply.clearCookie(NOME_DESAFIO, { path: CAMINHO_APARELHO });
      const credencial = req.cookies?.[COOKIE_APARELHO];
      if (!credencial || credencial !== dados.id) throw new ErroHttp(401, SENHA_DE_NOVO);
      const linha = (await banco.query('SELECT id, chave_publica, contador FROM usuario_aparelhos WHERE usuario_id = $1 AND credencial_id = $2', [u.id, credencial])).rows[0];
      if (!linha) throw new ErroHttp(401, SENHA_DE_NOVO);
      let verificado: ReturnType<typeof verificarAssercao>;
      try {
        verificado = verificarAssercao(dados.resposta, linha.chave_publica, Number(linha.contador), { desafio, origem, rpId });
      } catch {
        throw new ErroHttp(401, SENHA_DE_NOVO);
      }
      await banco.query('UPDATE usuario_aparelhos SET contador = $2, ultimo_uso_em = now() WHERE id = $1', [linha.id, verificado.contador]);
      gravarSessao(reply, { id: u.id, perfil: u.perfil, empresaId: u.empresaId, sessaoVersao: req.sessao?.ver ?? 0, inicio: req.sessao?.ini, desbloqueioEm: Math.floor(Date.now() / 1000) });
      return { ok: true };
    });

    // Remover o desbloqueio deste aparelho exige o próprio desbloqueio (senão quem tiver a sessão desativaria a trava).
    app.delete('/aparelho', { preHandler: exigirSessaoBasica(banco) }, async (req, reply) => {
      if (await aparelhoBloqueado(banco, req)) throw new ErroHttp(423, 'Desbloqueie o aparelho para continuar.', { aparelhoBloqueado: true });
      const credencial = req.cookies?.[COOKIE_APARELHO];
      if (credencial) await banco.query('DELETE FROM usuario_aparelhos WHERE usuario_id = $1 AND credencial_id = $2', [req.usuario!.id, credencial]);
      reply.clearCookie(COOKIE_APARELHO, { path: '/' });
      return { ok: true };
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
        return v;
      });
      // Quem trocou continua logado neste navegador, com um token da versão nova.
      if (req.sessaoPorCookie) gravarSessao(reply, { id: req.usuario!.id, empresaId: req.usuario!.empresaId, perfil: req.usuario!.perfil, sessaoVersao: versao });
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
              WHERE lower(u.email) = $1 AND u.excluido_em IS NULL`,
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
      return { token: criarTokenSessao(r.usuario), refreshToken: r.refreshToken };
    });

    // Servidor MCP → API: renova o token de sessão sem envolver o usuário. O token de renovação usado deixa de valer.
    const corpoOauthRenova = z.object({ refreshToken: z.string().min(32).max(128) });
    app.post('/oauth-refresh', { config: { rateLimit: { max: 60, timeWindow: '15 minutes' } }, schema: { body: corpoOauthRenova } }, async (req) => {
      exigirServidorMcp(req);
      const r = await renovar(banco, corpoOauthRenova.parse(req.body).refreshToken, req.ip);
      if (!r) throw new ErroHttp(401, 'Conexão encerrada. Faça o login de novo.');
      return { token: criarTokenSessao(r.usuario), refreshToken: r.refreshToken };
    });
  };
}
