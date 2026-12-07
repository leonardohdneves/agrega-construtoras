// Panorama de suprimentos para o gestor: em que etapa está cada solicitação (insumos e serviços).
// Etapas da barra: 1 solicitação, 2 cotação, 3 aprovação, 4 pedido ou contrato, 5 entrega ou medição.
import type { Cliente } from '../db.ts';
import { diasEntre, hojeBrasil } from './frota.ts';

export type GrupoPanorama = 'sem_cotacao' | 'em_cotacao' | 'para_aprovar' | 'em_andamento' | 'concluida';
export type TomPanorama = 'ok' | 'aviso' | 'perigo' | 'neutro';
export type LinhaPanorama = {
  id: string;
  numero: number;
  tipo: 'insumo' | 'servico';
  resumo: string;
  itens: number;
  obra: { id: string; codigo: string; nome: string } | null;
  solicitante: string | null;
  necessidade: string | null;
  /** Dias até a data de necessidade (negativo: atrasada). Nulo quando concluída ou sem data. */
  diasPrazo: number | null;
  grupo: GrupoPanorama;
  situacao: string;
  tom: TomPanorama;
  detalhe: string;
  /** Quantas das cinco etapas já foram cumpridas. */
  etapa: number;
  /** Em reais. */
  valor: number | null;
  valorTipo: 'estimado' | 'menor preço' | 'pedido' | 'contrato' | 'pedido e contrato' | null;
  /** Tela do documento que está segurando a solicitação. */
  destino: string;
};

type Pedido = { id: string; numero: number; status: string; total: number; fechado: string; total_itens: number; recebido: number };
type Contrato = { id: string; numero: number; status: string; valor: number; fechado: string; medido: number; medicao_pendente: { id: string; numero: number } | null };
type Cotacao = { id: string; numero: number; status: string; fornecedores: number; responderam: number; menor: number | null };

const num = (n: number) => String(n).padStart(4, '0');
const dataCurta = (iso: string) => iso.slice(0, 10).split('-').reverse().slice(0, 2).join('/');
const pct = (parte: number, todo: number) => (todo > 0 ? Math.min(100, Math.round((parte / todo) * 100)) : 0);
const dias = (n: number) => (n === 1 ? '1 dia' : `${n} dias`);

type Situacao = Pick<LinhaPanorama, 'grupo' | 'situacao' | 'tom' | 'detalhe' | 'etapa' | 'destino'>;

