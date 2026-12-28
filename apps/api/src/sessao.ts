// Sessão: lê o cookie em toda requisição e oferece o guarda `exigir(...)` para as rotas.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.ts';
import type { Banco } from './db.ts';
import { naoAutenticado, semPermissao, ErroHttp } from './lib/erros.ts';
import { acessoDaEmpresa } from './lib/conta.ts';
import { empresaDeTeste } from './lib/ambiente-teste.ts';
import { contextoAtual } from './lib/contextoRequisicao.ts';
import { lerToken, criarToken, type DadosSessao, type Perfil } from './lib/token.ts';
import { abrirAcesso, acessoEncerrado, contaComoUso, hashSid, lerAparelho, registrarUso, type ComoEntrou } from './lib/acessos.ts';
import { acessoPermitido, contratoComBase, listaDoUsuario, modulosEfetivos, type Modulo } from './lib/modulos.ts';

export const COOKIE_SESSAO = 'agrega_sessao';
const VALIDADE = 60 * 60 * 12; // 12 horas
/** Passada a metade da validade, o cookie é trocado por outro na própria resposta: quem está usando não cai no meio do trabalho. */
const RENOVAR_FALTANDO = VALIDADE / 2;
/** Teto da renovação: depois de 30 dias do login, a sessão vence e pede o login de novo. */
const SESSAO_MAXIMA = 60 * 60 * 24 * 30;

export type UsuarioSessao = {
  id: string;
  nome: string;
  email: string;
  perfil: Perfil;
  perfilSecundario?: Perfil | null;
  empresaId: string | null;
  administrador: boolean;
  /** Só consulta: qualquer pedido que altere dados é recusado pela guarda. */
  somenteLeitura: boolean;
  modulos: Modulo[];
  senhaProvisoria: boolean;
  /** A empresa em uso é a do ambiente de teste: sem cobrança e sem mensagem para fora. */
  ambienteTeste: boolean;
  /** É o login do administrador do sistema, mesmo quando ele está dentro do ambiente de teste (onde o perfil vira 'dono'). */
  adminSistema: boolean;
};

/** Enquanto a senha inicial não for trocada, só estas rotas respondem. */
const ROTAS_COM_SENHA_PROVISORIA = new Set(['GET /api/auth/eu', 'PUT /api/auth/senha', 'POST /api/auth/sair', 'POST /api/auth/atividade']);

declare module 'fastify' {
  interface FastifyRequest {
    sessao: DadosSessao | null;
    /** A sessão veio do cookie do navegador (e não do Bearer do servidor MCP)? Só a do cookie é renovada aqui. */
    sessaoPorCookie: boolean;
    usuario: UsuarioSessao | null;
  }
}

export function instalarSessao(app: FastifyInstance): void {
  app.decorateRequest('sessao', null);
  app.decorateRequest('usuario', null);
  app.decorateRequest('sessaoPorCookie', false);
  app.addHook('onRequest', async (req) => {
    // Navegador: cookie. Servidor MCP: token próprio no cabeçalho `Authorization: Bearer`.
    const { token, porCookie } = tokenDoPedido(req);
    const dados = lerToken(token, config.jwtSecret);
    // Sem acesso aberto (sid), só vale o token emitido para o servidor MCP, e só no cabeçalho.
    req.sessao = dados && (dados.sid || (dados.mcp && !porCookie)) ? dados : null;
    req.sessaoPorCookie = porCookie && !!req.sessao;
  });
}

function tokenDoPedido(req: FastifyRequest): { token: string | undefined; porCookie: boolean } {
  const cookie = req.cookies?.[COOKIE_SESSAO];
  return { token: cookie ?? /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1], porCookie: !!cookie };
}

/** De quem é o acesso que este navegador apresenta, mesmo com o cookie já vencido. Não dá acesso a nada: serve para sair e para entrar de novo. */
export function acessoDoNavegador(req: FastifyRequest): { usuarioId: string; sid: string } | null {
  const dados = lerToken(tokenDoPedido(req).token, config.jwtSecret, null);
  return dados?.sid ? { usuarioId: dados.sub, sid: dados.sid } : null;
}

