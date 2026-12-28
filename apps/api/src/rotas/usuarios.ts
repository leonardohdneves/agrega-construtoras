import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { esquemaAlterarUsuario, esquemaNovoUsuario } from '../esquemas.ts';
import { usuarioPublico } from '../formatos.ts';
import { ErroHttp, naoEncontrado, semPermissao } from '../lib/erros.ts';
import { MODULOS_PADRAO } from '../lib/modulos.ts';
import { limitesVigentes, SQL_EM_TESTE } from '../lib/teste.ts';
import { MSG_OUTRO_ADMINISTRADOR, MSG_SO_DONO_ADMINISTRADOR, MSG_SO_DONO_GESTOR, PERFIS_EMPRESA, podeGerenciarPerfil, podeGerenciarUsuario, podeAcumular } from '../lib/perfis.ts';
import { gerarHashSenha } from '../lib/senha.ts';
import { encerrarAcesso, MINUTOS_SEM_USO } from '../lib/acessos.ts';
import { SENHA_PENDENTE, VALIDADE_CONVITE_DIAS, cancelarConvites, criarConvite, emailConvite } from '../lib/convite-usuario.ts';
import { NOMES_PERFIL } from '../lib/perfis.ts';
import type { Perfil } from '../lib/token.ts';
import { empresaDo, exigir, gravarSessao } from '../sessao.ts';
import { revogarConexoes } from '../lib/oauth-mcp.ts';
import { configEmail, enviarEmSegundoPlano } from '../lib/email.ts';

/** Só administradores (o dono sempre é) cadastram usuários e definem os acessos. */
function exigirAdministrador(req: FastifyRequest) {
  if (!req.usuario?.administrador) throw new ErroHttp(403, 'Só administradores cadastram usuários e definem os acessos.');
}

/** Lista igual ao padrão do perfil vira null (segue o padrão se o padrão mudar). */
/** Módulos do contrato da empresa (undefined = sem empresa, todos valem). */
async function modulosDaEmpresa(banco: Banco, empresaId: string): Promise<string[] | undefined> {
  return (await banco.query('SELECT modulos_contratados FROM empresas WHERE id = $1', [empresaId])).rows[0]?.modulos_contratados;
}

/** Confere o limite de usuários ativos do contrato antes de ativar mais um. */
async function limiteUsuarios(c: Cliente, empresaId: string) {
  const e = (await c.query(`SELECT limite_usuarios, ${SQL_EM_TESTE} AS em_teste FROM empresas WHERE id = $1 FOR UPDATE`, [empresaId])).rows[0];
  const lim = limitesVigentes({ limite_obras: null, limite_usuarios: e?.limite_usuarios ?? null, em_teste: !!e?.em_teste });
  if (!lim.usuarios) return;
  const n = (await c.query('SELECT count(*)::int AS n FROM usuarios WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL AND NOT suporte_agrega', [empresaId])).rows[0].n;
  if (n >= lim.usuarios) throw new ErroHttp(403, lim.emTeste ? `Durante o período de teste, a construtora pode ter até ${lim.usuarios} usuários ativos. Para mais pessoas, contrate um plano.` : `Seu contrato permite até ${lim.usuarios} usuários ativos. Desative um usuário ou amplie o contrato.`);
}

/** No ambiente de teste nenhum e-mail sai: o link do convite volta na resposta, para quem convidou abrir ou copiar. */
const linkNoTeste = (req: { usuario: { ambienteTeste: boolean } | null }, token: string) => (req.usuario?.ambienteTeste ? { linkConvite: `${configEmail().appUrl}/convite/${token}` } : {});

/** Manda o e-mail do convite (se o envio de e-mails estiver ligado). Devolve se saiu. */
async function enviarConvite(banco: Banco, u: Record<string, any>, token: string, porId: string, empresaId: string): Promise<boolean> {
  const cfg = configEmail();
  if (!cfg.ativo) return false;
  const e = (await banco.query('SELECT coalesce(nullif(nome_fantasia, \'\'), razao_social) AS nome FROM empresas WHERE id = $1', [empresaId])).rows[0];
  const quem = (await banco.query('SELECT nome FROM usuarios WHERE id = $1', [porId])).rows[0];
  const perfil = (NOMES_PERFIL as Record<string, string>)[u.perfil] ?? u.perfil;
  enviarEmSegundoPlano(
    emailConvite({ nome: u.nome, email: u.email, empresa: e?.nome ?? 'sua empresa', quemCadastrou: quem?.nome ?? 'O administrador', perfil, link: `${cfg.appUrl}/convite/${token}`, dias: VALIDADE_CONVITE_DIAS }, cfg),
    cfg,
  );
  return true;
}

