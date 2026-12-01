// Faturamento entre empresas do grupo: em nome de qual CNPJ a nota ou despesa saiu e se confere com a empresa da obra.
import type { Banco, Cliente } from '../db.ts';
import { ErroHttp } from './erros.ts';

export type EmpresaFaturamento = { documento: string; razaoSocial: string; grupoId: string | null };
const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/** A empresa principal (grupoId null) e as empresas do grupo, inclusive inativas. */
export async function empresasDoFaturamento(c: Cliente | Banco, empresaId: string): Promise<EmpresaFaturamento[]> {
  const principal = (await c.query('SELECT razao_social, cnpj FROM empresas WHERE id = $1', [empresaId])).rows[0];
  const grupo = (await c.query('SELECT id, razao_social, cnpj FROM empresas_grupo WHERE empresa_id = $1', [empresaId])).rows;
  return [
    { documento: digitos(principal?.cnpj), razaoSocial: principal?.razao_social ?? '', grupoId: null },
    ...grupo.map((g) => ({ documento: digitos(g.cnpj), razaoSocial: g.razao_social as string, grupoId: g.id as string })),
  ].filter((e) => e.documento);
}

/**
 * Confere o CNPJ de faturamento com o das obras:
 * - empresa da própria obra: segue;
 * - outra empresa do grupo: pede confirmação;
 * - fora do grupo: exige justificativa.
 * Sem CNPJ informado, ou sem CNPJ na empresa principal, não há o que conferir.
 */
export async function conferirFaturamento(
  c: Cliente,
  a: { empresaId: string; documento: string | null; obraIds?: (string | null)[]; centroIds?: (string | null)[]; confirmar?: boolean; justificativa?: string | null },
): Promise<void> {
  const doc = digitos(a.documento);
  if (!doc) return;
  const empresas = await empresasDoFaturamento(c, a.empresaId);
  if (!empresas.some((e) => e.grupoId === null)) return;
  const faturada = empresas.find((e) => e.documento === doc);
  if (!faturada) {
    if ((a.justificativa ?? '').trim().length >= 5) return;
    throw new ErroHttp(409, `O documento está em nome de um CNPJ/CPF (${doc}) que não é de nenhuma empresa do grupo. Informe a justificativa para lançar.`, { faturamento: 'fora_do_grupo' });
  }
  const obras = (
    await c.query(
      `SELECT codigo, empresa_grupo_id FROM obras WHERE empresa_id = $1 AND (id = ANY($2::uuid[]) OR centro_custo_id = ANY($3::uuid[])) ORDER BY codigo`,
      [a.empresaId, (a.obraIds ?? []).filter(Boolean), (a.centroIds ?? []).filter(Boolean)],
    )
  ).rows;
  const outras = obras.filter((o) => (o.empresa_grupo_id ?? null) !== faturada.grupoId);
  if (!outras.length || a.confirmar) return;
  const daObra = (id: string | null) => empresas.find((e) => e.grupoId === id)?.razaoSocial ?? 'empresa principal';
  const lista = outras.map((o) => `${o.codigo} (${daObra(o.empresa_grupo_id ?? null)})`).join(', ');
  throw new ErroHttp(409, `Faturado para ${faturada.razaoSocial}, mas a obra é de outra empresa do grupo: ${lista}. Confirma o lançamento?`, { faturamento: 'outra_empresa' });
}
