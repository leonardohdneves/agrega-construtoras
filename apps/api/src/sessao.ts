// Sessão: lê o cookie em toda requisição e oferece o guarda `exigir(...)` para as rotas.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.ts';
import type { Banco } from './db.ts';
import { naoAutenticado, semPermissao, ErroHttp } from './lib/erros.ts';
import { lerToken, criarToken, type DadosSessao, type Perfil } from './lib/token.ts';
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
};

/** Enquanto a senha inicial não for trocada, só estas rotas respondem. */
const ROTAS_COM_SENHA_PROVISORIA = new Set(['GET /api/auth/eu', 'PUT /api/auth/senha', 'POST /api/auth/sair']);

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
    // Navegador: cookie. Servidor MCP: o mesmo token no cabeçalho `Authorization: Bearer`.
    const cookie = req.cookies?.[COOKIE_SESSAO];
    const portador = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    req.sessao = lerToken(cookie ?? portador, config.jwtSecret);
    req.sessaoPorCookie = !!cookie && !!req.sessao;
  });
}

/** Quem é o dono do token, em que versão de sessão ele está (usuarios.sessao_versao) e quando a sessão começou. */
export type DonoDoToken = Pick<UsuarioSessao, 'id' | 'empresaId' | 'perfil'> & { sessaoVersao?: number; inicio?: number; desbloqueioEm?: number };

/** Token de sessão (12 horas): vai no cookie do navegador ou, para o servidor MCP, no corpo da resposta do OAuth. */
export function criarTokenSessao(u: DonoDoToken): string {
  const agora = Math.floor(Date.now() / 1000);
  return criarToken({ sub: u.id, emp: u.empresaId, per: u.perfil, ver: u.sessaoVersao ?? 0, ini: u.inicio ?? agora, des: u.desbloqueioEm }, config.jwtSecret, VALIDADE, agora);
}

export function gravarSessao(reply: FastifyReply, u: DonoDoToken): void {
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

/** Cookie deste aparelho: guarda o id da chave de acesso (passkey) cadastrada nele. Sem ele, o aparelho não pede desbloqueio. */
export const COOKIE_APARELHO = 'agrega_aparelho';
/** Depois desse tempo sem desbloqueio, o aparelho cadastrado pede a biometria (ou a senha) de novo. */
export const JANELA_DESBLOQUEIO = 60 * 30;

/** Regra pura: o aparelho está bloqueado se tem chave cadastrada e o último desbloqueio passou da janela. */
export function aparelhoBloqueadoAgora(cadastrado: boolean, desbloqueioEm: number | undefined, agora: number): boolean {
  if (!cadastrado) return false;
  return !(desbloqueioEm !== undefined && agora - desbloqueioEm <= JANELA_DESBLOQUEIO);
}

/** Estado do aparelho desta requisição. Só vale para sessão por cookie (o do navegador). */
export async function estadoAparelho(banco: Banco, req: FastifyRequest): Promise<{ cadastrado: boolean; bloqueado: boolean }> {
  const credencial = req.sessaoPorCookie ? req.cookies?.[COOKIE_APARELHO] : undefined;
  if (!credencial || !req.sessao) return { cadastrado: false, bloqueado: false };
  const r = await banco.query('SELECT 1 FROM chaves_acesso WHERE usuario_id = $1 AND credencial_id = $2', [req.sessao.sub, credencial]);
  const cadastrado = r.rows.length > 0;
  return { cadastrado, bloqueado: aparelhoBloqueadoAgora(cadastrado, req.sessao.des, Math.floor(Date.now() / 1000)) };
}

/** Marca este aparelho como o da chave cadastrada. */
export function marcarAparelho(reply: FastifyReply, credencialId: string): void {
  reply.setCookie(COOKIE_APARELHO, credencialId, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.cookieSeguro, maxAge: 60 * 60 * 24 * 365 });
}

/** Guarda de rota: exige usuário ativo e, se informados, um dos perfis. Também respeita o bloqueio do aparelho. */
export function exigir(banco: Banco, ...perfis: Perfil[]) {
  return guardaDeSessao(banco, perfis, true);
}

/** Só identidade: a sessão é válida mesmo com o aparelho bloqueado. Usada para saber o estado e para desbloquear. */
export function exigirSessaoBasica(banco: Banco) {
  return guardaDeSessao(banco, [], false);
}