/** Durante o período de teste, cada perfil tem no máximo um usuário ativo (ignorarId: o próprio usuário, na troca de perfil). */
async function perfilLivreNoTeste(c: Cliente, empresaId: string, perfil: Perfil, ignorarId?: string) {
  const e = (await c.query(`SELECT ${SQL_EM_TESTE} AS em_teste FROM empresas WHERE id = $1`, [empresaId])).rows[0];
  if (!e?.em_teste) return;
  const ocupado = (
    await c.query(
      `SELECT nome FROM usuarios WHERE empresa_id = $1 AND (perfil = $2 OR perfil_secundario = $2) AND ativo AND excluido_em IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid) LIMIT 1`,
      [empresaId, perfil, ignorarId ?? null],
    )
  ).rows[0];
  if (ocupado) throw new ErroHttp(403, `Durante o período de teste, cada perfil tem um único usuário ativo. O perfil ${perfil} já é usado por ${ocupado.nome}.`);
}

const MSG_DONO_LEITOR = 'O dono não pode ser somente leitor: ele responde pela empresa. Mude o perfil antes.';
const MSG_ACUMULO ='Só dá para acumular dois perfis diferentes entre Comprador, Financeiro, Administrativo, Vendedor e Orçamentista.';

function normalizarModulos(perfil: Perfil, modulos: string[] | null | undefined) {
  if (modulos === undefined) return undefined;
  if (modulos === null || perfil === 'dono' || perfil === 'terceirizado') return null;
  const padrao = [...MODULOS_PADRAO[perfil]].sort().join(',');
  const lista = [...new Set(modulos)].sort();
  return lista.join(',') === padrao ? null : lista;
}

/** Contratos que o terceirizado acompanha (substitui a lista). Só contratos da própria empresa. */
async function gravarContratos(c: Cliente, empresaId: string, usuarioId: string, ids: string[]) {
  const unicos = [...new Set(ids)];
  const ok = (await c.query('SELECT count(*)::int AS n FROM contratos WHERE id = ANY($1::uuid[]) AND empresa_id = $2', [unicos, empresaId])).rows[0].n;
  if (ok !== unicos.length) throw new ErroHttp(400, 'Escolha só contratos desta empresa.');
  await c.query('DELETE FROM usuarios_contratos WHERE usuario_id = $1', [usuarioId]);
  for (const id of unicos) await c.query('INSERT INTO usuarios_contratos (usuario_id, contrato_id) VALUES ($1, $2)', [usuarioId, id]);
}

