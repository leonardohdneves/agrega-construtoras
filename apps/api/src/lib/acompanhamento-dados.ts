// Dados do acompanhamento físico de uma obra (EAP, custos, planejamento, medições e despesas).
// Usado pelos relatórios da engenharia e pelo resumo lido pelo Agrega Incorporadoras.
import type { Cliente } from '../db.ts';
import { calcularDatas, datasComResumos } from './engenharia.ts';
import type { AtividadePlan, Medicao, NoEap } from './acompanhamento.ts';

const dataIso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** Dados que os relatórios e a planilha usam: EAP, custo direto das folhas, planejamento, medições e despesas da obra. */
export async function dadosDoAcompanhamento(c: Cliente, obra: Record<string, any>) {
  const nos = (await c.query('SELECT id, pai_id, codigo, nivel, descricao FROM eap_nos WHERE obra_id = $1', [obra.id])).rows;
  const linhasOrc = (await c.query(
    `SELECT oq.eap_no_id, count(*)::int AS linhas, max(oi.unidade) AS unidade, sum(oq.quantidade)::float AS quantidade,
            sum(oq.quantidade * custo_obra_item(oq.obra_item_id))::float AS custo
       FROM orcamento_itens oq JOIN obra_itens oi ON oi.id = oq.obra_item_id
      WHERE oq.obra_id = $1 AND oq.eap_no_id IS NOT NULL GROUP BY oq.eap_no_id`,
    [obra.id],
  )).rows;
  const custos = new Map<string, number>();
  const orcado = new Map<string, { unidade: string | null; quantidade: number | null }>();
  for (const l of linhasOrc) {
    custos.set(l.eap_no_id as string, Number(l.custo));
    orcado.set(l.eap_no_id as string, Number(l.linhas) === 1 ? { unidade: l.unidade as string, quantidade: Number(l.quantidade) } : { unidade: null, quantidade: null });
  }
  const atividades = (await c.query('SELECT id, predecessora_id, eap_no_id, inicio, duracao_dias FROM obra_atividades WHERE obra_id = $1', [obra.id])).rows;
  const datas = datasComResumos(
    calcularDatas(atividades.map((a) => ({ id: a.id as string, inicio: dataIso(a.inicio), duracaoDias: Number(a.duracao_dias), predecessoraId: (a.predecessora_id ?? null) as string | null }))),
    atividades.map((a) => ({ id: a.id as string, eapNoId: (a.eap_no_id ?? null) as string | null })),
    nos.map((n) => ({ id: n.id as string, paiId: (n.pai_id ?? null) as string | null })),
  );
  const porNo = new Map<string, number>();
  for (const a of atividades) if (a.eap_no_id) porNo.set(a.eap_no_id as string, (porNo.get(a.eap_no_id as string) ?? 0) + 1);
  const planejado: AtividadePlan[] = atividades.filter((a) => a.eap_no_id).map((a) => {
    const d = datas.get(a.id as string)!;
    const no = a.eap_no_id as string;
    return { eapNoId: no, inicio: d.inicio, fim: d.fim, custo: (custos.get(no) ?? 0) / (porNo.get(no) ?? 1) };
  });
  const medicoes: Medicao[] = [];
  const itens = (await c.query(
    `SELECT m.id, m.data, i.eap_no_id, i.percentual::float AS percentual
       FROM obra_medicoes m JOIN obra_medicao_itens i ON i.medicao_id = m.id WHERE m.obra_id = $1`,
    [obra.id],
  )).rows;
  const mapaMedicoes = new Map<string, Medicao>();
  for (const i of itens) {
    const data = dataIso(i.data);
    const m = mapaMedicoes.get(i.id as string) ?? { data, itens: new Map<string, number>() };
    m.itens.set(i.eap_no_id as string, Number(i.percentual));
    mapaMedicoes.set(i.id as string, m);
  }
  medicoes.push(...mapaMedicoes.values());
  // Despesas confirmadas apropriadas ao centro de custo da obra, pela competência.
  const despesas = (await c.query(
    `SELECT l.competencia AS data, sum(a.valor_centavos)::float AS valor
       FROM apropriacoes a JOIN lancamentos l ON l.id = a.lancamento_id
      WHERE a.centro_custo_id = $1 AND l.tipo = 'despesa' AND l.status = 'confirmado' AND l.empresa_id = $2 AND l.excluido_em IS NULL
      GROUP BY l.competencia ORDER BY l.competencia`,
    [obra.centro_custo_id, obra.empresa_id],
  )).rows.map((d) => ({ data: dataIso(d.data), valor: Number(d.valor) }));
  const nosEap: NoEap[] = nos.map((n) => ({ id: n.id as string, paiId: (n.pai_id ?? null) as string | null, codigo: n.codigo as string, nivel: n.nivel as string, descricao: n.descricao as string }));
  const custoTotal = [...custos.values()].reduce((s, v) => s + v, 0);
  return { nos, nosEap, custos, orcado, planejado, medicoes, despesas, custoTotal };
}