function guardaDeSessao(banco: Banco, perfis: Perfil[], completa: boolean) {
  return async function (req: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!req.sessao) throw naoAutenticado();
    const r = await banco.query(
      `SELECT u.id, u.nome, u.email, u.perfil, u.perfil_secundario, u.empresa_id, u.ativo, u.administrador, u.somente_leitura, u.modulos, u.senha_provisoria, u.sessao_versao, e.ativo AS empresa_ativa, e.modulos_contratados
         FROM usuarios u LEFT JOIN empresas e ON e.id = u.empresa_id
        WHERE u.id = $1 AND u.excluido_em IS NULL`,
      [req.sessao.sub],
    );
    const u = r.rows[0];
    if (!u || !u.ativo) throw naoAutenticado();
    // Token emitido antes da última troca de senha não vale mais (P20).
    if ((req.sessao.ver ?? 0) !== (u.sessao_versao ?? 0)) throw naoAutenticado();
    if (u.empresa_id && !u.empresa_ativa) throw new ErroHttp(403, 'O acesso desta empresa está suspenso.');
    if (completa && (await estadoAparelho(banco, req)).bloqueado) throw new ErroHttp(423, 'Desbloqueie o aparelho para continuar.', { aparelhoBloqueado: true });
    const somenteLeitura = !!u.somente_leitura && u.perfil !== 'dono';
    const terceirizado = u.perfil === 'terceirizado';
    const administrador = !terceirizado && !somenteLeitura && (u.perfil === 'dono' || u.perfil === 'gestor' || !!u.administrador);
    const lista = listaDoUsuario(u.perfil, u.modulos, u.perfil === 'dono' || u.perfil === 'gestor' || !!u.administrador, u.perfil_secundario);
    // Sem empresa (administrador do sistema) não há contrato; com empresa, vale o que foi vendido.
    const contratados = u.empresa_id ? contratoComBase(u.modulos_contratados) : undefined;
    const senhaProvisoria = !!u.senha_provisoria;
    req.usuario = { id: u.id, nome: u.nome, email: u.email, perfil: u.perfil, perfilSecundario: u.perfil_secundario ?? null, empresaId: u.empresa_id, administrador, somenteLeitura, modulos: modulosEfetivos(u.perfil, lista, contratados), senhaProvisoria };
    if (senhaProvisoria && !ROTAS_COM_SENHA_PROVISORIA.has(`${req.method} ${caminhoDaRota(req)}`)) {
      throw new ErroHttp(403, 'Troque a senha inicial para continuar.', { senhaProvisoria: true });
    }
    // Terceirizado é gente de fora da empresa: só a área dele e a própria conta, não importa o que a rota permita.
    if (completa && terceirizado && !/^\/api\/(terceiro|auth)\//.test(caminhoDaRota(req))) throw semPermissao();
    if (completa && somenteLeitura && !consultaPermitidaAoLeitor(req.method, caminhoDaRota(req))) {
      throw new ErroHttp(403, 'Seu acesso é somente leitura: você pode consultar as telas, mas não alterar nada. Fale com o gestor da empresa.', { somenteLeitura: true });
    }
    const pedido = { perfil: u.perfil, perfilSecundario: u.perfil_secundario, modulos: lista, perfisRota: perfis, url: caminhoDaRota(req), metodo: req.method };
    if (completa && !acessoPermitido({ ...pedido, contratados })) {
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
  if (!s || !req.sessaoPorCookie) return;
  const agora = Math.floor(Date.now() / 1000);
  const inicio = s.ini ?? s.iat;
  if (s.exp - agora > RENOVAR_FALTANDO || agora - inicio > SESSAO_MAXIMA) return;
  gravarSessao(reply, { id: s.sub, empresaId: s.emp, perfil: s.per, sessaoVersao: s.ver ?? 0, inicio, desbloqueioEm: s.des });
}

/** Id da empresa do usuário logado; o administrador do sistema não tem empresa própria. */
export function empresaDo(req: FastifyRequest): string {
  const id = req.usuario?.empresaId;
  if (!id) throw new ErroHttp(400, 'Esta área é usada dentro de uma empresa.');
  return id;
}