/** Quem é o dono do token, em que versão de sessão ele está (usuarios.sessao_versao) e quando a sessão começou. */
export type DonoDoToken = Pick<UsuarioSessao, 'id' | 'empresaId' | 'perfil'> & { sessaoVersao?: number; inicio?: number };

/** Token do navegador (12 horas): vai no cookie e leva o código do acesso aberto. */
export function criarTokenSessao(u: DonoDoToken & { sid: string }): string {
  const agora = Math.floor(Date.now() / 1000);
  return criarToken({ sub: u.id, emp: u.empresaId, per: u.perfil, ver: u.sessaoVersao ?? 0, ini: u.inicio ?? agora, sid: u.sid }, config.jwtSecret, VALIDADE, agora);
}

/** Token do servidor MCP (12 horas): vai no corpo da resposta do OAuth, marcado como dele e sem acesso aberto. */
export function criarTokenMcp(u: DonoDoToken): string {
  const agora = Math.floor(Date.now() / 1000);
  return criarToken({ sub: u.id, emp: u.empresaId, per: u.perfil, ver: u.sessaoVersao ?? 0, ini: agora, mcp: true }, config.jwtSecret, VALIDADE, agora);
}

/**
 * Entrada de quem já provou quem é (senha, biometria, convite, Agrega Conta): abre o acesso e grava o cookie.
 * Com o login em uso em outro aparelho, lança 409 e nada muda; com `derrubar`, encerra o outro acesso e entra.
 */
export async function abrirSessao(banco: Banco, req: FastifyRequest, reply: FastifyReply, u: DonoDoToken, como: ComoEntrou, derrubar = false): Promise<void> {
  const sid = await abrirAcesso(banco, { usuarioId: u.id, empresaId: u.empresaId, como, aparelho: lerAparelho(req.headers['user-agent']), sidAtual: acessoDoNavegador(req)?.sid, derrubar });
  await banco.query('UPDATE usuarios SET ultimo_acesso = now() WHERE id = $1', [u.id]);
  gravarSessao(reply, { ...u, sid });
}

export function gravarSessao(reply: FastifyReply, u: DonoDoToken & { sid: string }): void {
  const token = criarTokenSessao(u);
  reply.setCookie(COOKIE_SESSAO, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSeguro,
    maxAge: VALIDADE,
  });
}

export function apagarSessao(reply: FastifyReply): void {
  reply.clearCookie(COOKIE_SESSAO, { path: '/' });
}

/**
 * Caminho da rota que respondeu, montado a partir do padrão registrado (ex.: /api/eng/obras/:id) e dos parâmetros.
 * Toda decisão de acesso usa este caminho, nunca o `req.url` cru: o Fastify decodifica %XX para achar a rota
 * (/api/%66in → /api/fin), mas o req.url continua com %66 e enganaria a comparação por prefixo (P04).
 * Os parâmetros entram codificados, para um %2F não virar uma barra no meio do caminho.
 */
export function caminhoDaRota(req: FastifyRequest): string {
  const padrao = req.routeOptions?.url;
  if (!padrao) return '';
  const params = (req.params ?? {}) as Record<string, string>;
  return padrao.replace(/:([A-Za-z0-9_]+)/g, (_t, nome: string) => encodeURIComponent(params[nome] ?? ''));
}

/**
 * Usuário somente leitura: só consulta. Passam os métodos de leitura, a conta do próprio usuário (/api/auth: sair, trocar a senha,
 * chaves de acesso) e dois POST que apenas calculam e devolvem o resultado, sem gravar (leitura do 3D e cálculo da proposta).
 */
