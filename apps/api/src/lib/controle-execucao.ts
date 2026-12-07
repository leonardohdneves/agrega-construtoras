// Material baixado e quantidade aferida de cada OS: a base das travas de início, conclusão e medição.
import type { Banco, Cliente } from '../db.ts';
import { ErroHttp } from './erros.ts';
import { codigoOs } from './canteiro-kanban.ts';

/** Insumo que passa pelo estoque: fora mão de obra, equipamento, serviço e o que se paga por tempo. */
const E_MATERIAL = `it.tipo = 'insumo' AND coalesce(it.grupo, '') !~* '(m[ãa]o.?de.?obra|equipament|servi[çc])' AND upper(trim(it.unidade)) NOT IN ('H', 'HORA', 'MES', 'MÊS', 'DIA')`;

const r1 = (n: number) => Math.round(n * 10) / 10;

export type OsControle = {
  id: string;
  numero: number;
  status: string;
  frenteId: string;
  eapNoId: string;
  quantidade: number | null;
  aferido: number;
  medido: number;
  materialDoPrestador: boolean;
  liberacaoMaterial: string | null;
  /** % do material previsto para a OS já disponível; null quando o serviço não tem material no orçamento. */
  materialPct: number | null;
  /** Quantidade que pode entrar em medição agora. */
  aMedir: number;
};

export type ServicoControle = { previsto: number; baixado: number; orcado: number | null; unidade: string | null };
export type ObraControle = { exigeMaterial: boolean; minimoPct: number; exigeAfericao: boolean; medeSoAferido: boolean };

export async function travasDaObra(c: Cliente | Banco, obraId: string): Promise<ObraControle> {
  const o = (await c.query('SELECT exige_material_inicio, material_minimo_pct, exige_afericao, mede_so_aferido FROM obras WHERE id = $1', [obraId])).rows[0];
  return { exigeMaterial: !!o?.exige_material_inicio, minimoPct: Number(o?.material_minimo_pct ?? 30), exigeAfericao: !!o?.exige_afericao, medeSoAferido: !!o?.mede_so_aferido };
}

/** Por serviço da EAP: valor do material orçado, valor do material que saiu do estoque e a quantidade orçada. */
async function materialPorServico(c: Cliente | Banco, obraId: string) {
  const previsto = await c.query(
    `WITH RECURSIVE arvore AS (
       SELECT oi.eap_no_id, oi.obra_item_id AS item, oi.quantidade::numeric AS q, 0 AS nivel FROM orcamento_itens oi WHERE oi.obra_id = $1
       UNION ALL
       SELECT a.eap_no_id, k.insumo_id, a.q * k.coeficiente, a.nivel + 1 FROM arvore a JOIN obra_composicao_insumos k ON k.composicao_id = a.item WHERE a.nivel < 10
     )
     SELECT a.eap_no_id, sum(a.q * coalesce(it.preco_centavos, 0)) AS valor, count(*)::int AS linhas
       FROM arvore a JOIN obra_itens it ON it.id = a.item WHERE ${E_MATERIAL} GROUP BY a.eap_no_id`,
    [obraId],
  );
  const orcado = await c.query(
    `SELECT oi.eap_no_id, CASE WHEN count(DISTINCT it.unidade) = 1 THEN sum(oi.quantidade) END AS q, min(it.unidade) AS unidade
       FROM orcamento_itens oi JOIN obra_itens it ON it.id = oi.obra_item_id WHERE oi.obra_id = $1 GROUP BY oi.eap_no_id`,
    [obraId],
  );
  // A saída ligada a uma OS conta para o serviço da OS; sem OS, para o nó da EAP em que o estoque está apropriado.
  const baixado = await c.query(
    `SELECT coalesce(f.eap_no_id, m.eap_no_id) AS eap_no_id, sum(m.quantidade * coalesce(it.preco_centavos, 0)) AS valor, count(*)::int AS linhas
       FROM estoque_movimentos m JOIN obra_itens it ON it.id = m.obra_item_id
       LEFT JOIN saidas_material s ON s.id = m.saida_material_id
       LEFT JOIN canteiro_os o ON o.id = s.os_id
       LEFT JOIN canteiro_frentes f ON f.id = o.frente_id
      WHERE m.obra_id = $1 AND m.tipo = 'saida'
      GROUP BY 1`,
    [obraId],
  );
  const mapa = new Map<string, ServicoControle & { temBaixa: boolean }>();
  // Material orçado sem preço: vale como 1 para a trava continuar pedindo alguma baixa.
  for (const p of previsto.rows) mapa.set(p.eap_no_id, { previsto: Number(p.valor) || 1, baixado: 0, orcado: null, unidade: null, temBaixa: false });
  for (const o of orcado.rows) {
    const s = mapa.get(o.eap_no_id);
    if (s && o.q !== null) Object.assign(s, { orcado: Number(o.q), unidade: o.unidade });
  }
  for (const b of baixado.rows) {
    const s = mapa.get(b.eap_no_id);
    if (!s) continue;
    s.baixado = Number(b.valor);
    s.temBaixa = Number(b.linhas) > 0;
  }
  return mapa;
}

