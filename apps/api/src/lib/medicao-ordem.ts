import type { Cliente } from '../db.ts';

/**
 * Refaz o "Nª medição" do contrato: só as medições que valem (não canceladas nem reprovadas) entram na
 * contagem, na ordem em que foram lançadas. Medição cancelada ou reprovada fica sem ordem e não ocupa número.
 */
export async function renumerarMedicoes(c: Cliente, contratoId: string): Promise<void> {
  await c.query("UPDATE medicoes SET sequencia = NULL WHERE contrato_id = $1 AND status IN ('cancelada', 'reprovada') AND sequencia IS NOT NULL", [contratoId]);
  await c.query(
    `UPDATE medicoes m SET sequencia = r.n
       FROM (SELECT id, row_number() OVER (ORDER BY numero) AS n FROM medicoes WHERE contrato_id = $1 AND status NOT IN ('cancelada', 'reprovada')) r
      WHERE m.id = r.id AND m.sequencia IS DISTINCT FROM r.n`,
    [contratoId],
  );
}