const POST_QUE_SO_LE = new Set(['/api/eng/ifc/geometria', '/api/com/obra-propostas/calcular']);
export function consultaPermitidaAoLeitor(metodo: string, caminho: string): boolean {
  if (metodo === 'GET' || metodo === 'HEAD' || metodo === 'OPTIONS') return true;
  if (caminho.startsWith('/api/auth/')) return true;
  return metodo === 'POST' && POST_QUE_SO_LE.has(caminho.replace(/\/$/, ''));
}

/** Guarda de rota: exige usuário ativo e, se informados, um dos perfis. */
export function exigir(banco: Banco, ...perfis: Perfil[]) {
  return async function (req: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!req.sessao) throw naoAutenticado();
    const r = await banco.query(
      `SELECT u.id, u.nome, u.email, u.perfil, u.perfil_secundario, u.empresa_id, u.ativo, u.administrador, u.somente_leitura, u.modulos, u.senha_provisoria, u.sessao_versao, u.suporte_agrega, e.ativo AS empresa_ativa, e.modulos_contratados, e.ambiente_teste AS empresa_teste,
              a.id AS acesso_id, a.encerrado_em AS acesso_encerrado_em, a.motivo AS acesso_motivo, a.ambiente_teste AS acesso_teste, a.ultimo_uso < now() - interval '1 minute' AS acesso_uso_antigo
         FROM usuarios u LEFT JOIN empresas e ON e.id = u.empresa_id LEFT JOIN acessos a ON a.sid_hash = $2 AND a.usuario_id = u.id
        WHERE u.id = $1 AND u.excluido_em IS NULL`,
      [req.sessao.sub, req.sessao.sid ? hashSid(req.sessao.sid) : null],
    );
    const u = r.rows[0];
    if (!u || !u.ativo) throw naoAutenticado();
    // Acesso único por login: o cookie só vale enquanto o acesso dele estiver aberto (o token do servidor MCP não tem acesso).
    if (req.sessao.sid) {
      if (!u.acesso_id) throw naoAutenticado();
      if (u.acesso_encerrado_em) throw acessoEncerrado(u.acesso_motivo);
    }
    // Token emitido antes da última troca de senha não vale mais (P20).
    if ((req.sessao.ver ?? 0) !== (u.sessao_versao ?? 0)) throw naoAutenticado();
    // Dentro do ambiente de teste, o administrador do sistema é o dono da empresa de teste e nada além disso:
    // as rotas de administrador e as empresas clientes ficam fora do alcance até ele sair.
    const adminSistema = u.perfil === 'admin_sistema';
    if (adminSistema && u.acesso_teste) {
      const teste = await empresaDeTeste(banco);
      if (!teste) throw naoAutenticado();
      Object.assign(u, { perfil: 'dono', perfil_secundario: null, somente_leitura: false, empresa_id: teste.id, empresa_ativa: teste.ativo, modulos_contratados: teste.modulos_contratados, empresa_teste: true });
    }
    if (u.empresa_id && !u.empresa_ativa) throw new ErroHttp(403, 'O acesso desta empresa está suspenso.');
    if (u.acesso_uso_antigo && contaComoUso(req.method, caminhoDaRota(req))) await registrarUso(banco, u.acesso_id);
    const somenteLeitura = !!u.somente_leitura && u.perfil !== 'dono';
    const terceirizado = u.perfil === 'terceirizado';
    const administrador = !terceirizado && !somenteLeitura && (u.perfil === 'dono' || u.perfil === 'gestor' || !!u.administrador);
    const lista = listaDoUsuario(u.perfil, u.modulos, u.perfil === 'dono' || u.perfil === 'gestor' || !!u.administrador, u.perfil_secundario);
    // Sem empresa (administrador do sistema) não há contrato; com empresa, vale o que foi vendido.
    const contratados = u.empresa_id ? contratoComBase(u.modulos_contratados) : undefined;
    const senhaProvisoria = !!u.senha_provisoria;
    req.usuario = { id: u.id, nome: u.nome, email: u.email, perfil: u.perfil, perfilSecundario: u.perfil_secundario ?? null, empresaId: u.empresa_id, administrador, somenteLeitura, modulos: modulosEfetivos(u.perfil, lista, contratados), senhaProvisoria, ambienteTeste: !!u.empresa_teste, adminSistema };
    // Registro de atividades: quem está logado nesta requisição (o Suporte Agrega aparece com esse nome).
    const ctx = contextoAtual();
    if (ctx) ctx.usuario = { id: u.id, nome: u.suporte_agrega ? 'Suporte Agrega' : u.nome };
    if (senhaProvisoria && !ROTAS_COM_SENHA_PROVISORIA.has(`${req.method} ${caminhoDaRota(req)}`)) {
      throw new ErroHttp(403, 'Troque a senha inicial para continuar.', { senhaProvisoria: true });
    }
    // Terceirizado é gente de fora da empresa: só a área dele e a própria conta, não importa o que a rota permita.
    if (terceirizado && !/^\/api\/(terceiro|auth)\//.test(caminhoDaRota(req))) throw semPermissao();
    if (somenteLeitura && !consultaPermitidaAoLeitor(req.method, caminhoDaRota(req))) {
      throw new ErroHttp(403, 'Seu acesso é somente leitura: você pode consultar as telas, mas não alterar nada. Fale com o gestor da empresa.', { somenteLeitura: true });
    }
    // Cobrança (Agrega Conta): assinatura em somente leitura (atraso de 10 dias ou mais) recusa tudo que altera dados. O administrador do sistema nunca é barrado, nem o ambiente de teste.
    if (u.empresa_id && u.perfil !== 'admin_sistema' && !u.empresa_teste && !consultaPermitidaAoLeitor(req.method, caminhoDaRota(req))) {
      const acesso = await acessoDaEmpresa(u.empresa_id);
      if (!acesso.regras.podeEditar) {
        throw new ErroHttp(402, acesso.regras.motivo === 'early_access_expirado' ? 'O período de teste (early access) da sua empresa terminou. Contrate um plano para voltar a editar.' : 'A assinatura da sua empresa está em modo somente leitura por atraso no pagamento. Regularize para voltar a editar.', { somenteLeitura: true, cobranca: true });
      }
    }
    const pedido = { perfil: u.perfil, perfilSecundario: u.perfil_secundario, modulos: lista, perfisRota: perfis, url: caminhoDaRota(req), metodo: req.method };
    if (!acessoPermitido({ ...pedido, contratados })) {
      // Barrado só pelo contrato (o perfil teria acesso): diz que o módulo não foi contratado, e não que falta permissão.
      if (contratados && acessoPermitido(pedido)) {
        throw new ErroHttp(403, 'Este módulo não está contratado pela sua empresa. Para usá-lo, fale com o suporte do Agrega.', { moduloNaoContratado: true });
      }
      throw semPermissao();
    }
    renovarSessao(req, reply);
  };
}

/**
 * Renovação deslizante: cookie na metade final da validade é trocado por outro de 12 horas, na mesma resposta.
 * O início da sessão é mantido, e passados 30 dias dele não há mais renovação. O Bearer do servidor MCP não entra aqui:
 * ele se renova pelo OAuth.
 */
function renovarSessao(req: FastifyRequest, reply: FastifyReply): void {
  const s = req.sessao;
  if (!s?.sid || !req.sessaoPorCookie) return;
  const agora = Math.floor(Date.now() / 1000);
  const inicio = s.ini ?? s.iat;
  if (s.exp - agora > RENOVAR_FALTANDO || agora - inicio > SESSAO_MAXIMA) return;
  gravarSessao(reply, { id: s.sub, empresaId: s.emp, perfil: s.per, sessaoVersao: s.ver ?? 0, inicio, sid: s.sid });
}

/** Id da empresa do usuário logado; o administrador do sistema não tem empresa própria. */
export function empresaDo(req: FastifyRequest): string {
  const id = req.usuario?.empresaId;
  if (!id) throw new ErroHttp(400, 'Esta área é usada dentro de uma empresa.');
  return id;
}
