// Acesso único por login: cada usuário tem no máximo UM acesso pessoal aberto por vez.
//   - Com o login em uso em outro aparelho, a entrada nova é barrada (o acesso antigo não cai).
//   - Quem foi barrado pode derrubar o outro acesso e entrar na hora, provando de novo quem é (`derrubar`).
//   - Depois de MINUTOS_SEM_USO sem ninguém usar, o acesso antigo cede lugar a quem entrar.
//   - O mesmo navegador (qualquer aba) sempre entra de novo: ele apresenta o acesso que já é dele.
// Fora da regra: o Suporte Agrega (tipo 'suporte') e os assistentes do servidor MCP, que nem têm acesso aqui.
import { createHash, randomBytes } from 'node:crypto';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { ErroHttp } from './erros.ts';

/** Minutos sem uso para outro aparelho poder entrar com o mesmo login. */
export const MINUTOS_SEM_USO = Math.max(1, Number(process.env.ACESSO_MINUTOS_SEM_USO) || 15);

export type ComoEntrou = 'senha' | 'biometria' | 'convite' | 'agrega_conta' | 'suporte';
export type MotivoFim = 'saiu' | 'sem_uso' | 'novo_login' | 'administrador' | 'senha_nova' | 'desativado' | 'derrubado' | 'teste_desligado';

export const hashSid = (sid: string) => createHash('sha256').update(sid).digest('hex');

/** Acesso pessoal que o usuário já tem aberto: é deste mesmo navegador? há quanto tempo ninguém usa? */
export type AcessoAberto = { mesmoNavegador: boolean; segundosSemUso: number };
export type Decisao = { entra: true; encerrarAnterior: 'novo_login' | 'sem_uso' | 'derrubado' | null } | { entra: false };

/** A regra da entrada, sem banco: entra ou é barrado, e o que acontece com o acesso que estava aberto. `derrubar` só muda o caso em que seria barrado. */
export function decidirEntrada(aberto: AcessoAberto | null, minutos = MINUTOS_SEM_USO, derrubar = false): Decisao {
  if (!aberto) return { entra: true, encerrarAnterior: null };
  if (aberto.mesmoNavegador) return { entra: true, encerrarAnterior: 'novo_login' };
  if (aberto.segundosSemUso >= minutos * 60) return { entra: true, encerrarAnterior: 'sem_uso' };
  if (derrubar) return { entra: true, encerrarAnterior: 'derrubado' };
  return { entra: false };
}