/** Todas as OS não canceladas da obra, com material, aferido, medido e o que falta medir. */
export async function controleDasOs(c: Cliente | Banco, obraId: string, travas?: ObraControle) {
  const t = travas ?? (await travasDaObra(c, obraId));
  const material = await materialPorServico(c, obraId);
  const r = await c.query(
    `SELECT o.id, o.numero, o.status, o.frente_id, f.eap_no_id, o.quantidade, o.aferido, o.liberacao_material, coalesce(k.material_do_prestador, false) AS do_prestador, ci.unidade,
            coalesce((SELECT sum(mo.quantidade) FROM medicoes_os mo JOIN medicoes m ON m.id = mo.medicao_id WHERE mo.os_id = o.id AND m.status <> 'cancelada'), 0) AS medido
       FROM canteiro_os o JOIN canteiro_frentes f ON f.id = o.frente_id
       LEFT JOIN contratos_itens ci ON ci.id = o.contrato_item_id LEFT JOIN contratos k ON k.id = ci.contrato_id
      WHERE o.obra_id = $1 AND o.status <> 'cancelada'`,
    [obraId],
  );
  const linhas = r.rows.map((o) => ({ ...o, quantidade: o.quantidade === null ? null : Number(o.quantidade), aferido: Number(o.aferido), medido: Number(o.medido) }));
  const mapa = new Map<string, OsControle>();
  for (const o of linhas) {
    const s = material.get(o.eap_no_id);
    let materialPct: number | null = null;
    if (s) {
      // OS em outra unidade (mão de obra por hora, por exemplo) não diz quanto do serviço ela cobre: vale o serviço todo.
      const mesma = (u: string | null) => !u || !s.unidade || u.trim().toUpperCase() === s.unidade.trim().toUpperCase();
      const fracao = (q: number | null, u: string | null) => (s.orcado && q && mesma(u) ? q / s.orcado : 1);
      // O material já gasto pelas OS anteriores do mesmo quadro não serve para a próxima.
      const gasto = linhas
        .filter((x) => x.frente_id === o.frente_id && x.id !== o.id && x.status === 'concluida')
        .reduce((soma, x) => soma + (s.orcado ? s.previsto * fracao(x.aferido || x.quantidade, x.unidade) : 0), 0);
      const disponivel = Math.max(0, s.baixado - gasto);
      materialPct = r1((disponivel / (s.previsto * fracao(o.quantidade, o.unidade))) * 100);
      // Preço zerado no orçamento: qualquer baixa atende.
      if (s.previsto === 1 && s.temBaixa) materialPct = 100;
    }
    const base = t.medeSoAferido || o.status !== 'concluida' ? o.aferido : Math.max(o.aferido, o.quantidade ?? 0);
    mapa.set(o.id, {
      id: o.id, numero: Number(o.numero), status: o.status, frenteId: o.frente_id, eapNoId: o.eap_no_id,
      quantidade: o.quantidade, aferido: o.aferido, medido: o.medido,
      materialDoPrestador: !!o.do_prestador, liberacaoMaterial: o.liberacao_material ?? null,
      materialPct, aMedir: Math.max(0, Math.round((base - o.medido) * 1000) / 1000),
    });
  }
  return { travas: t, os: mapa };
}

/** A OS pode ser iniciada quanto ao material? */
export function faltaMaterial(t: ObraControle, o: OsControle): boolean {
  if (!t.exigeMaterial || o.materialPct === null || o.materialDoPrestador || o.liberacaoMaterial) return false;
  return o.materialPct + 0.05 < t.minimoPct;
}

export async function exigirMaterialParaIniciar(c: Cliente | Banco, obraId: string, osId: string) {
  const { travas, os } = await controleDasOs(c, obraId);
  const o = os.get(osId);
  if (o && faltaMaterial(travas, o))
    throw new ErroHttp(409, `A ${codigoOs(o.numero)} ainda não pode ser iniciada: saiu do estoque ${o.materialPct!.toLocaleString('pt-BR')}% do material previsto e a obra exige ${travas.minimoPct}%.`, { codigo: 'sem_material' });
}
