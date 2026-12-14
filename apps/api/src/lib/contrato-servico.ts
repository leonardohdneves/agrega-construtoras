// Contrato com o cliente obrigatório para todo serviço (obra, acompanhamento por visitas, laudo).
// A regra vale por empresa (empresas.contrato_obrigatorio). As empresas que já existiam têm um prazo de transição
// (empresas.contrato_prazo_ate) para regularizar as obras antigas: até lá só aparece o aviso; depois, não abre visita nova.
import type { Banco, Cliente } from '../db.ts';
import { ErroHttp } from './erros.ts';
import { hojeBrasil } from './frota.ts';

export type TipoServico = 'execucao' | 'acompanhamento' | 'laudo';

// Tipos de contrato (os mesmos das propostas de obra) aceitos em cada serviço.
const TIPOS_DO_SERVICO: Record<TipoServico, readonly string[]> = {
  acompanhamento: ['acompanhamento'],
  laudo: ['laudo'],
  execucao: ['administracao', 'preco_global', 'preco_unitario', 'servicos_tecnicos'],
};
export const NOME_SERVICO: Record<TipoServico, string> = { execucao: 'obra', acompanhamento: 'obra de acompanhamento', laudo: 'laudo' };

export async function regraDaEmpresa(c: Cliente | Banco, empresaId: string): Promise<{ obrigatorio: boolean; prazoAte: string | null }> {
  const r = await c.query(`SELECT contrato_obrigatorio, contrato_prazo_ate::text AS prazo FROM empresas WHERE id = $1`, [empresaId]);
  return { obrigatorio: !!r.rows[0]?.contrato_obrigatorio, prazoAte: (r.rows[0]?.prazo as string | null) ?? null };
}

/** A obra tem contrato vigente com o cliente? Devolve o contrato ou null. */
export async function contratoDaObra(c: Cliente | Banco, empresaId: string, obraId: string) {
  const r = await c.query(
    `SELECT id, numero, titulo, tipo FROM contratos_cliente WHERE empresa_id = $1 AND obra_id = $2 AND status = 'vigente' ORDER BY numero DESC LIMIT 1`,
    [empresaId, obraId],
  );
  return (r.rows[0] as { id: string; numero: number; titulo: string; tipo: string } | undefined) ?? null;
}

/**
 * Valida o contrato escolhido ao criar um serviço: da empresa, vigente, do tipo certo e ainda sem outro serviço ligado.
 * Devolve o id do contrato (ou null quando a regra não vale para a empresa e nenhum foi escolhido).
 */
export async function validarContratoDoServico(c: Cliente | Banco, empresaId: string, servico: TipoServico, contratoId: string | null | undefined): Promise<string | null> {
  const regra = await regraDaEmpresa(c, empresaId);
  if (!contratoId) {
    if (regra.obrigatorio) {
      throw new ErroHttp(400, `Escolha o contrato com o cliente: todo serviço precisa de contrato. Cadastre o contrato em Comercial › Contratos (ou aceite a proposta) e volte aqui para criar o(a) ${NOME_SERVICO[servico]}.`, { contratoObrigatorio: true });
    }
    return null;
  }
  const r = await c.query(`SELECT id, tipo, status, obra_id FROM contratos_cliente WHERE id = $1 AND empresa_id = $2`, [contratoId, empresaId]);
  const ct = r.rows[0] as { id: string; tipo: string; status: string; obra_id: string | null } | undefined;
  if (!ct) throw new ErroHttp(404, 'Contrato não encontrado.');
  if (ct.status !== 'vigente') throw new ErroHttp(409, 'Este contrato não está vigente. Escolha um contrato vigente.');
  if (!TIPOS_DO_SERVICO[servico].includes(ct.tipo)) throw new ErroHttp(409, `Este contrato é de outro tipo de serviço e não vale para ${NOME_SERVICO[servico]}.`);
  if (servico === 'laudo') {
    if ((await c.query('SELECT 1 FROM laudos WHERE contrato_cliente_id = $1', [ct.id])).rowCount) throw new ErroHttp(409, 'Este contrato já está ligado a outro laudo.');
  } else if (ct.obra_id) {
    throw new ErroHttp(409, 'Este contrato já está ligado a outra obra.');
  }
  return ct.id;
}

/** Depois do prazo de transição, obra de acompanhamento sem contrato não abre visita nova. */
export async function exigirContratoParaVisita(c: Cliente | Banco, empresaId: string, obraId: string): Promise<void> {
  const regra = await regraDaEmpresa(c, empresaId);
  if (!regra.obrigatorio) return;
  if (await contratoDaObra(c, empresaId, obraId)) return;
  if (regra.prazoAte && hojeBrasil() <= regra.prazoAte) return;
  throw new ErroHttp(409, 'Esta obra não tem contrato com o cliente. Regularize em Comercial › Contratos › Serviços sem contrato para abrir novas visitas.', { contratoObrigatorio: true });
}