export function rotasUsuarios(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.get('/', { preHandler: exigir(banco, ...PERFIS_EMPRESA) }, async (req) => {
      if (!req.usuario!.administrador && !['dono', 'gestor'].includes(req.usuario!.perfil)) throw semPermissao();
      const r = await banco.query(
        `SELECT * FROM usuarios WHERE empresa_id = $1 AND excluido_em IS NULL AND NOT suporte_agrega
          ORDER BY ativo DESC, array_position(ARRAY['dono','gestor','orcamentista','engenheiro_obra','mestre_obra','comprador','financeiro','administrativo','vendedor','almoxarife','terceirizado','operador_usina','laboratorista','motorista']::perfil[], perfil), nome`,
        [empresaDo(req)],
      );
      const contratados = (await banco.query('SELECT modulos_contratados FROM empresas WHERE id = $1', [empresaDo(req)])).rows[0]?.modulos_contratados;
      const convites = new Map<string, { expiraEm: Date; vencido: boolean }>();
      for (const c of (
        await banco.query(
          `SELECT DISTINCT ON (c.usuario_id) c.usuario_id, c.expira_em, c.expira_em <= now() AS vencido
             FROM convites_usuario c JOIN usuarios u ON u.id = c.usuario_id
            WHERE u.empresa_id = $1 AND u.senha_hash = $2 AND c.aceito_em IS NULL AND c.cancelado_em IS NULL
            ORDER BY c.usuario_id, c.criado_em DESC`,
          [empresaDo(req), SENHA_PENDENTE],
        )
      ).rows) convites.set(c.usuario_id, { expiraEm: c.expira_em, vencido: c.vencido });
      // Quem está com acesso aberto agora: só para quem administra os usuários.
      const abertos = new Map<string, { aparelho: string | null; abertoEm: Date; ultimoUso: Date; emUso: boolean }>();
      if (req.usuario!.administrador) {
        for (const a of (
          await banco.query(
            `SELECT usuario_id, aparelho, aberto_em, ultimo_uso, ultimo_uso > now() - make_interval(mins => $2) AS em_uso
               FROM acessos WHERE empresa_id = $1 AND tipo = 'pessoal' AND encerrado_em IS NULL`,
            [empresaDo(req), MINUTOS_SEM_USO],
          )
        ).rows) abertos.set(a.usuario_id, { aparelho: a.aparelho, abertoEm: a.aberto_em, ultimoUso: a.ultimo_uso, emUso: a.em_uso });
      }
      return {
        usuarios: r.rows.map((u) => ({
          ...usuarioPublico(u, contratados),
          convitePendente: u.senha_hash === SENHA_PENDENTE,
          acessoAberto: abertos.get(u.id) ?? null,
          conviteExpiraEm: convites.get(u.id)?.expiraEm ?? null,
          conviteVencido: u.senha_hash === SENHA_PENDENTE && (convites.get(u.id)?.vencido ?? true),
        })),
        padrao: MODULOS_PADRAO,
      };
    });

    /** Contratos vigentes para ligar a um terceirizado, e os já ligados a cada usuário. */
    app.get('/contratos', { preHandler: exigir(banco, ...PERFIS_EMPRESA) }, async (req) => {
      exigirAdministrador(req);
      const empresaId = empresaDo(req);
      const contratos = await banco.query(
        `SELECT k.id, k.numero, k.objeto, f.razao_social AS fornecedor, o.codigo AS obra
           FROM contratos k JOIN fornecedores f ON f.id = k.fornecedor_id LEFT JOIN obras o ON o.id = k.obra_id
          WHERE k.empresa_id = $1 AND (k.status = 'vigente' OR EXISTS (SELECT 1 FROM usuarios_contratos uc WHERE uc.contrato_id = k.id))
          ORDER BY f.razao_social, k.numero`,
        [empresaId],
      );
      const ligados = await banco.query('SELECT uc.usuario_id, uc.contrato_id FROM usuarios_contratos uc JOIN usuarios u ON u.id = uc.usuario_id WHERE u.empresa_id = $1', [empresaId]);
      return {
        contratos: contratos.rows.map((k) => ({ id: k.id as string, numero: Number(k.numero), objeto: k.objeto as string, fornecedor: k.fornecedor as string, obra: (k.obra as string | null) ?? null })),
        usuarios: ligados.rows.map((l) => ({ usuarioId: l.usuario_id as string, contratoId: l.contrato_id as string })),
      };
    });

    app.post('/', { preHandler: exigir(banco, ...PERFIS_EMPRESA), schema: { body: esquemaNovoUsuario } }, async (req, reply) => {
      exigirAdministrador(req);
      const d = esquemaNovoUsuario.parse(req.body);
      if (!podeGerenciarPerfil(req.usuario!.perfil, d.perfil)) throw d.perfil === 'gestor' ? new ErroHttp(403, MSG_SO_DONO_GESTOR) : semPermissao();
      // Só o dono dá a marca de administrador (e, com ela, a alçada de administrador nas aprovações).
      if (d.administrador && d.perfil !== 'dono' && req.usuario!.perfil !== 'dono') throw new ErroHttp(403, MSG_SO_DONO_ADMINISTRADOR);
      if (d.perfilSecundario && !podeAcumular(d.perfil, d.perfilSecundario)) throw new ErroHttp(400, MSG_ACUMULO);
      if (d.somenteLeitura && d.perfil === 'dono') throw new ErroHttp(400, MSG_DONO_LEITOR);
      const empresaId = empresaDo(req);
      let token = '';
      const novo = await emTransacao(banco, async (c) => {
        await limiteUsuarios(c, empresaId);
        await perfilLivreNoTeste(c, empresaId, d.perfil);
        if (d.perfilSecundario) await perfilLivreNoTeste(c, empresaId, d.perfilSecundario);
        const u = (
          await c.query(
            `INSERT INTO usuarios (empresa_id, nome, email, senha_hash, perfil, telefone_whatsapp, administrador, modulos, senha_provisoria, perfil_secundario, somente_leitura)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, $9, $10) RETURNING *`,
            [empresaId, d.nome, d.email, SENHA_PENDENTE, d.perfil, d.telefoneWhatsapp, d.perfil === 'dono' || (d.administrador && !d.somenteLeitura && d.perfil !== 'terceirizado'), normalizarModulos(d.perfil, d.modulos) ?? null, d.perfilSecundario ?? null, d.somenteLeitura],
          )
        ).rows[0];
        if (d.perfil === 'terceirizado') await gravarContratos(c, empresaId, u.id, d.contratoIds ?? []);
        token = (await criarConvite(c, u.id, req.usuario!.id)).token;
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'usuarios', entidadeId: u.id, depois: { ...u, senha_hash: undefined } });
        return u;
      });
      const enviado = !req.usuario!.ambienteTeste && await enviarConvite(banco, novo, token, req.usuario!.id, empresaId);
      reply.code(201);
      return { usuario: { ...usuarioPublico(novo, await modulosDaEmpresa(banco, empresaId)), convitePendente: true, conviteVencido: false }, conviteEnviado: enviado, ...linkNoTeste(req, token) };
    });

    /** Reenvia o convite: o link anterior deixa de valer e o prazo recomeça. */
    app.post<{ Params: { id: string } }>('/:id/convite', { preHandler: exigir(banco, ...PERFIS_EMPRESA) }, async (req) => {
      exigirAdministrador(req);
      const empresaId = empresaDo(req);
      let token = '';
      const u = await emTransacao(banco, async (c) => {
        const x = (await c.query('SELECT * FROM usuarios WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL AND NOT suporte_agrega FOR UPDATE', [req.params.id, empresaId])).rows[0];
        if (!x) throw naoEncontrado('Usuário');
        if (x.senha_hash !== SENHA_PENDENTE) throw new ErroHttp(400, 'Esta pessoa já criou a senha. Se ela esqueceu, use "Esqueci a senha" na tela de entrada.');
        if (!podeGerenciarUsuario(req.usuario!, x)) throw new ErroHttp(403, MSG_OUTRO_ADMINISTRADOR);
        token = (await criarConvite(c, x.id, req.usuario!.id)).token;
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'usuarios', entidadeId: x.id, depois: { convite: 'reenviado' } });
        return x;
      });
      return { ok: true, conviteEnviado: !req.usuario!.ambienteTeste && (await enviarConvite(banco, u, token, req.usuario!.id, empresaId)), ...linkNoTeste(req, token) };
    });

    /** Encerra o acesso aberto da pessoa (esqueceu de sair, aparelho perdido). Ela pode entrar de novo em seguida, com a senha dela. */
    app.post<{ Params: { id: string } }>('/:id/encerrar-acesso', { preHandler: exigir(banco, ...PERFIS_EMPRESA) }, async (req) => {
      exigirAdministrador(req);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const x = (await c.query('SELECT * FROM usuarios WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL AND NOT suporte_agrega FOR UPDATE', [req.params.id, empresaId])).rows[0];
        if (!x) throw naoEncontrado('Usuário');
        if (x.id === req.usuario!.id) throw new ErroHttp(400, 'Para encerrar o seu próprio acesso, use Sair.');
        if (!podeGerenciarUsuario(req.usuario!, x)) throw new ErroHttp(403, 'Só o dono encerra o acesso do dono, de um gestor ou de outro administrador.');
        if (!(await encerrarAcesso(c, x.id, 'administrador', req.usuario!.id))) throw new ErroHttp(400, 'Esta pessoa não está com acesso aberto.');
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'encerrar', entidade: 'acessos', entidadeId: x.id, depois: { usuario: x.nome } });
      });
      return { ok: true };
    });

    /** Cancela o convite: quem nunca entrou sai da lista (e do limite do contrato); o link deixa de valer. */
    app.delete<{ Params: { id: string } }>('/:id/convite', { preHandler: exigir(banco, ...PERFIS_EMPRESA) }, async (req) => {
      exigirAdministrador(req);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const x = (await c.query('SELECT * FROM usuarios WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL AND NOT suporte_agrega FOR UPDATE', [req.params.id, empresaId])).rows[0];
        if (!x) throw naoEncontrado('Usuário');
        if (x.senha_hash !== SENHA_PENDENTE) throw new ErroHttp(400, 'Esta pessoa já criou a senha. Para tirar o acesso, desative o usuário.');
        if (!podeGerenciarUsuario(req.usuario!, x)) throw new ErroHttp(403, MSG_OUTRO_ADMINISTRADOR);
        await cancelarConvites(c, x.id);
        await c.query('UPDATE usuarios SET ativo = false, excluido_em = now(), atualizado_em = now() WHERE id = $1', [x.id]);
        await encerrarAcesso(c, x.id, 'desativado', req.usuario!.id);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'usuarios', entidadeId: x.id, antes: { ...x, senha_hash: undefined } });
      });
      return { ok: true };
    });

    app.patch<{ Params: { id: string } }>('/:id', { preHandler: exigir(banco, ...PERFIS_EMPRESA), schema: { body: esquemaAlterarUsuario } }, async (req, reply) => {
      exigirAdministrador(req);
      const d = esquemaAlterarUsuario.parse(req.body);
      const empresaId = empresaDo(req);
      const eu = req.usuario!;
      const atualizado = await emTransacao(banco, async (c) => {
        const antes = (
          await c.query('SELECT * FROM usuarios WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL AND NOT suporte_agrega FOR UPDATE', [req.params.id, empresaId])
        ).rows[0];
        if (!antes) throw naoEncontrado('Usuário');
        if (d.ativo === true && !antes.ativo) {
          await limiteUsuarios(c, empresaId);
          await perfilLivreNoTeste(c, empresaId, d.perfil ?? antes.perfil, antes.id);
        }
        if (antes.ativo && d.perfil && d.perfil !== antes.perfil) await perfilLivreNoTeste(c, empresaId, d.perfil, antes.id);
        // Administrador que não é dono não mexe no dono, em gestor nem em outro administrador (nem na senha deles).
        if (!podeGerenciarUsuario(eu, antes)) throw new ErroHttp(403, MSG_OUTRO_ADMINISTRADOR);
        if (d.perfil && d.perfil !== antes.perfil && !podeGerenciarPerfil(eu.perfil, d.perfil)) throw d.perfil === 'gestor' ? new ErroHttp(403, MSG_SO_DONO_GESTOR) : semPermissao();
        if (eu.perfil !== 'dono' && d.administrador !== undefined && d.administrador !== !!antes.administrador) throw new ErroHttp(403, MSG_SO_DONO_ADMINISTRADOR);
        if (antes.id === eu.id && ((d.perfil && d.perfil !== antes.perfil) || d.ativo === false || d.administrador === false || (d.somenteLeitura !== undefined && d.somenteLeitura !== !!antes.somente_leitura) || d.modulos !== undefined || (d.perfilSecundario !== undefined && d.perfilSecundario !== antes.perfil_secundario))) {
          throw new ErroHttp(400, 'Você não pode mudar o próprio perfil, acesso ou módulos.');
        }
        const deixaDeSerDono = antes.perfil === 'dono' && ((d.perfil && d.perfil !== 'dono') || d.ativo === false);
        if (deixaDeSerDono) {
          const donos = await c.query(
            `SELECT count(*)::int AS n FROM usuarios WHERE empresa_id = $1 AND perfil = 'dono' AND ativo AND excluido_em IS NULL AND NOT suporte_agrega`,
            [empresaId],
          );
          if (donos.rows[0].n <= 1) throw new ErroHttp(400, 'A empresa precisa ter pelo menos um dono ativo.');
        }
        const perfilFinal: Perfil = d.perfil ?? antes.perfil;
        // Sem mandar o segundo perfil, ele fica; sai sozinho se não combinar com o novo principal.
        const secundario: Perfil | null =
          d.perfilSecundario !== undefined ? d.perfilSecundario : antes.perfil_secundario && podeAcumular(perfilFinal, antes.perfil_secundario) ? antes.perfil_secundario : null;
        if (secundario && !podeAcumular(perfilFinal, secundario)) throw new ErroHttp(400, MSG_ACUMULO);
        if (secundario && secundario !== antes.perfil_secundario && (antes.ativo || d.ativo === true)) await perfilLivreNoTeste(c, empresaId, secundario, antes.id);
        // Mudou o perfil sem mandar módulos: volta para o padrão do novo perfil.
        const modulos = d.modulos !== undefined ? normalizarModulos(perfilFinal, d.modulos) : d.perfil && d.perfil !== antes.perfil ? null : undefined;
        const leitor = d.somenteLeitura ?? !!antes.somente_leitura;
        if (leitor && perfilFinal === 'dono') throw new ErroHttp(400, MSG_DONO_LEITOR);
        // Leitor não administra: sai da administração ao virar leitor.
        const administrador = perfilFinal === 'dono' ? true : leitor || perfilFinal === 'terceirizado' ? false : d.administrador;
        const hash = d.senha ? await gerarHashSenha(d.senha) : null;
        const depois = (
          await c.query(
            `UPDATE usuarios SET
               nome = COALESCE($3, nome),
               perfil = COALESCE($4::perfil, perfil),
               ativo = COALESCE($5, ativo),
               telefone_whatsapp = CASE WHEN $6::boolean THEN $7 ELSE telefone_whatsapp END,
               senha_hash = COALESCE($8, senha_hash),
               sessao_versao = sessao_versao + CASE WHEN $8::text IS NOT NULL THEN 1 ELSE 0 END,
               senha_provisoria = CASE WHEN $12::boolean THEN true ELSE senha_provisoria END,
               administrador = COALESCE($9, administrador),
               modulos = CASE WHEN $10::boolean THEN $11::text[] ELSE modulos END,
               perfil_secundario = $13::perfil,
               somente_leitura = $14::boolean,
               atualizado_em = now()
             WHERE id = $1 AND empresa_id = $2 RETURNING *`,
            [antes.id, empresaId, d.nome ?? null, d.perfil ?? null, d.ativo ?? null, 'telefoneWhatsapp' in (req.body as object), d.telefoneWhatsapp ?? null, hash,
              administrador ?? null, modulos !== undefined, modulos ?? null, !!hash && antes.id !== eu.id, secundario, leitor],
          )
        ).rows[0];
        if (perfilFinal !== 'terceirizado') await c.query('DELETE FROM usuarios_contratos WHERE usuario_id = $1', [antes.id]);
        else if (d.contratoIds) await gravarContratos(c, empresaId, antes.id, d.contratoIds);
        // Senha redefinida: os tokens de sessão do usuário deixam de valer (sessao_versao) e as conexões de assistentes são encerradas (P20).
        if (hash) await revogarConexoes(c, antes.id);
        if (hash) await cancelarConvites(c, antes.id);
        // Acesso aberto: cai com a senha redefinida (menos o de quem trocou a própria senha neste navegador) e com o usuário desativado.
        if (antes.ativo && !depois.ativo) await encerrarAcesso(c, antes.id, 'desativado', eu.id);
        else if (hash && !(antes.id === eu.id && req.sessaoPorCookie)) await encerrarAcesso(c, antes.id, 'senha_nova', eu.id);
        await auditar(c, { empresaId, usuarioId: eu.id, acao: 'alterar', entidade: 'usuarios', entidadeId: antes.id, antes, depois });
        return depois;
      });
      // Quem redefiniu a própria senha por aqui continua logado neste navegador.
      if (d.senha && atualizado.id === eu.id && req.sessaoPorCookie) gravarSessao(reply, { id: eu.id, empresaId, perfil: atualizado.perfil, sessaoVersao: atualizado.sessao_versao, sid: req.sessao!.sid! });
      return { usuario: usuarioPublico(atualizado, await modulosDaEmpresa(banco, empresaId)) };
    });
  };
}
