// Regras de aprovação do Suprimentos (pedidos de compra, medições e autorizações de pagamento).
// Padrão: o dono e o gestor aprovam tudo. Opcionalmente, administradores aprovam até um valor e
// documentos até um valor mínimo são aprovados ao enviar.
import type { Cliente } from '../db.ts';

export type RegrasAprovacao = { adminAte: number | null; dispensaAte: number | null }; // centavos

const centavosOuNull = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Math.round(Number(v)));

export function lerRegrasDe(json: unknown): RegrasAprovacao {
  const j = (json ?? {}) as Record<string, unknown>;
  return { adminAte: centavosOuNull(j.adminAte), dispensaAte: centavosOuNull(j.dispensaAte) };
}

export async function lerRegras(c: Cliente, empresaId: string): Promise<RegrasAprovacao> {
  const r = await c.query('SELECT aprovacao FROM empresas WHERE id = $1', [empresaId]);
  return lerRegrasDe(r.rows[0]?.aprovacao);
}

/** Quem pode aprovar um documento deste valor. Acesso somente leitura nunca aprova. */
export function podeAprovar(u: { perfil: string; administrador: boolean; somenteLeitura?: boolean }, valorCentavos: number, regras: RegrasAprovacao): boolean {
  if (u.somenteLeitura) return false;
  if (u.perfil === 'dono' || u.perfil === 'gestor') return true;
  return u.administrador && regras.adminAte !== null && valorCentavos <= regras.adminAte;
}

/** Quem criou ou enviou o documento para aprovação (o dono é a exceção: ele pode aprovar o que lançou). */
export function ehAutorDoDocumento(u: { id: string; perfil: string }, doc: { criado_por_id?: unknown; enviado_aprovacao_por_id?: unknown }): boolean {
  if (u.perfil === 'dono') return false;
  return doc.criado_por_id === u.id || doc.enviado_aprovacao_por_id === u.id;
}

export const MSG_AUTOR_NAO_APROVA = 'Quem lançou ou enviou o documento para aprovação não pode aprová-lo. Peça a outro aprovador (o dono pode aprovar).';

/** Pode aprovar este documento: tem alçada para o valor e não é quem o lançou ou enviou. */
export function podeAprovarDocumento(
  u: { id: string; perfil: string; administrador: boolean; somenteLeitura?: boolean },
  valorCentavos: number,
  regras: RegrasAprovacao,
  doc: { criado_por_id?: unknown; enviado_aprovacao_por_id?: unknown },
): boolean {
  return podeAprovar(u, valorCentavos, regras) && !ehAutorDoDocumento(u, doc);
}

/** Documento aprovado ao enviar, sem passar por aprovador. */
export function dispensaAprovacao(valorCentavos: number, regras: RegrasAprovacao): boolean {
  return regras.dispensaAte !== null && valorCentavos <= regras.dispensaAte;
}

export function textoRegras(r: RegrasAprovacao): string {
  const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const partes = [r.adminAte === null ? 'O dono e o gestor aprovam todos os valores' : `Administradores aprovam até ${brl(r.adminAte)}; acima, só o dono e o gestor`];
  if (r.dispensaAte !== null) partes.push(`até ${brl(r.dispensaAte)} a aprovação é dispensada`);
  return partes.join('; ') + '.';
}

/** Soma, no mês corrente (Brasília), do que o comprador aprovou (pelo próprio limite ou como administrador) e continua valendo. */
export const SQL_USADO_NO_MES = (usuario: string) => `(SELECT coalesce(sum(pc.total_centavos), 0) FROM pedidos_compra pc
  WHERE (pc.limite_comprador_id = ${usuario} OR (pc.aprovado_por_id = ${usuario} AND NOT pc.aprovacao_automatica))
    AND pc.status IN ('aprovado', 'enviado', 'parcial', 'recebido', 'encerrado')
    AND date_trunc('month', pc.aprovado_em AT TIME ZONE 'America/Sao_Paulo') = date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo'))`;

/** O comprador (principal ou segundo perfil) pode aprovar este pedido pelo limite dele? */
export async function cabeNoLimiteDoComprador(c: Cliente, usuarioId: string, valorCentavos: number): Promise<boolean> {
  // Trava a linha do comprador: dois pedidos enviados juntos não passam por cima do teto.
  const u = (await c.query('SELECT perfil, perfil_secundario, limite_pedido_centavos, teto_mensal_centavos FROM usuarios WHERE id = $1 FOR UPDATE', [usuarioId])).rows[0];
  if (!u || (u.perfil !== 'comprador' && u.perfil_secundario !== 'comprador') || u.limite_pedido_centavos === null) return false;
  if (valorCentavos > Number(u.limite_pedido_centavos)) return false;
  if (u.teto_mensal_centavos === null) return true;
  const usado = Number((await c.query(`SELECT ${SQL_USADO_NO_MES('$1')} AS n`, [usuarioId])).rows[0].n);
  return usado + valorCentavos <= Number(u.teto_mensal_centavos);
}

/**
 * Comprador (principal ou segundo perfil) que aprova um pedido como administrador: o valor entra no teto mensal dele.
 * Devolve a mensagem de recusa quando o pedido passa do teto; null quando cabe ou quando não há teto.
 */
export async function passaDoTetoComoAdministrador(c: Cliente, usuarioId: string, valorCentavos: number): Promise<string | null> {
  const u = (await c.query('SELECT perfil, perfil_secundario, teto_mensal_centavos FROM usuarios WHERE id = $1 FOR UPDATE', [usuarioId])).rows[0];
  if (!u || (u.perfil !== 'comprador' && u.perfil_secundario !== 'comprador') || u.teto_mensal_centavos === null) return null;
  const usado = Number((await c.query(`SELECT ${SQL_USADO_NO_MES('$1')} AS n`, [usuarioId])).rows[0].n);
  const teto = Number(u.teto_mensal_centavos);
  if (usado + valorCentavos <= teto) return null;
  const brl = (v: number) => (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  return `Este pedido passa do seu teto mensal de compras (${brl(usado)} já aprovados de ${brl(teto)} no mês). Peça ao dono ou ao gestor para aprovar.`;
}

/** Próximo número sequencial da empresa numa tabela com coluna `numero` (dentro da transação). */
export async function proximoNumero(c: Cliente, tabela: 'solicitacoes_compra' | 'cotacoes' | 'pedidos_compra' | 'contratos' | 'medicoes' | 'autorizacoes_pagamento', empresaId: string): Promise<number> {
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${tabela}:${empresaId}`]);
  const r = await c.query(`SELECT coalesce(max(numero), 0) + 1 AS n FROM ${tabela} WHERE empresa_id = $1`, [empresaId]);
  return Number(r.rows[0].n);
}

/** Acesso somente leitura consulta, mas não recebe nenhuma ação: todas as permissões da tela vão para falso. */
export function semAcoesParaLeitor<T extends Record<string, boolean>>(u: { somenteLeitura?: boolean }, pode: T): T {
  if (!u.somenteLeitura) return pode;
  return Object.fromEntries(Object.keys(pode).map((k) => [k, false])) as T;
}