function situar(s: { id: string; tipo: string; status: string; data: string; finalizada: string | null }, cot: Cotacao | null, pedidos: Pedido[], contratos: Contrato[], hoje: string): Situacao {
  const daSolicitacao = `/sup/${s.tipo === 'servico' ? 'solicitacoes-servico' : 'solicitacoes'}/${s.id}`;
  const doPedido = (p: Pedido) => `/sup/pedidos/${p.id}`;
  const doContrato = (k: Contrato) => `/sup/contratos/${k.id}`;

  // 1) Esperando o gestor: pedido, contrato ou medição.
  const pAprovar = pedidos.find((p) => p.status === 'aguardando_aprovacao');
  if (pAprovar) return { grupo: 'para_aprovar', situacao: 'Para aprovar', tom: 'aviso', detalhe: `Pedido ${num(pAprovar.numero)} com o gestor`, etapa: 2, destino: doPedido(pAprovar) };
  const kAprovar = contratos.find((k) => k.status === 'aguardando_aprovacao');
  if (kAprovar) return { grupo: 'para_aprovar', situacao: 'Para aprovar', tom: 'aviso', detalhe: `Contrato ${num(kAprovar.numero)} com o gestor`, etapa: 2, destino: doContrato(kAprovar) };
  const kMedicao = contratos.find((k) => k.medicao_pendente);
  if (kMedicao) return { grupo: 'para_aprovar', situacao: 'Para aprovar', tom: 'aviso', detalhe: `Medição ${num(kMedicao.medicao_pendente!.numero)} do contrato ${num(kMedicao.numero)}`, etapa: 4, destino: `/sup/medicoes/${kMedicao.medicao_pendente!.id}` };

  // 2) Documento gerado, mas ainda não enviado (ou devolvido) para aprovação.
  const pParado = pedidos.find((p) => p.status === 'rascunho' || p.status === 'reprovado');
  if (pParado) {
    const reprovado = pParado.status === 'reprovado';
    return { grupo: 'em_andamento', situacao: reprovado ? 'Pedido reprovado' : 'Pedido em rascunho', tom: reprovado ? 'perigo' : 'neutro', detalhe: `Pedido ${num(pParado.numero)} ${reprovado ? 'precisa de revisão' : 'ainda não foi enviado para aprovação'}`, etapa: 2, destino: doPedido(pParado) };
  }
  const kParado = contratos.find((k) => k.status === 'rascunho' || k.status === 'reprovado');
  if (kParado) {
    const reprovado = kParado.status === 'reprovado';
    return { grupo: 'em_andamento', situacao: reprovado ? 'Contrato reprovado' : 'Contrato em rascunho', tom: reprovado ? 'perigo' : 'neutro', detalhe: `Contrato ${num(kParado.numero)} ${reprovado ? 'precisa de revisão' : 'ainda não foi enviado para aprovação'}`, etapa: 2, destino: doContrato(kParado) };
  }

  // 3) Entrega ou execução em andamento.
  const pAberto = pedidos.find((p) => ['aprovado', 'enviado', 'parcial'].includes(p.status));
  if (pAberto) {
    const recebido = pct(pedidos.reduce((t, p) => t + p.recebido, 0), pedidos.reduce((t, p) => t + p.total_itens, 0));
    return recebido > 0
      ? { grupo: 'em_andamento', situacao: 'Entrega parcial', tom: 'aviso', detalhe: `Recebido ${recebido}% do pedido ${num(pAberto.numero)}`, etapa: 4, destino: doPedido(pAberto) }
      : { grupo: 'em_andamento', situacao: 'Aguardando entrega', tom: 'neutro', detalhe: `Pedido ${num(pAberto.numero)} ${pAberto.status === 'enviado' ? 'enviado ao fornecedor' : 'aprovado'}`, etapa: 4, destino: doPedido(pAberto) };
  }
  const kVigente = contratos.find((k) => k.status === 'vigente');
  if (kVigente) {
    const medido = pct(kVigente.medido, kVigente.valor);
    return { grupo: 'em_andamento', situacao: 'Em execução', tom: 'neutro', detalhe: `Contrato ${num(kVigente.numero)}, medido ${medido}%`, etapa: 4, destino: doContrato(kVigente) };
  }

  // 4) Cotação aberta (inclusive para o que ainda falta de uma compra já feita).
  if (cot?.status === 'aberta') {
    return { grupo: 'em_cotacao', situacao: 'Em cotação', tom: 'aviso', detalhe: `${cot.responderam} de ${cot.fornecedores} ${cot.fornecedores === 1 ? 'fornecedor respondeu' : 'fornecedores responderam'}`, etapa: 1, destino: `/sup/cotacoes/${cot.id}` };
  }

  // 5) Tudo entregue ou encerrado.
  const docs = [...pedidos, ...contratos];
  if (docs.length > 0 || s.status === 'atendida') {
    const quando = docs.map((d) => d.fechado).sort().at(-1);
    const destino = pedidos[0] ? doPedido(pedidos[0]) : contratos[0] ? doContrato(contratos[0]) : daSolicitacao;
    return { grupo: 'concluida', situacao: 'Concluída', tom: 'ok', detalhe: quando ? `Concluída em ${dataCurta(quando)}` : 'Solicitação atendida', etapa: 5, destino };
  }
  if (s.status === 'em_cotacao') {
    return { grupo: 'em_cotacao', situacao: 'Em cotação', tom: 'aviso', detalhe: 'Cotação concluída, falta gerar o pedido', etapa: 2, destino: cot ? `/sup/cotacoes/${cot.id}` : daSolicitacao };
  }

  // 6) Ainda sem cotação.
  const parada = Math.max(0, diasEntre(s.finalizada ?? s.data, hoje));
  return s.status === 'finalizada'
    ? { grupo: 'sem_cotacao', situacao: 'Sem cotação', tom: parada >= 5 ? 'perigo' : 'neutro', detalhe: parada === 0 ? 'Enviada para compras hoje' : `Parada há ${dias(parada)}`, etapa: 1, destino: daSolicitacao }
    : { grupo: 'sem_cotacao', situacao: 'Em preenchimento', tom: 'neutro', detalhe: parada === 0 ? 'Aberta hoje' : `Aberta há ${dias(parada)}, ainda não finalizada`, etapa: 0, destino: daSolicitacao };
}