/** Navegador e sistema, lidos do User-Agent de forma simples ("Chrome no Windows"). Null quando não dá para saber. */
export function lerAparelho(userAgent: string | undefined): string | null {
  const ua = String(userAgent ?? '');
  const achar = (lista: [RegExp, string][]) => lista.find(([rx]) => rx.test(ua))?.[1] ?? null;
  // A ordem importa: Edge, Opera e Samsung também dizem "Chrome", e todos dizem "Safari".
  const navegador = achar([[/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/Firefox\/|FxiOS\//, 'Firefox'], [/Chrome\/|CriOS\//, 'Chrome'], [/Safari\//, 'Safari']]);
  const sistema = achar([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Macintosh|Mac OS X/, 'Mac'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux']]);
  return navegador && sistema ? `${navegador} no ${sistema}` : navegador ?? sistema;
}

export function textoTempo(segundos: number): string {
  const min = Math.floor(segundos / 60);
  return min < 1 ? 'há menos de 1 minuto' : min === 1 ? 'há 1 minuto' : `há ${min} minutos`;
}

/** Aviso a quem acertou a senha (ou a biometria) mas encontrou o login em uso. O botão citado é o "Derrubar o outro acesso e entrar" das telas de entrada. */
export function mensagemEmUso(aparelho: string | null, segundosSemUso: number): string {
  return [
    `Este login já está em uso em outro aparelho (${aparelho ? `${aparelho}, ` : ''}último uso ${textoTempo(segundosSemUso)}).`,
    'Para entrar aqui, derrube o outro acesso no botão abaixo. O que não foi salvo por lá se perde.',
  ].join(' ');
}

const MSG_ENCERRADO: Partial<Record<MotivoFim, string>> = {
  sem_uso: `Seu acesso foi encerrado porque este login entrou em outro aparelho depois de ${MINUTOS_SEM_USO} minutos sem uso aqui.`,
  derrubado: 'Seu acesso foi encerrado porque este login entrou em outro aparelho. Se não foi você, troque a senha.',
  administrador: 'O administrador encerrou o seu acesso.',
  teste_desligado: 'O ambiente de teste foi desligado. Entre de novo.',
  senha_nova: 'A senha deste login foi trocada. Entre de novo.',
};
/** 401 de quem tinha o acesso e ele foi encerrado: a tela de entrada mostra o porquê. */
export const acessoEncerrado = (motivo: MotivoFim) => new ErroHttp(401, MSG_ENCERRADO[motivo] ?? 'Entre no sistema para continuar.', { codigo: 'acesso_encerrado', motivo });

export type NovoAcesso = {
  usuarioId: string;
  empresaId: string | null;
  como: ComoEntrou;
  aparelho: string | null;
  /** Código do acesso que este navegador já apresenta (cookie), se houver. */
  sidAtual?: string | null;
  /** A pessoa mandou derrubar o acesso aberto em outro aparelho (botão da tela de entrada). */
  derrubar?: boolean;
};

/**
 * Abre o acesso de quem já provou quem é. Devolve o código que vai no cookie, ou lança 409 (`login_em_uso`).
 * Entradas simultâneas do mesmo login esperam uma pela outra na trava da linha do usuário; o índice único é a última garantia.
 */
export async function abrirAcesso(banco: Banco, p: NovoAcesso): Promise<string> {
  const sid = randomBytes(32).toString('base64url');
  const atual = p.sidAtual ? hashSid(p.sidAtual) : null;
  const suporte = p.como === 'suporte';
  // O barrado é gravado e a transação termina bem: o erro só é lançado depois, para o registro não se perder.
  const barrado = await emTransacao(banco, async (c) => {
    await c.query('SELECT id FROM usuarios WHERE id = $1 FOR UPDATE', [p.usuarioId]);
    const aberto = suporte
      ? undefined
      : (
          await c.query(
            `SELECT id, aparelho, sid_hash = $2 AS mesmo, extract(epoch FROM clock_timestamp() - ultimo_uso)::float8 AS segundos
               FROM acessos WHERE usuario_id = $1 AND tipo = 'pessoal' AND encerrado_em IS NULL FOR UPDATE`,
            [p.usuarioId, atual],
          )
        ).rows[0];
    const decisao = decidirEntrada(aberto ? { mesmoNavegador: !!aberto.mesmo, segundosSemUso: aberto.segundos } : null, MINUTOS_SEM_USO, p.derrubar);
    if (!decisao.entra) {
      await c.query('INSERT INTO acessos_barrados (usuario_id, empresa_id, como_entrou, aparelho, aparelho_em_uso) VALUES ($1, $2, $3, $4, $5)', [p.usuarioId, p.empresaId, p.como, p.aparelho, aberto.aparelho]);
      return { aparelho: aberto.aparelho as string | null, segundos: aberto.segundos as number };
    }
    // Derrubado: quem encerrou foi a própria pessoa, do outro aparelho.
    if (decisao.encerrarAnterior) await c.query('UPDATE acessos SET encerrado_em = now(), motivo = $2, encerrado_por_id = $3 WHERE id = $1', [aberto.id, decisao.encerrarAnterior, decisao.encerrarAnterior === 'derrubado' ? p.usuarioId : null]);
    await c.query('INSERT INTO acessos (sid_hash, usuario_id, empresa_id, tipo, como_entrou, aparelho) VALUES ($1, $2, $3, $4, $5, $6)', [hashSid(sid), p.usuarioId, p.empresaId, suporte ? 'suporte' : 'pessoal', p.como, p.aparelho]);
    return null;
  });
  if (barrado) throw new ErroHttp(409, mensagemEmUso(barrado.aparelho, barrado.segundos), { codigo: 'login_em_uso' });
  // O navegador passou a ser deste acesso: o que ele tinha antes (de outro usuário, por exemplo) não fica aberto para trás.
  if (atual) await banco.query(`UPDATE acessos SET encerrado_em = now(), motivo = 'novo_login' WHERE sid_hash = $1 AND encerrado_em IS NULL`, [atual]);
  return sid;
}

/** Saída pelo botão Sair: encerra o acesso deste navegador. */
export async function sairDoAcesso(c: Cliente, usuarioId: string, sid: string): Promise<void> {
  await c.query(`UPDATE acessos SET encerrado_em = now(), motivo = 'saiu' WHERE sid_hash = $1 AND usuario_id = $2 AND encerrado_em IS NULL`, [hashSid(sid), usuarioId]);
}

/** Encerra o acesso pessoal aberto do usuário (administrador, senha nova, usuário desativado). Devolve se havia um. */
export async function encerrarAcesso(c: Cliente, usuarioId: string, motivo: MotivoFim, porId: string | null = null): Promise<boolean> {
  const r = await c.query(`UPDATE acessos SET encerrado_em = now(), motivo = $2, encerrado_por_id = $3 WHERE usuario_id = $1 AND tipo = 'pessoal' AND encerrado_em IS NULL`, [usuarioId, motivo, porId]);
  return !!r.rowCount;
}

/** Pedidos que a própria tela faz sozinha, sem ninguém mexer: não contam como uso. */
const AUTOMATICOS = new Set(['/api/auth/passkey/registro/opcoes', '/api/com/obra-propostas/calcular']);

/** Uso é gente usando: consulta (GET) não conta, porque telas abertas se atualizam sozinhas. A tela avisa toque e tecla em POST /api/auth/atividade. */
export function contaComoUso(metodo: string, caminho: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(metodo) && !AUTOMATICOS.has(caminho.replace(/\/$/, ''));
}

/** Grava o último uso. Quem chama só vem aqui se já passou 1 minuto do anterior. */
export async function registrarUso(c: Cliente, acessoId: string): Promise<void> {
  await c.query('UPDATE acessos SET ultimo_uso = now() WHERE id = $1 AND encerrado_em IS NULL', [acessoId]);
}