const agrupar = <T extends { solicitacao_id: string }>(linhas: T[]) => {
  const m = new Map<string, T[]>();
  for (const l of linhas) m.set(l.solicitacao_id, [...(m.get(l.solicitacao_id) ?? []), l]);
  return m;
};

export async function panoramaSuprimentos(c: Cliente, empresaId: string) {
  // Solicitações em andamento entram todas; as já atendidas, só as dos últimos 120 dias.
  const sols = (
    await c.query(
      `SELECT s.id, s.numero, s.tipo, s.status, s.data, s.necessidade, (s.finalizada_em AT TIME ZONE 'America/Sao_Paulo')::date AS finalizada,
              s.obra_id, o.codigo AS obra_codigo, o.nome AS obra_nome, u.nome AS solicitante,
              (SELECT count(*)::int FROM solicitacoes_itens si WHERE si.solicitacao_id = s.id) AS itens,
              (SELECT string_agg(si.descricao, ', ' ORDER BY si.descricao) FROM solicitacoes_itens si WHERE si.solicitacao_id = s.id) AS resumo,
              -- Mesmo critério da referência orçamentária: serviço do direto leva BDI; insumo e indireto vão pelo custo.
              (SELECT sum(si.quantidade * custo_obra_item(oi.id) * CASE WHEN oi.tipo = 'composicao' AND si.indireto_no_id IS NULL THEN 1 + coalesce(o.bdi_percentual, 0) / 100 ELSE 1 END)
                 FROM solicitacoes_itens si JOIN obra_itens oi ON oi.id = si.obra_item_id WHERE si.solicitacao_id = s.id) AS estimado
         FROM solicitacoes_compra s LEFT JOIN usuarios u ON u.id = s.solicitante_id LEFT JOIN obras o ON o.id = s.obra_id
        WHERE s.empresa_id = $1 AND s.status <> 'cancelada' AND (s.status <> 'atendida' OR s.data > current_date - 120)
        ORDER BY s.numero DESC LIMIT 501`,
      [empresaId],
    )
  ).rows;
  const temMais = sols.length > 500;
  if (temMais) sols.length = 500;
  const ids = sols.map((s) => s.id);

  const cotacoes = (
    await c.query(
      `SELECT k.id, k.numero, k.status, k.solicitacao_id,
              (SELECT count(*)::int FROM cotacoes_fornecedores f WHERE f.cotacao_id = k.id) AS fornecedores,
              (SELECT count(*)::int FROM cotacoes_fornecedores f WHERE f.cotacao_id = k.id AND EXISTS (SELECT 1 FROM cotacoes_precos p WHERE p.cotacao_fornecedor_id = f.id)) AS responderam,
              (SELECT sum(i.quantidade * (SELECT min(p.preco_unitario_centavos) FROM cotacoes_precos p WHERE p.cotacao_item_id = i.id)) FROM cotacoes_itens i WHERE i.cotacao_id = k.id) AS menor
         FROM cotacoes k WHERE k.empresa_id = $1 AND k.solicitacao_id = ANY($2::uuid[]) AND k.status <> 'cancelada'
        ORDER BY (k.status = 'aberta') DESC, k.numero DESC`,
      [empresaId, ids],
    )
  ).rows;
  const pedidos = (
    await c.query(
      `SELECT p.id, p.numero, p.status, p.solicitacao_id, p.total_centavos AS total, (p.atualizado_em AT TIME ZONE 'America/Sao_Paulo')::date AS fechado,
              coalesce((SELECT sum(pi.quantidade * pi.preco_unitario_centavos) FROM pedidos_itens pi WHERE pi.pedido_id = p.id), 0) AS total_itens,
              coalesce((SELECT sum(least(pi.quantidade, r.q) * pi.preco_unitario_centavos)
                          FROM pedidos_itens pi
                          JOIN (SELECT ni.pedido_item_id, sum(ni.quantidade_pedido) AS q FROM notas_itens ni JOIN notas_fiscais n ON n.id = ni.nota_id
                                 WHERE n.pedido_id = p.id AND n.excluido_em IS NULL AND n.status <> 'cancelada' GROUP BY ni.pedido_item_id) r ON r.pedido_item_id = pi.id
                         WHERE pi.pedido_id = p.id), 0) AS recebido
         FROM pedidos_compra p WHERE p.empresa_id = $1 AND p.solicitacao_id = ANY($2::uuid[]) AND p.status <> 'cancelado' ORDER BY p.numero`,
      [empresaId, ids],
    )
  ).rows;
  const contratos = (
    await c.query(
      `SELECT k.id, k.numero, k.status, k.solicitacao_id, (k.atualizado_em AT TIME ZONE 'America/Sao_Paulo')::date AS fechado,
              coalesce(k.valor_global_centavos, (SELECT round(sum(ci.quantidade * ci.preco_unitario_centavos)) FROM contratos_itens ci WHERE ci.contrato_id = k.id), 0) AS valor,
              coalesce((SELECT sum(m.valor_centavos) FROM medicoes m WHERE m.contrato_id = k.id AND m.status = 'aprovada'), 0) AS medido,
              (SELECT json_build_object('id', m.id, 'numero', m.numero) FROM medicoes m WHERE m.contrato_id = k.id AND m.status = 'aguardando_aprovacao' ORDER BY m.numero LIMIT 1) AS medicao_pendente
         FROM contratos k WHERE k.empresa_id = $1 AND k.solicitacao_id = ANY($2::uuid[]) AND k.status <> 'cancelado' ORDER BY k.numero`,
      [empresaId, ids],
    )
  ).rows;

  const porCotacao = agrupar(cotacoes);
  const porPedido = agrupar(pedidos);
  const porContrato = agrupar(contratos);
  const hoje = hojeBrasil();

  const linhas: LinhaPanorama[] = sols.map((s) => {
    const k = porCotacao.get(s.id)?.[0];
    const cot: Cotacao | null = k ? { ...k, menor: k.menor === null ? null : Number(k.menor) } : null;
    const ps: Pedido[] = (porPedido.get(s.id) ?? []).map((p) => ({ ...p, total: Number(p.total), total_itens: Number(p.total_itens), recebido: Number(p.recebido), fechado: String(p.fechado) }));
    const ks: Contrato[] = (porContrato.get(s.id) ?? []).map((x) => ({ ...x, valor: Number(x.valor), medido: Number(x.medido), fechado: String(x.fechado) }));
    const sit = situar({ id: s.id, tipo: s.tipo, status: s.status, data: String(s.data), finalizada: s.finalizada ? String(s.finalizada) : null }, cot, ps, ks, hoje);

    let centavos: number | null = null;
    let valorTipo: LinhaPanorama['valorTipo'] = null;
    if (ps.length || ks.length) {
      centavos = ps.reduce((t, p) => t + p.total, 0) + ks.reduce((t, x) => t + x.valor, 0);
      valorTipo = ps.length && ks.length ? 'pedido e contrato' : ps.length ? 'pedido' : 'contrato';
    } else if (cot?.menor != null) {
      centavos = cot.menor;
      valorTipo = 'menor preço';
    } else if (s.estimado !== null) {
      centavos = Number(s.estimado);
      valorTipo = 'estimado';
    }

    return {
      id: s.id,
      numero: s.numero,
      tipo: s.tipo,
      resumo: s.resumo ?? 'Sem itens',
      itens: s.itens,
      obra: s.obra_id ? { id: s.obra_id, codigo: s.obra_codigo, nome: s.obra_nome } : null,
      solicitante: s.solicitante,
      necessidade: s.necessidade ? String(s.necessidade) : null,
      diasPrazo: s.necessidade && sit.grupo !== 'concluida' ? diasEntre(hoje, String(s.necessidade)) : null,
      ...sit,
      valor: centavos === null ? null : Math.round(centavos) / 100,
      valorTipo,
    };
  });

  // Atrasadas e de prazo mais próximo primeiro; sem data depois; concluídas no fim.
  const ordem = (l: LinhaPanorama) => (l.grupo === 'concluida' ? 200000 : (l.diasPrazo ?? 100000));
  linhas.sort((a, b) => ordem(a) - ordem(b) || b.numero - a.numero);
  return { temMais, solicitacoes: linhas };
}
