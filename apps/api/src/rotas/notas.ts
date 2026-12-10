// Etapa 5 · Notas fiscais: importação do XML (NF-e/NFC-e), lançamento manual, conferência,
// apropriação por item (com regras aprendidas), vínculo com abastecimentos e OS e geração do lançamento.
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { renumerarMedicoes } from '../lib/medicao-ordem.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp, naoEncontrado } from '../lib/erros.ts';
import { cancelarContasAPagar, corpoPostAutorizacoes, criarAutorizacaoPagamento, gerarContasAPagar, registrarMedicaoDaNota } from './contratos.ts';
import { conferirFaturamento, empresasDoFaturamento } from '../lib/faturamento.ts';
import { hojeBrasil } from '../lib/frota.ts';
import { somarDias } from '../lib/financeiro.ts';
import { ErroNfe, fecharCentavos, formaDoTPag, lerNfe, type NotaNfe } from '../lib/nfe.ts';
import { ErroPdf, lerPdf } from '../lib/pdf.ts';
import { completarLeitura, completarPelaChave, interpretarNotaPdf, leituraSuficiente, notaVazia, type NotaLida } from '../lib/nota-pdf.ts';
import { chaveAceita } from '../lib/code128.ts';
import { ErroIa, iaDisponivel, lerNotaComIa } from '../lib/ia-nota.ts';
import { cnpjValido } from '../lib/cnpj.ts';
import { escolherRegra, normalizar, sugerirPorPalavras, type Regra } from '../lib/sugestoes.ts';
import { bitolaMm, atualizarStatusRecebimento, esquemaLigarNotaPedido, ligarNotaAoPedido } from './suprimentos.ts';
import { empresaDo, exigir } from '../sessao.ts';
import { LIMITE_IA } from '../lib/limites.ts';
import { cortarLista, conferirPeriodo, diaQuery, lerQuery, opcaoQuery } from '../lib/consulta.ts';
import { unidadeCanonica } from '../lib/unidades-insumo.ts';
import { avisosEstoqueObra, fatorPadrao, planejarEntradasObra, registrarEntradasNota, registrarEntradasObra, removerEntradasNota, validarApropriacaoObra } from '../lib/estoque.ts';
import { cadastrosParaIa, vinculoDoItem } from '../lib/vinculos.ts';
import { baixarParcela, dinheiro, esquemaBaixa, numeroBr } from './financeiro.ts';

const reais = (c: unknown) => (c === null || c === undefined ? null : Number(c) / 100);
const UUID = /^[0-9a-f-]{36}$/i;
const dataObrig = (msg: string) => z.string({ required_error: msg }).regex(/^\d{4}-\d{2}-\d{2}$/, msg);
const uuidOpc = z.union([z.string().uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null);
const textoOpc = (max = 200) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const MODELOS = ['nfe', 'nfce', 'nfse', 'cte', 'cupom', 'recibo', 'outro'] as const;
/** Origens em que os dados fiscais e os itens podem ser corrigidos à mão. */
const DIGITAVEL = new Set(['manual', 'pdf', 'chave']);
const FORMAS = ['pix', 'boleto', 'transferencia', 'cartao', 'dinheiro', 'cheque', 'debito_automatico', 'permuta'] as const;

const esquemaDuplicata = z.object({ numero: textoOpc(30), vencimento: dataObrig('Vencimento inválido.'), valor: dinheiro('o valor da parcela') });

const esquemaItemManual = z.object({
  descricao: z.string({ required_error: 'Descreva o item.' }).trim().min(2, 'Descreva o item.').max(2000),
  unidade: textoOpc(10),
  quantidade: z.preprocess(numeroBr, z.number({ invalid_type_error: 'Quantidade inválida.' }).positive('Quantidade inválida.').max(10_000_000)).optional().default(1),
  valor: dinheiro('o valor do item'),
  planoContaId: uuidOpc,
  centroCustoId: uuidOpc,
  veiculoId: uuidOpc,
});

const esquemaNotaManual = z.object({
  direcao: z.enum(['entrada', 'saida']).optional().default('entrada'),
  modelo: z.enum(MODELOS).optional().default('nfe'),
  numero: textoOpc(20),
  serie: textoOpc(5),
  chaveAcesso: z.union([z.string(), z.null()]).optional().transform((v) => (v ?? '').replace(/\D/g, '') || null)
    .refine((v) => v === null || v.length === 44 || v.length === 50, 'A chave de acesso tem 44 números (NF-e) ou 50 (NFS-e nacional).'),
  dataEmissao: dataObrig('Data de emissão inválida.'),
  competencia: dataObrig('Data de competência inválida.').optional(),
  fornecedorId: uuidOpc,
  clienteId: uuidOpc,
  frete: dinheiro('o frete', { positivo: false }).optional().default(0),
  desconto: dinheiro('o desconto', { positivo: false }).optional().default(0),
  outras: dinheiro('outras despesas', { positivo: false }).optional().default(0),
  formaPagamento: z.union([z.enum(FORMAS), z.literal(''), z.null()]).optional().transform((v) => v || null),
  observacoes: textoOpc(1000),
  itens: z.array(esquemaItemManual).min(1, 'Inclua pelo menos um item.').max(300),
  duplicatas: z.array(esquemaDuplicata).max(120).optional().default([]),
});

const esquemaAlterarNota = z
  .object({
    competencia: dataObrig('Data de competência inválida.'),
    observacoes: textoOpc(1000),
    // CNPJ/CPF em nome de quem o documento saiu (só números).
    faturadoDocumento: z.union([z.string().max(20), z.null()]).transform((v) => (v ?? '').replace(/\D/g, '') || null),
    fornecedorId: uuidOpc,
    clienteId: uuidOpc,
    formaPagamento: z.union([z.enum(FORMAS), z.literal(''), z.null()]).transform((v) => v || null),
    duplicatas: z.array(esquemaDuplicata).max(120),
    // Só para notas lançadas à mão:
    modelo: z.enum(MODELOS),
    numero: textoOpc(20),
    serie: textoOpc(5),
    dataEmissao: dataObrig('Data de emissão inválida.'),
    frete: dinheiro('o frete', { positivo: false }),
    desconto: dinheiro('o desconto', { positivo: false }),
    outras: dinheiro('outras despesas', { positivo: false }),
  })
  .partial()
  .strict();

const esquemaAlterarItem = z
  .object({
    planoContaId: uuidOpc,
    centroCustoId: uuidOpc,
    veiculoId: uuidOpc,
    // Estoque: insumo e quantas unidades do insumo vale cada unidade da nota (t → kg = 1000).
    // Construtora: obra, insumo da obra e etapa da EAP (apropriação do estoque).
    obraId: uuidOpc,
    obraItemId: uuidOpc,
    eapNoId: uuidOpc,
    obraEstoqueId: uuidOpc,
    insumoId: uuidOpc,
    fatorEstoque: z.union([z.preprocess(numeroBr, z.number({ invalid_type_error: 'Fator inválido.' }).positive('O fator precisa ser maior que zero.').max(1_000_000)), z.null()]),
    // Só para notas lançadas à mão:
    descricao: z.string().trim().min(2, 'Descreva o item.').max(2000),
    unidade: textoOpc(10),
    quantidade: z.preprocess(numeroBr, z.number({ invalid_type_error: 'Quantidade inválida.' }).positive('Quantidade inválida.').max(10_000_000)),
    valor: dinheiro('o valor do item'),
    // Vínculo com um item do pedido de compra (nota ligada a pedido) e quanto deste item a linha recebe.
    pedidoItemId: uuidOpc,
    quantidadePedido: z
      .union([z.preprocess(numeroBr, z.number({ invalid_type_error: 'Quantidade inválida.' }).positive('Quantidade inválida.').max(10_000_000)), z.null()])
      .optional(),
  })
  .partial()
  .strict();

const esquemaConfirmar = z.object({
  confirmarFaturamento: z.boolean().optional(),
  faturamentoJustificativa: textoOpc(300),
  vencimento: dataObrig('Vencimento inválido.').optional(),
  baixa: esquemaBaixa.omit({ juros: true, desconto: true }).optional().nullable(),
  aprender: z.boolean().optional().default(true),
  // Fornecedor com contrato vigente: lançar a nota sem ligá-la a nenhum só com esta confirmação.
  confirmarSemContrato: z.boolean().optional(),
});

const esquemaContratoDaNota = z.object({
  contratoId: z.string().uuid().nullable(),
  pagamento: z.enum(['nota', 'autorizacao']).optional(),
  autorizacaoId: z.string().uuid().nullable().optional(),
  // Serviço: a medição aprovada que esta nota recebe. A autorização de pagamento nasce (ou é reaproveitada) pela alçada da empresa.
  medicaoId: z.string().uuid().nullable().optional(),
  itens: z.array(z.object({ contratoItemId: z.string().uuid(), quantidade: z.number().min(0, 'Quantidade inválida.') })).max(200).optional().default([]),
});

/** Contratos de fornecimento: a nota paga. Nos demais, paga a autorização de pagamento. */
const pagamentoSugerido = (escopo: string | null) => (escopo === 'mat' || escopo === 'mat_eq' ? 'nota' : 'autorizacao');

// ---------- Leitura ----------
type Nota = Record<string, any>;

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const palavras = (s: string) => semAcento(s).split(/[^A-Z0-9]+/).filter((t) => t.length >= 2);
/** Parte das palavras do texto menor que aparece no maior (0 a 1). */
function parecenca(a: string[], b: string[]) {
  const [menor, maior] = a.length <= b.length ? [a, b] : [b, a];
  if (!menor.length) return 0;
  const conjunto = new Set(maior);
  return menor.filter((t) => conjunto.has(t)).length / menor.length;
}

/** Quantos kg cabem em 1 unidade de massa (kg, t, g); null para as demais unidades. */
export function kgDaUnidade(u: string): number | null {
  const c = unidadeCanonica(semAcento(u));
  return c === 'kg' ? 1 : c === 't' ? 1000 : c === 'g' ? 0.001 : null;
}

/**
 * Sugere, para cada item da nota, o item do pedido de mesma unidade (ou de massa: kg, t e g se convertem), com saldo e
 * descrição parecida (o usuário confere). A quantidade sugerida vem na unidade do pedido.
 */
export function sugerirVinculos(
  itensNota: { id: string; descricao: string; unidade: string; quantidade: number }[],
  itensPedido: { id: string; descricao: string; unidade: string; quantidade: number; recebido: number }[],
) {
  const usados = new Set<string>();
  const out: { notaItemId: string; pedidoItemId: string; quantidade: number }[] = [];
  for (const ni of itensNota) {
    const tn = palavras(ni.descricao);
    let melhor: { item: (typeof itensPedido)[number]; score: number; fator: number } | null = null;
    for (const pi of itensPedido) {
      if (usados.has(pi.id)) continue;
      // "BR" e "Barra" são a mesma unidade; kg, t e g se convertem (aço pedido em t e faturado em kg).
      let fator = 1;
      if (unidadeCanonica(semAcento(pi.unidade)) !== unidadeCanonica(semAcento(ni.unidade))) {
        const kn = kgDaUnidade(ni.unidade);
        const kp = kgDaUnidade(pi.unidade);
        if (kn === null || kp === null) continue;
        fator = kn / kp;
      }
      // Bitolas diferentes nunca casam.
      const bn = bitolaMm(ni.descricao);
      const bp = bitolaMm(pi.descricao);
      if (bn !== null && bp !== null && Math.abs(bn - bp) > 0.5) continue;
      const saldo = pi.quantidade - pi.recebido;
      if (saldo <= 0.0005) continue;
      const mesmaBitola = bn !== null && bp !== null && palavras(ni.descricao).some((x) => !/\d/.test(x) && x.length > 2 && palavras(pi.descricao).includes(x));
      const score = mesmaBitola ? 1 : parecenca(tn, palavras(pi.descricao));
      if (score >= 0.6 && (!melhor || score > melhor.score)) melhor = { item: pi, score, fator };
    }
    if (melhor) {
      usados.add(melhor.item.id);
      const q = Math.round(ni.quantidade * melhor.fator * 1000) / 1000;
      out.push({ notaItemId: ni.id, pedidoItemId: melhor.item.id, quantidade: Math.min(q, melhor.item.quantidade - melhor.item.recebido) });
    }
  }
  return out;
}

async function carregarNota(c: Cliente, empresaId: string, id: string, travar = false) {
  if (!UUID.test(id)) throw naoEncontrado('Nota');
  const n = (
    await c.query(
      `SELECT n.*, coalesce(f.nome_fantasia, f.razao_social) AS fornecedor_nome, f.criado_automaticamente AS fornecedor_novo,
              coalesce(cl.nome_fantasia, cl.razao_social) AS cliente_nome,
              (SELECT numero FROM pedidos_compra pc WHERE pc.id = n.pedido_id) AS pedido_numero,
              (SELECT numero FROM contratos k WHERE k.id = n.contrato_id) AS contrato_numero,
              (SELECT numero FROM autorizacoes_pagamento a WHERE a.id = n.autorizacao_id) AS autorizacao_numero,
              (SELECT json_build_object('id', a.id, 'nome', a.nome, 'tipo', a.tipo, 'tamanho', a.tamanho) FROM notas_anexos a WHERE a.nota_id = n.id ORDER BY a.criado_em DESC LIMIT 1) AS anexo
         FROM notas_fiscais n LEFT JOIN fornecedores f ON f.id = n.fornecedor_id LEFT JOIN clientes cl ON cl.id = n.cliente_id
        WHERE n.id = $1 AND n.empresa_id = $2 AND n.excluido_em IS NULL ${travar ? 'FOR UPDATE OF n' : ''}`,
      [id, empresaId],
    )
  ).rows[0];
  if (!n) throw naoEncontrado('Nota');
  return n as Nota;
}

/** Pedido de compra ligado à nota: condições, frete, total e os itens do pedido, marcando os que estão nesta nota. */
async function pedidoDaNota(c: Cliente, pedidoId: string, notaId: string) {
  const p = (
    await c.query(
      'SELECT id, numero, data, status, condicao_pagamento, previsao_entrega, frete_centavos, frete_tipo, total_centavos FROM pedidos_compra WHERE id = $1',
      [pedidoId],
    )
  ).rows[0];
  if (!p) return null;
  const itens = (
    await c.query(
      `SELECT pi.id, pi.descricao, pi.unidade, pi.quantidade, pi.preco_unitario_centavos,
              EXISTS (SELECT 1 FROM notas_itens ni WHERE ni.pedido_item_id = pi.id AND ni.nota_id = $2) AS nesta_nota
         FROM pedidos_itens pi WHERE pi.pedido_id = $1 ORDER BY pi.descricao, pi.id`,
      [pedidoId, notaId],
    )
  ).rows;
  return {
    id: p.id as string,
    numero: p.numero as number,
    data: p.data,
    status: p.status as string,
    condicaoPagamento: (p.condicao_pagamento as string | null) ?? null,
    previsaoEntrega: p.previsao_entrega ?? null,
    freteTipo: (p.frete_tipo as string | null) ?? null,
    frete: reais(p.frete_centavos) ?? 0,
    total: reais(p.total_centavos) ?? 0,
    itens: itens.map((i) => {
      const quantidade = Number(i.quantidade);
      const preco = Number(i.preco_unitario_centavos) / 100;
      return { id: i.id as string, descricao: i.descricao as string, unidade: i.unidade as string, quantidade, preco, total: Math.round(quantidade * preco * 100) / 100, nestaNota: !!i.nesta_nota };
    }),
  };
}

async function detalharNota(c: Cliente, empresaId: string, id: string) {
  const n = await carregarNota(c, empresaId, id);
  const itens = (
    await c.query(
      `SELECT i.*, pc.codigo AS plano_codigo, pc.nome AS plano_nome, pc.tipo AS plano_tipo, cc.nome AS centro_nome, v.codigo AS veiculo_codigo,
              (SELECT json_build_object('n', count(*), 'litros', coalesce(sum(a.litros), 0), 'valor', coalesce(sum(a.valor_total_centavos), 0),
                                        'veiculos', string_agg(DISTINCT va.codigo, ', '))
                 FROM abastecimentos a JOIN veiculos va ON va.id = a.veiculo_id WHERE a.nota_item_id = i.id AND a.excluido_em IS NULL) AS abast,
              (SELECT json_build_object('n', count(*), 'valor', coalesce(sum(round(oi.quantidade * oi.valor_unitario_centavos)), 0),
                                        'ordens', string_agg(DISTINCT '#' || o.numero || ' ' || vo.codigo, ', '))
                 FROM os_itens oi JOIN ordens_servico o ON o.id = oi.os_id JOIN veiculos vo ON vo.id = o.veiculo_id
                WHERE oi.nota_item_id = i.id AND oi.excluido_em IS NULL) AS os
         , ins.nome AS insumo_nome, ins.unidade AS insumo_unidade, obi.descricao AS obra_item_descricao, en.codigo AS eap_codigo
         FROM notas_itens i LEFT JOIN plano_contas pc ON pc.id = i.plano_conta_id LEFT JOIN insumos ins ON ins.id = i.insumo_id LEFT JOIN obra_itens obi ON obi.id = i.obra_item_id LEFT JOIN eap_nos en ON en.id = i.eap_no_id
         LEFT JOIN centros_custo cc ON cc.id = i.centro_custo_id LEFT JOIN veiculos v ON v.id = i.veiculo_id
        WHERE i.nota_id = $1 ORDER BY i.numero_item, i.criado_em`,
      [n.id],
    )
  ).rows;
  const duplicatas = (await c.query('SELECT * FROM notas_duplicatas WHERE nota_id = $1 ORDER BY vencimento, numero', [n.id])).rows;
  let lancamento = null;
  if (n.lancamento_id) {
    const l = (
      await c.query(
        `SELECT l.id, l.status, count(p.*)::int AS parcelas, count(p.*) FILTER (WHERE p.status = 'paga')::int AS pagas
           FROM lancamentos l LEFT JOIN parcelas p ON p.lancamento_id = l.id WHERE l.id = $1 GROUP BY l.id`,
        [n.lancamento_id],
      )
    ).rows[0];
    if (l) lancamento = { id: l.id, status: l.status, parcelas: l.parcelas, pagas: l.pagas };
  }
  const divergencias = n.pedido_id ? await divergenciasPedido(c, n.id) : [];
  const publica = notaPublica(n, itens, duplicatas, lancamento, divergencias);
  if (n.pedido_id) publica.pedido = await pedidoDaNota(c, n.pedido_id, n.id);
  return { ...publica, estoqueAvisos: await estoqueAvisosDaNota(c, n) };
}

/** Itens de obra que não entram no estoque (antes de confirmar) ou que ficaram sem entrada (nota já lançada). */
async function estoqueAvisosDaNota(c: Cliente, n: Nota): Promise<string[]> {
  if (n.direcao !== 'entrada' || n.status === 'cancelada') return [];
  if (n.status !== 'confirmada') return avisosEstoqueObra(c, n.id);
  const comEntrada = new Set((await c.query('SELECT m.nota_item_id FROM estoque_movimentos m JOIN notas_itens i ON i.id = m.nota_item_id WHERE i.nota_id = $1', [n.id])).rows.map((x) => x.nota_item_id as string));
  return (await planejarEntradasObra(c, n.id))
    .filter((p) => !comEntrada.has(p.item.id) && (p.motivo || p.entra))
    .map((p) => `Item ${p.item.numero_item}, ${p.item.descricao}: sem entrada no estoque${p.motivo ? `, ${p.motivo}` : ''}.`);
}

/**
 * Nota ligada a um pedido de compra: confere os itens com o pedido (quantidade, preço e vínculo).
 * Qualquer divergência bloqueia o lançamento da nota até ser corrigida.
 */
export async function divergenciasPedido(c: Cliente, notaId: string): Promise<string[]> {
  const out: string[] = [];
  const itens = (
    await c.query(
      `SELECT ni.id, ni.numero_item, ni.descricao, ni.valor_produto_centavos, ni.pedido_item_id, ni.quantidade_pedido,
              pi.quantidade AS pedido_quantidade, pi.preco_unitario_centavos AS pedido_preco
         FROM notas_itens ni LEFT JOIN pedidos_itens pi ON pi.id = ni.pedido_item_id
        WHERE ni.nota_id = $1 ORDER BY ni.numero_item, ni.criado_em`,
      [notaId],
    )
  ).rows;
  if (!itens.length) return out;
  const semVinculo = itens.filter((i) => !i.pedido_item_id).length;
  if (semVinculo) out.push(semVinculo === 1 ? '1 item da nota não está ligado a um item do pedido.' : `${semVinculo} itens da nota não estão ligados a itens do pedido.`);
  // Quantidade recebida (na unidade do pedido) de cada item do pedido, somando todas as notas ligadas a ele.
  const pedidoIds = [...new Set(itens.filter((i) => i.pedido_item_id).map((i) => i.pedido_item_id as string))];
  const recebido = new Map<string, number>();
  if (pedidoIds.length) {
    const r = await c.query(
      `SELECT ni.pedido_item_id, sum(ni.quantidade_pedido) AS qtd FROM notas_itens ni JOIN notas_fiscais n ON n.id = ni.nota_id
        WHERE ni.pedido_item_id = ANY($1::uuid[]) AND n.excluido_em IS NULL AND n.status <> 'cancelada' GROUP BY ni.pedido_item_id`,
      [pedidoIds],
    );
    for (const x of r.rows) recebido.set(x.pedido_item_id, Number(x.qtd ?? 0));
  }
  const reais = (cent: number) => (cent / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  // O preço do pedido já é líquido do desconto da cotação; a nota traz o item bruto e o desconto no total. Compara
  // líquido com líquido, rateando o desconto da nota pelos itens. Frete, IPI e outras despesas ficam de fora.
  const desconto = Number((await c.query('SELECT desconto_centavos FROM notas_fiscais WHERE id = $1', [notaId])).rows[0]?.desconto_centavos ?? 0);
  const totalProdutos = itens.reduce((s, i) => s + Number(i.valor_produto_centavos), 0);
  const parteLiquida = totalProdutos > 0 ? 1 - desconto / totalProdutos : 1;
  for (const i of itens) {
    if (!i.pedido_item_id) continue;
    const rotulo = `Item ${i.numero_item}, ${i.descricao}:`;
    const qtdPedido = Number(i.pedido_quantidade);
    const qtdRecebida = Number(i.quantidade_pedido ?? 0);
    if (recebido.get(i.pedido_item_id)! > qtdPedido * 1.005)
      out.push(`${rotulo} a quantidade recebida (${recebido.get(i.pedido_item_id)!.toLocaleString('pt-BR')}) passa da quantidade do pedido (${qtdPedido.toLocaleString('pt-BR')}).`);
    const precoPedido = Number(i.pedido_preco);
    const esperado = Math.round(qtdRecebida * precoPedido);
    const bruto = Number(i.valor_produto_centavos);
    const valor = Math.round(bruto * parteLiquida);
    const tolerancia = Math.max(1, Math.abs(esperado) * 0.005);
    if (Math.abs(valor - esperado) > tolerancia) {
      const daNota = desconto ? `${reais(valor)} líquido: bruto ${reais(bruto)} menos ${reais(bruto - valor)} de desconto` : reais(valor);
      out.push(`${rotulo} valor da nota (${daNota}) diferente do pedido (${reais(esperado)} para ${qtdRecebida.toLocaleString('pt-BR')} unid. a ${reais(precoPedido)}).`);
    }
  }
  return out;
}

function notaPublica(n: Nota, itens: Nota[], duplicatas: Nota[], lancamento: unknown, divergencias: string[] = []) {
  const tipo = n.direcao === 'saida' ? 'receita' : 'despesa';
  const somaItens = itens.reduce((s, i) => s + Number(i.valor_custo_centavos), 0);
  const somaDup = duplicatas.reduce((s, d) => s + Number(d.valor_centavos), 0);
  const pendencias: string[] = [];
  if (tipo === 'despesa' && !n.fornecedor_id) pendencias.push('Escolha o fornecedor.');
  if (tipo === 'receita' && !n.cliente_id) pendencias.push('Escolha o cliente.');
  const semCategoria = itens.filter((i) => !i.plano_conta_id).length;
  if (semCategoria) pendencias.push(semCategoria === 1 ? '1 item sem categoria.' : `${semCategoria} itens sem categoria.`);
  const tipoErrado = itens.filter((i) => i.plano_conta_id && i.plano_tipo !== tipo).length;
  if (tipoErrado) pendencias.push(`${tipoErrado} item(ns) com categoria de ${tipo === 'despesa' ? 'receita' : 'despesa'}.`);
  if (somaItens !== Number(n.total_centavos)) pendencias.push('A soma dos itens é diferente do total da nota.');
  if (duplicatas.length && somaDup !== Number(n.total_centavos)) pendencias.push('A soma das parcelas é diferente do total da nota.');
  if (Number(n.total_centavos) <= 0) pendencias.push('O total da nota precisa ser maior que zero.');
  const lido = n.leitura?.totalLido;
  pendencias.push(...divergencias);
  if (typeof lido === 'number' && lido > 0 && lido !== Number(n.total_centavos))
    pendencias.push(`O total calculado é diferente do total impresso no documento (${(lido / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}).`);
  return {
    id: n.id,
    direcao: n.direcao,
    tipo,
    modelo: n.modelo,
    chaveAcesso: n.chave_acesso,
    numero: n.numero,
    serie: n.serie,
    dataEmissao: n.data_emissao,
    competencia: n.competencia,
    fornecedorId: n.fornecedor_id,
    fornecedorNome: n.fornecedor_nome ?? null,
    fornecedorNovo: n.fornecedor_novo ?? false,
    pedido: n.pedido_id ? { id: n.pedido_id as string, numero: n.pedido_numero as number } : null,
    contrato: n.contrato_id
      ? {
          id: n.contrato_id as string,
          numero: n.contrato_numero as number,
          pagamento: n.contrato_pagamento as 'nota' | 'autorizacao',
          autorizacao: n.autorizacao_id ? { id: n.autorizacao_id as string, numero: n.autorizacao_numero as number } : null,
          itens: (n.contrato_itens ?? []) as { contratoItemId: string; quantidade: number }[],
        }
      : null,
    clienteId: n.cliente_id,
    clienteNome: n.cliente_nome ?? null,
    emitenteNome: n.emitente_nome,
    emitenteDocumento: n.emitente_documento,
    naturezaOperacao: n.natureza_operacao,
    totais: {
      produtos: reais(n.valor_produtos_centavos),
      frete: reais(n.frete_centavos),
      seguro: reais(n.seguro_centavos),
      desconto: reais(n.desconto_centavos),
      outras: reais(n.outras_centavos),
      ipi: reais(n.ipi_centavos),
      icmsSt: reais(n.icms_st_centavos),
      total: reais(n.total_centavos),
    },
    formaPagamento: n.forma_pagamento,
    informacoes: n.informacoes,
    observacoes: n.observacoes,
    faturadoDocumento: (n.faturado_documento ?? null) as string | null,
    faturamentoJustificativa: (n.faturamento_justificativa ?? null) as string | null,
    avisos: n.avisos ?? [],
    origem: n.origem,
    status: n.status,
    temXml: !!n.xml,
    anexo: n.anexo ?? null,
    leitura: n.leitura ?? null,
    conferidoEm: n.conferido_em,
    lancamento,
    pendencias,
    itens: itens.map((i) => ({
      id: i.id,
      numeroItem: i.numero_item,
      codigoProduto: i.codigo_produto,
      descricao: i.descricao,
      ncm: i.ncm,
      cfop: i.cfop,
      unidade: i.unidade,
      quantidade: Number(i.quantidade),
      valorProduto: reais(i.valor_produto_centavos),
      valorCusto: reais(i.valor_custo_centavos),
      planoContaId: i.plano_conta_id,
      planoCodigo: i.plano_codigo ?? null,
      planoNome: i.plano_nome ?? null,
      centroCustoId: i.centro_custo_id,
      centroNome: i.centro_nome ?? null,
      veiculoId: i.veiculo_id,
      veiculoCodigo: i.veiculo_codigo ?? null,
      obraId: i.obra_id ?? null,
      obraEstoqueId: i.obra_estoque_id ?? null,
      obraItemId: i.obra_item_id ?? null,
      obraItemDescricao: i.obra_item_descricao ?? null,
      eapNoId: i.eap_no_id ?? null,
      eapCodigo: i.eap_codigo ?? null,
      pedidoItemId: i.pedido_item_id ?? null,
      quantidadePedido: i.quantidade_pedido === null || i.quantidade_pedido === undefined ? null : Number(i.quantidade_pedido),
      insumoId: i.insumo_id ?? null,
      insumoNome: i.insumo_nome ?? null,
      insumoUnidade: i.insumo_unidade ?? null,
      fatorEstoque: i.fator_estoque === null || i.fator_estoque === undefined ? null : Number(i.fator_estoque),
      vinculoSugestao: i.vinculo_sugestao ?? null,
      sugestao: i.sugestao,
      abastecimentos: i.abast && Number(i.abast.n) ? { quantidade: Number(i.abast.n), litros: Number(i.abast.litros), valor: Number(i.abast.valor) / 100, veiculos: i.abast.veiculos } : null,
      os: i.os && Number(i.os.n) ? { quantidade: Number(i.os.n), valor: Number(i.os.valor) / 100, ordens: i.os.ordens } : null,
    })),
    duplicatas: duplicatas.map((d) => ({ id: d.id, numero: d.numero, vencimento: d.vencimento, valor: reais(d.valor_centavos) })),
  };
}

// ---------- Apoio ----------
async function regrasDaEmpresa(c: Cliente, empresaId: string): Promise<Regra[]> {
  const r = await c.query(
    `SELECT r.* FROM regras_apropriacao r JOIN plano_contas pc ON pc.id = r.plano_conta_id
      WHERE r.empresa_id = $1 AND r.ativo AND pc.ativo AND pc.aceita_lancamento`,
    [empresaId],
  );
  return r.rows.map((x) => ({
    id: x.id,
    fornecedorId: x.fornecedor_id,
    textoContem: x.texto_contem,
    ncm: x.ncm,
    planoContaId: x.plano_conta_id,
    centroCustoId: x.centro_custo_id,
    veiculoId: x.veiculo_id,
  }));
}

type Sugerido = { planoContaId: string | null; centroCustoId: string | null; veiculoId: string | null; regraId: string | null; sugestao: string | null };

/** Monta o sugeridor de apropriação (regras → categoria padrão do fornecedor → palavras-chave). */
async function criarSugeridor(c: Cliente, empresaId: string, tipo: 'receita' | 'despesa', fornecedorId: string | null) {
  const regras = await regrasDaEmpresa(c, empresaId);
  const planos = (await c.query('SELECT id, codigo, tipo FROM plano_contas WHERE empresa_id = $1 AND ativo AND aceita_lancamento', [empresaId])).rows;
  const porCodigo = new Map(planos.filter((p) => p.tipo === tipo).map((p) => [p.codigo, p.id]));
  const tipoDo = new Map(planos.map((p) => [p.id, p.tipo]));
  const centros = (await c.query('SELECT id, nome FROM centros_custo WHERE empresa_id = $1 AND ativo', [empresaId])).rows;
  const centroPorNome = new Map(centros.map((x) => [normalizar(x.nome), x.id]));
  let padraoFornecedor: string | null = null;
  if (fornecedorId) {
    padraoFornecedor = (await c.query('SELECT categoria_padrao_id FROM fornecedores WHERE id = $1', [fornecedorId])).rows[0]?.categoria_padrao_id ?? null;
    if (padraoFornecedor && tipoDo.get(padraoFornecedor) !== tipo) padraoFornecedor = null;
  }
  return (descricao: string, ncm: string | null): Sugerido => {
    const r = escolherRegra(regras, fornecedorId, descricao, ncm);
    if (r && tipoDo.get(r.planoContaId) === tipo)
      return { planoContaId: r.planoContaId, centroCustoId: r.centroCustoId, veiculoId: r.veiculoId, regraId: r.id, sugestao: 'regra' };
    if (tipo === 'receita') {
      const d = normalizar(descricao);
      const codigo = /\bBOMBEAMENTO\b|\bBOMBA\b/.test(d) ? '1.2' : /\bTAXA\b|\bESPERA\b|\bVOLUME MINIMO\b|\bFRETE\b|\bENTREGA\b/.test(d) ? '1.3' : '1.1';
      const plano = porCodigo.get(codigo) ?? porCodigo.get('1.1') ?? null;
      return { planoContaId: plano, centroCustoId: null, veiculoId: null, regraId: null, sugestao: plano ? 'palavras' : null };
    }
    const p = sugerirPorPalavras(descricao, ncm);
    if (p && porCodigo.get(p.codigo))
      return { planoContaId: porCodigo.get(p.codigo)!, centroCustoId: p.centro ? centroPorNome.get(normalizar(p.centro)) ?? null : null, veiculoId: null, regraId: null, sugestao: 'palavras' };
    if (padraoFornecedor) return { planoContaId: padraoFornecedor, centroCustoId: null, veiculoId: null, regraId: null, sugestao: 'fornecedor' };
    return { planoContaId: null, centroCustoId: null, veiculoId: null, regraId: null, sugestao: null };
  };
}

/** Acha o fornecedor (ou cliente) pelo CNPJ/CPF; se não existir, cadastra com os dados da nota. */
async function pessoaDaNota(c: pg.PoolClient, empresaId: string, nfe: NotaNfe, papel: 'fornecedor' | 'cliente') {
  const p = papel === 'fornecedor' ? nfe.emitente : nfe.destinatario;
  if (!p) return { id: null, novo: false };
  const tabela = papel === 'fornecedor' ? 'fornecedores' : 'clientes';
  if (p.documento) {
    const r = (await c.query(`SELECT id FROM ${tabela} WHERE empresa_id = $1 AND cnpj_cpf = $2 AND excluido_em IS NULL`, [empresaId, p.documento])).rows[0];
    if (r) return { id: r.id as string, novo: false };
  }
  const nome = p.nome.slice(0, 200);
  const fantasia = p.fantasia && normalizar(p.fantasia) !== normalizar(p.nome) ? p.fantasia.slice(0, 200) : null;
  if (papel === 'fornecedor') {
    const r = await c.query(
      `INSERT INTO fornecedores (empresa_id, categoria, tipo_pessoa, cnpj_cpf, razao_social, nome_fantasia, telefone, email, cidade, uf, criado_automaticamente)
       VALUES ($1,'fornecedor',$2,$3,$4,$5,$6,$7,$8,$9,true) RETURNING id`,
      [empresaId, p.tipoPessoa, p.documento, nome, fantasia, p.telefone, p.email, p.cidade, p.uf?.slice(0, 2) ?? null],
    );
    return { id: r.rows[0].id as string, novo: true };
  }
  const r = await c.query(
    `INSERT INTO clientes (empresa_id, tipo_pessoa, cnpj_cpf, razao_social, nome_fantasia, telefone, email, cidade, uf)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [empresaId, p.tipoPessoa, p.documento, nome, fantasia, p.telefone, p.email, p.cidade, p.uf?.slice(0, 2) ?? null],
  );
  return { id: r.rows[0].id as string, novo: true };
}

async function exigirRascunho(c: pg.PoolClient, empresaId: string, id: string) {
  const n = await carregarNota(c, empresaId, id, true);
  if (n.status !== 'rascunho' && n.status !== 'aguardando_conferencia')
    throw new ErroHttp(409, n.status === 'confirmada' ? 'A nota já foi confirmada. Para mudar, reabra a nota.' : 'Esta nota foi cancelada.');
  return n;
}

/** Nota lançada à mão: recalcula o total e distribui frete, outras e desconto pelos itens. */
async function recalcularManual(c: pg.PoolClient, notaId: string) {
  const n = (await c.query('SELECT * FROM notas_fiscais WHERE id = $1', [notaId])).rows[0];
  const itens = (await c.query('SELECT id, valor_produto_centavos FROM notas_itens WHERE nota_id = $1 ORDER BY numero_item, criado_em', [notaId])).rows;
  const produtos = itens.reduce((s, i) => s + Number(i.valor_produto_centavos), 0);
  const total = produtos + Number(n.frete_centavos) + Number(n.seguro_centavos) + Number(n.outras_centavos) + Number(n.ipi_centavos) + Number(n.icms_st_centavos) - Number(n.desconto_centavos);
  if (total < 0) throw new ErroHttp(400, 'O desconto não pode ser maior que o valor dos itens.');
  const custos = produtos > 0 ? fecharCentavos(itens.map((i) => Math.round((Number(i.valor_produto_centavos) * total) / produtos)), total) : itens.map(() => 0);
  for (const [k, i] of itens.entries()) await c.query('UPDATE notas_itens SET valor_custo_centavos = $2 WHERE id = $1', [i.id, custos[k]]);
  await c.query('UPDATE notas_fiscais SET valor_produtos_centavos = $2, total_centavos = $3, atualizado_em = now() WHERE id = $1', [notaId, produtos, total]);
}

async function validarApropriacao(c: Cliente, empresaId: string, tipo: string, a: { planoContaId?: string | null; centroCustoId?: string | null; veiculoId?: string | null }) {
  if (a.planoContaId) {
    const p = (await c.query('SELECT tipo, aceita_lancamento, nome FROM plano_contas WHERE id = $1 AND empresa_id = $2', [a.planoContaId, empresaId])).rows[0];
    if (!p) throw new ErroHttp(400, 'Categoria não encontrada.');
    if (!p.aceita_lancamento) throw new ErroHttp(400, `"${p.nome}" é um grupo. Escolha uma categoria dentro dele.`);
    if (p.tipo !== tipo) throw new ErroHttp(400, `"${p.nome}" é categoria de ${p.tipo}; esta nota é ${tipo}.`);
  }
  if (a.centroCustoId && !(await c.query('SELECT 1 FROM centros_custo WHERE id = $1 AND empresa_id = $2', [a.centroCustoId, empresaId])).rowCount)
    throw new ErroHttp(400, 'Centro de custo não encontrado.');
  if (a.veiculoId && !(await c.query('SELECT 1 FROM veiculos WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL', [a.veiculoId, empresaId])).rowCount)
    throw new ErroHttp(400, 'Veículo não encontrado.');
}

async function validarPessoa(c: Cliente, empresaId: string, direcao: string, fornecedorId: string | null, clienteId: string | null) {
  if (direcao === 'entrada' && clienteId) throw new ErroHttp(400, 'Nota de compra é de fornecedor, não de cliente.');
  if (direcao === 'saida' && fornecedorId) throw new ErroHttp(400, 'Nota de venda é para cliente, não para fornecedor.');
  if (fornecedorId && !(await c.query('SELECT 1 FROM fornecedores WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL', [fornecedorId, empresaId])).rowCount)
    throw new ErroHttp(400, 'Fornecedor não encontrado.');
  if (clienteId && !(await c.query('SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL', [clienteId, empresaId])).rowCount)
    throw new ErroHttp(400, 'Cliente não encontrado.');
}

/** Divide um valor em centavos na proporção dos pesos, fechando a soma exata. */
function dividirProporcional(total: number, pesos: number[]): number[] {
  const soma = pesos.reduce((s, p) => s + p, 0);
  if (soma <= 0) return fecharCentavos(pesos.map(() => Math.floor(total / pesos.length)), total);
  return fecharCentavos(pesos.map((p) => Math.round((total * p) / soma)), total);
}

async function desfazerLancamento(c: pg.PoolClient, n: Nota, usuarioId: string) {
  await removerEntradasNota(c, n.id);
  // A conta é da autorização de pagamento: a nota só estava anexada a ela.
  if (n.contrato_pagamento === 'autorizacao') return;
  const canceladas = await c.query("UPDATE medicoes SET status = 'cancelada', atualizado_em = now() WHERE nota_id = $1 AND status <> 'cancelada' RETURNING contrato_id", [n.id]);
  for (const contratoId of new Set(canceladas.rows.map((x) => x.contrato_id as string))) await renumerarMedicoes(c, contratoId);
  if (!n.lancamento_id) return;
  const pagas = (await c.query("SELECT count(*)::int AS n FROM parcelas WHERE lancamento_id = $1 AND status = 'paga'", [n.lancamento_id])).rows[0].n;
  if (pagas) throw new ErroHttp(409, 'Há parcelas desta nota já pagas. Estorne os pagamentos em Contas a pagar e receber antes.');
  await c.query("UPDATE lancamentos SET status = 'cancelado', atualizado_em = now() WHERE id = $1", [n.lancamento_id]);
  await c.query("UPDATE parcelas SET status = 'cancelada', atualizado_em = now() WHERE lancamento_id = $1 AND status = 'aberta'", [n.lancamento_id]);
  await auditar(c, { empresaId: n.empresa_id, usuarioId, acao: 'excluir', entidade: 'lancamentos', entidadeId: n.lancamento_id, depois: { status: 'cancelado', motivo: 'nota reaberta ou cancelada' } });
}

// ---------- Notas lidas de PDF / foto / chave ----------
const TIPOS_ARQUIVO = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
const MAX_ARQUIVO = 10 * 1024 * 1024;

/** Acha o fornecedor/cliente pelo documento; se não existir e houver nome, cadastra. */
async function pessoaLida(c: pg.PoolClient, empresaId: string, p: { documento: string | null; nome: string | null } | null, papel: 'fornecedor' | 'cliente') {
  if (!p?.documento && !p?.nome) return { id: null, novo: false };
  const tabela = papel === 'fornecedor' ? 'fornecedores' : 'clientes';
  if (p.documento) {
    const r = (await c.query(`SELECT id FROM ${tabela} WHERE empresa_id = $1 AND cnpj_cpf = $2 AND excluido_em IS NULL`, [empresaId, p.documento])).rows[0];
    if (r) return { id: r.id as string, novo: false };
  }
  if (!p.nome || !p.documento) return { id: null, novo: false };
  const tipo = p.documento.length === 11 ? 'PF' : 'PJ';
  const r =
    papel === 'fornecedor'
      ? await c.query(
          `INSERT INTO fornecedores (empresa_id, categoria, tipo_pessoa, cnpj_cpf, razao_social, criado_automaticamente) VALUES ($1,'fornecedor',$2,$3,$4,true) RETURNING id`,
          [empresaId, tipo, p.documento, p.nome.slice(0, 200)],
        )
      : await c.query(`INSERT INTO clientes (empresa_id, tipo_pessoa, cnpj_cpf, razao_social) VALUES ($1,$2,$3,$4) RETURNING id`, [empresaId, tipo, p.documento, p.nome.slice(0, 200)]);
  return { id: r.rows[0].id as string, novo: true };
}

type Anexo = { nome: string; tipo: string; conteudo: Buffer };

/** Confere duplicidade antes de criar. Devolve o id do rascunho a substituir (lido só pela chave), se houver. */
async function conferirDuplicada(c: Cliente, empresaId: string, chave: string | null, origemNova: string): Promise<string | null> {
  if (!chave) return null;
  const ja = (await c.query('SELECT id, numero, status, origem FROM notas_fiscais WHERE empresa_id = $1 AND chave_acesso = $2 AND excluido_em IS NULL', [empresaId, chave])).rows[0];
  if (!ja) return null;
  if (origemNova === 'pdf' && ja.status === 'rascunho' && ja.origem === 'chave') return ja.id as string;
  throw new ErroHttp(409, `A nota ${ja.numero ?? ''} já foi lançada${ja.status === 'confirmada' ? ' e confirmada' : ''}.`.replace('  ', ' '), { notaId: ja.id });
}

export async function criarNotaLida(
  c: pg.PoolClient,
  a: {
    empresaId: string; usuarioId: string; cnpjEmpresa: string; lida: NotaLida; origem: 'pdf' | 'chave'; metodo: string; anexo: Anexo | null; substituir: string | null;
    mapa?: Awaited<ReturnType<typeof cadastrosParaIa>>['mapa'] | null;
  },
) {
  const { empresaId, usuarioId, lida, cnpjEmpresa } = a;
  const emitidaPelaEmpresa = !!cnpjEmpresa && lida.emitente?.documento === cnpjEmpresa;
  const direcao: 'entrada' | 'saida' = emitidaPelaEmpresa ? 'saida' : 'entrada';
  const tipo = direcao === 'saida' ? 'receita' : 'despesa';
  const avisos = [...lida.avisos];
  const faturado = direcao === 'entrada' ? lida.destinatario?.documento?.replace(/\D/g, '') || null : null;
  if (faturado && cnpjEmpresa && !(await empresasDoFaturamento(c, empresaId)).some((e) => e.documento === faturado))
    avisos.push(`O documento foi emitido para outro CNPJ/CPF (${faturado}), que não é de nenhuma empresa do grupo.`);
  if (a.substituir) await c.query('UPDATE notas_fiscais SET excluido_em = now(), atualizado_em = now() WHERE id = $1', [a.substituir]);
  const pessoa = await pessoaLida(c, empresaId, direcao === 'entrada' ? lida.emitente : lida.destinatario, direcao === 'entrada' ? 'fornecedor' : 'cliente');
  // Sem o nome no documento (só a chave), usa o do cadastro.
  if (direcao === 'entrada' && pessoa.id && lida.emitente && !lida.emitente.nome)
    lida.emitente.nome = (await c.query('SELECT razao_social FROM fornecedores WHERE id = $1', [pessoa.id])).rows[0]?.razao_social ?? null;
  if (lida.numero && pessoa.id && !lida.chaveAcesso) {
    const dup = (
      await c.query(
        `SELECT id FROM notas_fiscais WHERE empresa_id = $1 AND numero = $2 AND coalesce(serie, '') = coalesce($3, '') AND modelo = $4
            AND (fornecedor_id = $5 OR cliente_id = $5) AND excluido_em IS NULL AND status <> 'cancelada'`,
        [empresaId, lida.numero, lida.serie, lida.tipo, pessoa.id],
      )
    ).rows[0];
    if (dup) throw new ErroHttp(409, `A nota ${lida.numero} deste ${tipo === 'despesa' ? 'fornecedor' : 'cliente'} já foi lançada.`, { notaId: dup.id });
  }
  const conferir = [...lida.conferir];
  let data = lida.dataEmissao;
  if (!data) {
    data = hojeBrasil();
    conferir.push('dataEmissao');
  }
  if (!pessoa.id && !conferir.includes('fornecedor')) conferir.push('fornecedor');
  if (pessoa.id && !pessoa.novo && conferir.includes('fornecedor')) conferir.splice(conferir.indexOf('fornecedor'), 1);
  const t = lida.totais;
  const leitura = { metodo: a.metodo, chaveVia: lida.chaveVia, conferir: [...new Set(conferir)], totalLido: t.total, arquivo: a.anexo?.nome ?? null };
  const n = (
    await c.query(
      `INSERT INTO notas_fiscais (empresa_id, direcao, modelo, chave_acesso, numero, serie, data_emissao, competencia, fornecedor_id, cliente_id,
                                  emitente_nome, emitente_documento, natureza_operacao, frete_centavos, seguro_centavos, desconto_centavos, outras_centavos,
                                  ipi_centavos, icms_st_centavos, informacoes, avisos, origem, status, leitura, criado_por_id, faturado_documento)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'rascunho',$22,$23,$24) RETURNING *`,
      [
        empresaId, direcao, lida.tipo, lida.chaveAcesso, lida.numero?.slice(0, 20) ?? null, lida.serie?.slice(0, 5) ?? null, data,
        direcao === 'entrada' ? pessoa.id : null, direcao === 'saida' ? pessoa.id : null,
        lida.emitente?.nome?.slice(0, 200) ?? null, lida.emitente?.documento ?? null, lida.naturezaOperacao?.slice(0, 200) ?? null,
        t.frete, t.seguro, t.desconto, t.outras, t.ipi, t.icmsSt, lida.informacoes?.slice(0, 2000) ?? null, JSON.stringify(avisos), a.origem, JSON.stringify(leitura), usuarioId, faturado,
      ],
    )
  ).rows[0];
  const sugerir = await criarSugeridor(c, empresaId, tipo, direcao === 'entrada' ? pessoa.id : null);
  for (const [k, i] of lida.itens.entries()) {
    const sug = sugerir(i.descricao, i.ncm);
    const v = await vinculoDoItem(c, empresaId, direcao === 'entrada', pessoa.id, i, a.mapa ?? null);
    await c.query(
      `INSERT INTO notas_itens (empresa_id, nota_id, numero_item, codigo_produto, descricao, ncm, cfop, unidade, quantidade, valor_produto_centavos,
                                plano_conta_id, centro_custo_id, veiculo_id, regra_id, sugestao, insumo_id, fator_estoque, vinculo_sugestao)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [empresaId, n.id, k + 1, i.codigo?.slice(0, 60) ?? null, i.descricao.slice(0, 2000), i.ncm, i.cfop, i.unidade?.slice(0, 10) ?? null, i.quantidade, i.valor,
        sug.planoContaId, sug.centroCustoId, sug.veiculoId, sug.regraId, sug.sugestao, v.insumoId, v.fator, v.origem],
    );
  }
  if (lida.itens.length) await recalcularManual(c, n.id);
  const total = Number((await c.query('SELECT total_centavos FROM notas_fiscais WHERE id = $1', [n.id])).rows[0].total_centavos);
  if (lida.duplicatas.length && lida.duplicatas.reduce((s, d) => s + d.valor, 0) === total) {
    for (const d of lida.duplicatas)
      await c.query('INSERT INTO notas_duplicatas (empresa_id, nota_id, numero, vencimento, valor_centavos) VALUES ($1,$2,$3,$4,$5)', [empresaId, n.id, d.numero?.slice(0, 30) ?? null, d.vencimento, d.valor]);
  }
  if (a.anexo) {
    await c.query('INSERT INTO notas_anexos (empresa_id, nota_id, nome, tipo, tamanho, conteudo, criado_por_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
      empresaId, n.id, a.anexo.nome.slice(0, 200), a.anexo.tipo, a.anexo.conteudo.length, a.anexo.conteudo, usuarioId,
    ]);
  }
  if (a.substituir) {
    await c.query('UPDATE notas_anexos SET nota_id = $2 WHERE nota_id = $1', [a.substituir, n.id]);
    await auditar(c, { empresaId, usuarioId, acao: 'excluir', entidade: 'notas_fiscais', entidadeId: a.substituir, depois: { motivo: 'substituída pela leitura do PDF', notaId: n.id } });
  }
  await auditar(c, { empresaId, usuarioId, acao: 'criar', entidade: 'notas_fiscais', entidadeId: n.id, depois: { origem: a.origem, metodo: a.metodo, chave: lida.chaveAcesso, numero: lida.numero, itens: lida.itens.length, total } });
  return { id: n.id as string, fornecedorNovo: pessoa.novo };
}

// ---------- Rotas ----------
export function rotasNotas(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('preHandler', exigir(banco, 'dono', 'gestor'));

    // Medições de serviço aprovadas que ainda não viraram pagamento com nota: a fila do financeiro, como os pedidos de insumos.
    // Só o que o financeiro precisa para seguir (sem retenções nem totais do contrato).
    app.get('/medicoes-aprovadas', async (req) => {
      const r = await banco.query(
        `SELECT m.id, m.numero, m.sequencia, m.periodo_inicio, m.periodo_fim, m.valor_centavos, k.numero AS contrato_numero, k.objeto,
                coalesce(f.nome_fantasia, f.razao_social) AS fornecedor,
                a.id AS autorizacao_id, a.numero AS autorizacao_numero, a.status AS autorizacao_status, a.liquido_centavos, a.vencimento
           FROM medicoes m JOIN contratos k ON k.id = m.contrato_id JOIN fornecedores f ON f.id = k.fornecedor_id
           LEFT JOIN LATERAL (SELECT * FROM autorizacoes_pagamento x WHERE x.medicao_id = m.id AND x.status IN ('aguardando_aprovacao', 'aprovada') ORDER BY x.numero DESC LIMIT 1) a ON true
          WHERE m.empresa_id = $1 AND m.status = 'aprovada' AND m.nota_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM notas_fiscais n WHERE n.autorizacao_id = a.id AND n.status = 'confirmada' AND n.excluido_em IS NULL)
            -- Autorização aprovada que já virou conta a pagar (recebida pelo financeiro, ou gerada antes desta regra): resolvida.
            AND NOT (a.status = 'aprovada' AND EXISTS (SELECT 1 FROM lancamentos l WHERE l.id = a.lancamento_id AND l.status <> 'cancelado' AND l.excluido_em IS NULL))
          ORDER BY m.numero DESC LIMIT 500`,
        [empresaDo(req)],
      );
      return {
        medicoes: r.rows.map((m) => ({
          id: m.id as string, numero: m.numero as number, sequencia: (m.sequencia ?? null) as number | null, periodoInicio: m.periodo_inicio as string, periodoFim: m.periodo_fim as string,
          valor: Number(m.valor_centavos) / 100, contratoNumero: m.contrato_numero as number, objeto: m.objeto as string, fornecedor: m.fornecedor as string,
          // pedir_autorizacao: falta o pedido ao gestor · aguardando_gestor: o gestor ainda decide · aguardando_nota: autorizada, falta lançar a nota.
          etapa: !m.autorizacao_id ? 'pedir_autorizacao' : m.autorizacao_status === 'aguardando_aprovacao' ? 'aguardando_gestor' : 'aguardando_nota',
          autorizacao: m.autorizacao_id ? { id: m.autorizacao_id as string, numero: m.autorizacao_numero as number, liquido: Number(m.liquido_centavos) / 100, vencimento: m.vencimento as string } : null,
        })),
      };
    });

    // Sem nota fiscal (autônomo, recibo): o financeiro recebe a medição autorizada com o motivo registrado e a conta a pagar nasce.
    const corpoReceberSemNota = z.object({ motivo: z.string({ required_error: 'Escreva o motivo.' }).trim().min(3, 'Escreva o motivo de receber sem nota.').max(300) });
    app.post<{ Params: { id: string } }>('/medicoes-aprovadas/:id/receber-sem-nota', { schema: { body: corpoReceberSemNota } }, async (req) => {
      const d = corpoReceberSemNota.parse(req.body);
      const empresaId = empresaDo(req);
      const u = req.usuario!;
      let numero = 0;
      await emTransacao(banco, async (c) => {
        const a = (
          await c.query(
            `SELECT a.* FROM autorizacoes_pagamento a JOIN medicoes m ON m.id = a.medicao_id
              WHERE m.id = $1 AND a.empresa_id = $2 AND a.status = 'aprovada' AND a.tipo = 'medicao' FOR UPDATE OF a`,
            [UUID.test(req.params.id) ? req.params.id : '00000000-0000-0000-0000-000000000000', empresaId],
          )
        ).rows[0];
        if (!a) throw new ErroHttp(409, 'Esta medição não tem autorização de pagamento aprovada para receber.');
        const jaTemConta = a.lancamento_id && (await c.query("SELECT 1 FROM lancamentos WHERE id = $1 AND status <> 'cancelado' AND excluido_em IS NULL", [a.lancamento_id])).rowCount;
        if (jaTemConta) throw new ErroHttp(409, 'Esta autorização já virou conta a pagar.');
        if ((await c.query("SELECT 1 FROM notas_fiscais WHERE autorizacao_id = $1 AND status = 'confirmada' AND excluido_em IS NULL", [a.id])).rowCount)
          throw new ErroHttp(409, 'Esta autorização já tem nota fiscal confirmada.');
        await c.query("UPDATE autorizacoes_pagamento SET observacao = left(concat_ws(' · ', nullif(observacao, ''), $2::text), 500), atualizado_em = now() WHERE id = $1", [a.id, `Recebida sem nota: ${d.motivo}`]);
        await cancelarContasAPagar(c, a, u.id);
        await gerarContasAPagar(c, empresaId, a.id, u.id);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'autorizacoes_pagamento', entidadeId: a.id, depois: { acao: 'recebida sem nota', motivo: d.motivo } });
        numero = a.numero as number;
      });
      return { autorizacao: { numero } };
    });

    // O financeiro pede a autorização de pagamento da medição aprovada. A alçada é a da empresa: abaixo do limite de dispensa
    // a autorização já nasce aprovada; acima dele vai para a fila de aprovações do gestor (a mesma de Suprimentos).
    const corpoPedirAutorizacao = z.object({ vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.').optional().nullable() });
    app.post<{ Params: { id: string } }>('/medicoes-aprovadas/:id/pedir-autorizacao', { schema: { body: corpoPedirAutorizacao } }, async (req, reply) => {
      const d = corpoPedirAutorizacao.parse(req.body ?? {});
      const dados = corpoPostAutorizacoes.parse({ tipo: 'medicao', medicaoId: req.params.id, vencimento: d.vencimento ?? undefined });
      const autorizacao = await criarAutorizacaoPagamento(banco, empresaDo(req), req.usuario!, dados);
      reply.code(201);
      return { autorizacao: { id: autorizacao.id, numero: autorizacao.numero, status: autorizacao.status } };
    });

    app.get<{ Querystring: Record<string, string | undefined> }>('/notas', async (req) => {
      // Filtro inválido responde 400 (P17); `ate` é inclusivo (P33).
      const q = lerQuery({ de: diaQuery('de'), ate: diaQuery('ate'), status: opcaoQuery('status', ['rascunho', 'confirmada', 'cancelada'] as const) }, req.query);
      const empresaId = empresaDo(req);
      const hoje = hojeBrasil();
      const de = q.de ?? `${hoje.slice(0, 7)}-01`;
      const ate = q.ate ?? somarDias(somarDias(`${hoje.slice(0, 7)}-01`, 40).slice(0, 7) + '-01', -1);
      conferirPeriodo(de, ate);
      const status = q.status ?? null;
      const r = await banco.query(
        `SELECT n.id, n.direcao, n.modelo, n.numero, n.serie, n.data_emissao, n.competencia, n.total_centavos, n.status, n.origem, n.lancamento_id,
                coalesce(f.nome_fantasia, f.razao_social, cl.nome_fantasia, cl.razao_social, n.emitente_nome) AS pessoa,
                (SELECT count(*)::int FROM notas_itens i WHERE i.nota_id = n.id) AS itens,
                (SELECT count(*)::int FROM notas_itens i WHERE i.nota_id = n.id AND i.plano_conta_id IS NULL) AS sem_categoria,
                (SELECT string_agg(DISTINCT pc.nome, ', ') FROM notas_itens i JOIN plano_contas pc ON pc.id = i.plano_conta_id WHERE i.nota_id = n.id) AS categorias
           FROM notas_fiscais n LEFT JOIN fornecedores f ON f.id = n.fornecedor_id LEFT JOIN clientes cl ON cl.id = n.cliente_id
          WHERE n.empresa_id = $1 AND n.excluido_em IS NULL
            AND ((($3::text IS NULL OR $3 = 'rascunho') AND n.status IN ('rascunho', 'aguardando_conferencia')) OR (n.data_emissao >= $2::date AND n.data_emissao <= $4::date))
            AND ($3::text IS NULL OR n.status = $3 OR ($3 = 'rascunho' AND n.status = 'aguardando_conferencia'))
          ORDER BY (n.status IN ('rascunho', 'aguardando_conferencia')) DESC, n.data_emissao DESC, n.criado_em DESC
          LIMIT 1001`,
        [empresaId, de, status, ate],
      );
      const temMais = cortarLista(r.rows, 1000);
      // Rascunhos aparecem sempre (qualquer data); as demais, pelo mês de emissão.
      const notas = r.rows.map((n) => ({
          id: n.id,
          direcao: n.direcao,
          modelo: n.modelo,
          numero: n.numero,
          serie: n.serie,
          dataEmissao: n.data_emissao,
          competencia: n.competencia,
          total: reais(n.total_centavos),
          status: n.status,
          origem: n.origem,
          lancamentoId: n.lancamento_id,
          pessoa: n.pessoa,
          itens: n.itens,
          semCategoria: n.sem_categoria,
          categorias: n.categorias,
        }));
      const rascunhos = (await banco.query("SELECT count(*)::int AS n FROM notas_fiscais WHERE empresa_id = $1 AND excluido_em IS NULL AND status IN ('rascunho','aguardando_conferencia')", [empresaId])).rows[0].n;
      return { de, ate, notas, rascunhos, temMais };
    });

    app.get<{ Params: { id: string } }>('/notas/:id', async (req) => ({ nota: await detalharNota(banco, empresaDo(req), req.params.id) }));

    // Liga a nota a um pedido de compra, pela tela da nota (D2: o Financeiro faz esse fluxo; antes só havia a rota
    // de Suprimentos, que devolvia 403 para o perfil Financeiro).
    const corpoPutNotasPedido = esquemaLigarNotaPedido.omit({ notaId: true }).extend({ pedidoId: z.string().uuid('Escolha o pedido.') });
    app.put<{ Params: { id: string } }>('/notas/:id/pedido', { schema: { body: corpoPutNotasPedido } }, async (req) => {
      const d = corpoPutNotasPedido.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, (c) => ligarNotaAoPedido(c, empresaId, req.usuario!.id, d.pedidoId, { notaId: req.params.id, itens: d.itens }));
      return { ok: true };
    });

    // Pedidos de compra do mesmo fornecedor que podem receber esta nota, com o cruzamento sugerido dos itens.
    app.get<{ Params: { id: string } }>('/notas/:id/pedidos-candidatos', async (req) => {
      const empresaId = empresaDo(req);
      const n = await carregarNota(banco, empresaId, req.params.id);
      if (n.direcao !== 'entrada' || !n.fornecedor_id) return { pedidos: [] };
      const itensNota = (await banco.query('SELECT id, descricao, unidade, quantidade, pedido_item_id, quantidade_pedido FROM notas_itens WHERE nota_id = $1 ORDER BY numero_item, criado_em', [n.id])).rows.map((i) => ({
        id: i.id as string,
        descricao: (i.descricao as string) ?? '',
        unidade: (i.unidade as string) ?? '',
        quantidade: Number(i.quantidade),
        pedidoItemId: (i.pedido_item_id as string | null) ?? null,
        quantidadePedido: i.quantidade_pedido === null ? null : Number(i.quantidade_pedido),
      }));
      // Nota já ligada (ex.: reaberta): só o pedido dela, para conciliar de novo. Sem ligação: os que ainda têm o que
      // receber, inclusive os marcados como recebidos sem nota que cubra os itens.
      const pedidos = (
        await banco.query(
          `SELECT id, numero, data, status, condicao_pagamento, frete_centavos, frete_tipo, total_centavos FROM pedidos_compra
            WHERE empresa_id = $1 AND fornecedor_id = $2
              AND CASE WHEN $3::uuid IS NULL THEN status IN ('aprovado', 'enviado', 'parcial', 'recebido') ELSE id = $3 AND status <> 'cancelado' END
            ORDER BY data DESC, numero DESC LIMIT 20`,
          [empresaId, n.fornecedor_id, n.pedido_id ?? null],
        )
      ).rows;
      if (!pedidos.length) return { pedidos: [] };
      const ids = pedidos.map((p) => p.id as string);
      const itens = (
        await banco.query('SELECT id, pedido_id, descricao, unidade, quantidade, preco_unitario_centavos FROM pedidos_itens WHERE pedido_id = ANY($1::uuid[]) ORDER BY descricao, id', [ids])
      ).rows;
      const recebido = new Map<string, number>();
      const rec = (
        await banco.query(
          `SELECT ni.pedido_item_id, sum(ni.quantidade_pedido) AS qtd FROM notas_itens ni JOIN notas_fiscais nf ON nf.id = ni.nota_id
            WHERE ni.pedido_item_id IN (SELECT id FROM pedidos_itens WHERE pedido_id = ANY($1::uuid[])) AND nf.excluido_em IS NULL AND nf.status <> 'cancelada' AND nf.id <> $2
            GROUP BY ni.pedido_item_id`,
          [ids, n.id],
        )
      ).rows;
      for (const x of rec) recebido.set(x.pedido_item_id as string, Number(x.qtd ?? 0));
      const comSaldo = pedidos.filter((p) => p.id === n.pedido_id || p.status !== 'recebido' || itens.some((i) => i.pedido_id === p.id && Number(i.quantidade) - (recebido.get(i.id as string) ?? 0) > 0.0005));
      return {
        pedidos: comSaldo.map((p) => {
          const itensDoPedido = itens
            .filter((i) => i.pedido_id === p.id)
            .map((i) => ({
              id: i.id as string,
              descricao: i.descricao as string,
              unidade: i.unidade as string,
              quantidade: Number(i.quantidade),
              recebido: recebido.get(i.id as string) ?? 0,
              preco: Number(i.preco_unitario_centavos) / 100,
            }));
          // O que já está ligado vale como está; a sugestão automática completa o restante.
          const ligados = itensNota.filter((x) => x.pedidoItemId && itensDoPedido.some((i) => i.id === x.pedidoItemId));
          const sugestoes = [
            ...ligados.map((x) => ({ notaItemId: x.id, pedidoItemId: x.pedidoItemId!, quantidade: x.quantidadePedido ?? x.quantidade })),
            ...sugerirVinculos(itensNota.filter((x) => !ligados.includes(x)), itensDoPedido.filter((i) => !ligados.some((x) => x.pedidoItemId === i.id))),
          ];
          return {
            id: p.id as string,
            numero: p.numero as number,
            data: p.data,
            status: p.status as string,
            condicaoPagamento: (p.condicao_pagamento as string | null) ?? null,
            freteTipo: (p.frete_tipo as string | null) ?? null,
            frete: reais(p.frete_centavos) ?? 0,
            total: reais(p.total_centavos) ?? 0,
            itens: itensDoPedido,
            sugestoes,
          };
        }),
        itensNota: itensNota.length,
      };
    });

    app.get<{ Params: { id: string } }>('/notas/:id/xml', async (req, reply) => {
      const n = await carregarNota(banco, empresaDo(req), req.params.id);
      if (!n.xml) throw new ErroHttp(404, 'Esta nota não tem XML.');
      reply.header('Content-Type', 'application/xml; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="${n.chave_acesso ?? `nota-${n.numero ?? n.id}`}.xml"`);
      return n.xml;
    });

    // ----- Importação do XML -----
    const corpoPostNotasXml = z.object({ xml: z.string({ required_error: 'Envie o conteúdo do XML.' }).min(1).max(4_000_000, 'Arquivo grande demais.') });
    app.post('/notas/xml', { bodyLimit: 5 * 1024 * 1024, schema: { body: corpoPostNotasXml } }, async (req, reply) => {
      const { xml } = corpoPostNotasXml.parse(req.body);
      const empresaId = empresaDo(req);
      let nfe: NotaNfe;
      try {
        nfe = lerNfe(xml);
      } catch (e) {
        if (e instanceof ErroNfe) throw new ErroHttp(400, e.message);
        throw new ErroHttp(400, 'Não consegui ler este XML. Confira se é o arquivo da NF-e.');
      }
      const empresa = (await banco.query('SELECT cnpj FROM empresas WHERE id = $1', [empresaId])).rows[0];
      const cnpjEmpresa = String(empresa?.cnpj ?? '').replace(/\D/g, '');
      let substituir: string | null = null;
      if (nfe.chaveAcesso) {
        const ja = (
          await banco.query("SELECT id, numero, status, origem FROM notas_fiscais WHERE empresa_id = $1 AND chave_acesso = $2 AND excluido_em IS NULL", [empresaId, nfe.chaveAcesso])
        ).rows[0];
        // Rascunho lido do PDF ou da chave: o XML completa (substitui) o rascunho.
        if (ja && ja.status === 'rascunho' && (ja.origem === 'pdf' || ja.origem === 'chave')) substituir = ja.id as string;
        else if (ja) return reply.code(409).send({ erro: `A nota ${ja.numero ?? ''} já foi importada${ja.status === 'confirmada' ? ' e lançada' : ''}.`.replace('  ', ' '), notaId: ja.id });
      }
      const emitidaPelaEmpresa = !!cnpjEmpresa && nfe.emitente.documento === cnpjEmpresa;
      // Nota emitida pela concreteira é venda (receita), a não ser que seja uma nota de entrada que ela mesma emitiu.
      const direcao: 'entrada' | 'saida' = emitidaPelaEmpresa && nfe.tipoOperacao === 'saida' ? 'saida' : 'entrada';
      const avisos: string[] = [];
      if (nfe.autorizada === false) avisos.push('O XML não traz autorização da SEFAZ (nota pode estar cancelada ou denegada).');
      if (nfe.autorizada === null) avisos.push('O XML não traz o protocolo de autorização. Confira a nota no portal da SEFAZ.');
      const faturado = direcao === 'entrada' && !emitidaPelaEmpresa ? nfe.destinatario?.documento?.replace(/\D/g, '') || null : null;
      if (faturado && cnpjEmpresa && !(await empresasDoFaturamento(banco, empresaId)).some((e) => e.documento === faturado))
        avisos.push(`A nota foi emitida para outro CNPJ/CPF (${faturado}), que não é de nenhuma empresa do grupo.`);
      if (emitidaPelaEmpresa && direcao === 'entrada') avisos.push('Nota de entrada emitida pela própria empresa (devolução ou retorno). Confira as categorias.');

      const usuarioId = req.usuario!.id;
      const id = await emTransacao(banco, async (c) => {
        if (substituir) await c.query('UPDATE notas_fiscais SET excluido_em = now(), atualizado_em = now() WHERE id = $1', [substituir]);
        const pessoa = await pessoaDaNota(c, empresaId, nfe, direcao === 'entrada' ? 'fornecedor' : 'cliente');
        const sugerir = await criarSugeridor(c, empresaId, direcao === 'saida' ? 'receita' : 'despesa', direcao === 'entrada' ? pessoa.id : null);
        const forma = formaDoTPag(nfe.formasPagamento[0]);
        const n = (
          await c.query(
            `INSERT INTO notas_fiscais (empresa_id, direcao, modelo, chave_acesso, numero, serie, data_emissao, competencia, fornecedor_id, cliente_id,
                                        emitente_nome, emitente_documento, natureza_operacao, valor_produtos_centavos, frete_centavos, seguro_centavos,
                                        desconto_centavos, outras_centavos, ipi_centavos, icms_st_centavos, total_centavos, forma_pagamento, informacoes,
                                        avisos, xml, origem, status, criado_por_id, faturado_documento)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,'xml','rascunho',$25,$26) RETURNING *`,
            [
              empresaId, direcao, nfe.modelo, nfe.chaveAcesso, nfe.numero, nfe.serie, nfe.dataEmissao,
              direcao === 'entrada' ? pessoa.id : null, direcao === 'saida' ? pessoa.id : null,
              nfe.emitente.nome, nfe.emitente.documento, nfe.naturezaOperacao,
              nfe.totais.produtos, nfe.totais.frete, nfe.totais.seguro, nfe.totais.desconto, nfe.totais.outras, nfe.totais.ipi, nfe.totais.icmsSt, nfe.totais.total,
              forma, nfe.informacoes?.slice(0, 2000) ?? null, JSON.stringify(avisos), xml, usuarioId, faturado,
            ],
          )
        ).rows[0];
        for (const i of nfe.itens) {
          const s = sugerir(i.descricao, i.ncm);
          const v = await vinculoDoItem(c, empresaId, direcao === 'entrada', pessoa.id, i, null);
          await c.query(
            `INSERT INTO notas_itens (empresa_id, nota_id, numero_item, codigo_produto, descricao, ncm, cfop, unidade, quantidade, valor_produto_centavos,
                                      valor_custo_centavos, plano_conta_id, centro_custo_id, veiculo_id, regra_id, sugestao, insumo_id, fator_estoque, vinculo_sugestao)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
            [empresaId, n.id, i.numeroItem, i.codigoProduto, i.descricao.slice(0, 2000), i.ncm, i.cfop, i.unidade, i.quantidade, i.valorProduto, i.valorCusto,
              s.planoContaId, s.centroCustoId, s.veiculoId, s.regraId, s.sugestao, v.insumoId, v.fator, v.origem],
          );
        }
        for (const d of nfe.duplicatas) {
          await c.query('INSERT INTO notas_duplicatas (empresa_id, nota_id, numero, vencimento, valor_centavos) VALUES ($1,$2,$3,$4,$5)', [empresaId, n.id, d.numero, d.vencimento, d.valor]);
        }
        if (substituir) {
          await c.query('UPDATE notas_anexos SET nota_id = $2 WHERE nota_id = $1', [substituir, n.id]);
          await auditar(c, { empresaId, usuarioId, acao: 'excluir', entidade: 'notas_fiscais', entidadeId: substituir, depois: { motivo: 'substituída pelo XML', notaId: n.id } });
        }
        await auditar(c, { empresaId, usuarioId, acao: 'criar', entidade: 'notas_fiscais', entidadeId: n.id, depois: { ...n, xml: undefined, itens: nfe.itens.length } });
        return n.id as string;
      });
      reply.code(201);
      return { nota: await detalharNota(banco, empresaId, id) };
    });

    // ----- Arquivo anexo (PDF ou foto da nota) -----
    app.get<{ Params: { id: string } }>('/notas/:id/arquivo', async (req, reply) => {
      const n = await carregarNota(banco, empresaDo(req), req.params.id);
      const a = (await banco.query('SELECT nome, tipo, conteudo FROM notas_anexos WHERE nota_id = $1 ORDER BY criado_em DESC LIMIT 1', [n.id])).rows[0];
      if (!a) throw new ErroHttp(404, 'Esta nota não tem arquivo anexo.');
      reply.header('Content-Type', a.tipo);
      reply.header('Content-Disposition', `inline; filename="${String(a.nome).replace(/[^\w.\- ]/g, '_')}"`);
      reply.header('Cache-Control', 'private, max-age=300');
      reply.header('X-Content-Type-Options', 'nosniff');
      return reply.send(a.conteudo);
    });

    // ----- Importação do PDF (ou foto): leitor próprio, código de barras e IA -----
    app.get('/notas/leitura', async () => ({ ia: iaDisponivel() }));

    const corpoPostNotasPdf = z
    .object({
      arquivo: z.string({ required_error: 'Envie o arquivo.' }).min(20, 'Arquivo vazio.'),
      nome: z.string().trim().max(200).optional().default('nota.pdf'),
      tipo: z.enum(TIPOS_ARQUIVO, { errorMap: () => ({ message: 'Envie um PDF ou uma foto (JPG ou PNG) da nota.' }) }).optional().default('application/pdf'),
      chave: z.string().max(80).optional().nullable(),
      usarIa: z.boolean().optional().default(true),
    });
    app.post('/notas/pdf', { config: LIMITE_IA, bodyLimit: 16 * 1024 * 1024, schema: { body: corpoPostNotasPdf } }, async (req, reply) => {
      const d = corpoPostNotasPdf
        .parse(req.body);
      const bytes = Buffer.from(d.arquivo, 'base64');
      if (bytes.length > MAX_ARQUIVO) throw new ErroHttp(400, 'Arquivo grande demais (máximo 10 MB).');
      const empresaId = empresaDo(req);
      const empresa = (await banco.query('SELECT cnpj, razao_social FROM empresas WHERE id = $1', [empresaId])).rows[0];
      const cnpjEmpresa = String(empresa?.cnpj ?? '').replace(/\D/g, '');
      const chaveExterna = (d.chave ?? '').replace(/\D/g, '');
      const externaOk = chaveAceita(chaveExterna) ? chaveExterna : null;
      const avisos: string[] = [];
      let lida = notaVazia();
      let metodo = 'leitor';
      if (d.tipo === 'application/pdf') {
        try {
          lida = interpretarNotaPdf(lerPdf(bytes), { chaveExterna: externaOk, cnpjEmpresa });
        } catch (e) {
          if (!(e instanceof ErroPdf)) throw e;
          if (/não é um PDF|não parece/.test(e.message)) throw new ErroHttp(400, 'Este arquivo não é um PDF válido.');
          avisos.push(`${e.message} O leitor do Agrega não conseguiu abrir o arquivo.`);
        }
      }
      if (externaOk && !lida.chaveAcesso) {
        lida.chaveAcesso = externaOk;
        lida.chaveVia = 'codigo_barras';
      }
      // Com a IA ligada, ela lê sempre (transcreve os itens e indica o cadastro de cada um); o leitor fica de reserva.
      let mapa: Awaited<ReturnType<typeof cadastrosParaIa>>['mapa'] | null = null;
      if (d.usarIa && iaDisponivel()) {
        try {
          const cad = await cadastrosParaIa(banco, empresaId, true);
          mapa = cad.mapa;
          const ia = completarLeitura(await lerNotaComIa(bytes, d.tipo, { cnpjEmpresa: cnpjEmpresa || null, razaoEmpresa: empresa?.razao_social ?? null, cadastros: cad.ia }));
          if (ia.textoUtil) {
            if (!ia.emitente?.documento && lida.emitente?.documento) ia.emitente = { documento: lida.emitente.documento, nome: ia.emitente?.nome ?? lida.emitente.nome };
            if (lida.chaveAcesso) {
              if (ia.chaveAcesso && ia.chaveAcesso !== lida.chaveAcesso) ia.avisos.push('A chave lida pela IA é diferente da chave do código de barras. Vale a do código de barras.');
              ia.chaveAcesso = lida.chaveAcesso;
              ia.chaveVia = lida.chaveVia;
            }
            lida = ia;
            metodo = 'ia';
          }
        } catch (e) {
          if (!(e instanceof ErroIa)) throw e;
          avisos.push(e.message);
        }
      }
      if (!lida.textoUtil && !lida.chaveAcesso) {
        const motivo = avisos.length ? ` ${avisos.join(' ')}` : '';
        throw new ErroHttp(
          422,
          iaDisponivel()
            ? `Não consegui ler este arquivo.${motivo} Leia o código de barras da nota ou lance à mão.`
            : `Não consegui ler este arquivo: parece uma imagem (PDF escaneado ou foto).${motivo} Leia o código de barras da nota ou lance à mão. Com a leitura por IA configurada, esses arquivos também são lidos.`,
        );
      }
      if (metodo === 'leitor' && !lida.textoUtil) {
        metodo = 'codigo_barras';
        avisos.push(
          iaDisponivel()
            ? 'Só a chave do código de barras foi lida. Inclua os itens e o total a partir do documento.'
            : 'O arquivo é uma imagem (escaneado ou foto): sem a leitura por IA, só a chave do código de barras foi lida. Inclua os itens e o total a partir do documento.',
        );
      }
      completarPelaChave(lida);
      if (metodo !== 'ia') completarLeitura(lida);
      if (metodo === 'leitor' && !leituraSuficiente(lida)) {
        const faltou = [!lida.totais.total ? 'o valor' : null, !lida.itens.length ? 'os itens' : null, !lida.dataEmissao ? 'a data' : null, !lida.emitente?.documento ? 'o emitente' : null].filter(Boolean);
        avisos.push(`O leitor não encontrou ${faltou.join(', ').replace(/, ([^,]*)$/, ' e $1')} neste modelo de documento: preencha a partir do PDF anexado.`);
        if (!lida.totais.total) lida.conferir.push('total');
        if (!lida.itens.length) lida.conferir.push('itens');
      }
      lida.avisos.push(...avisos);
      const substituir = await conferirDuplicada(banco, empresaId, lida.chaveAcesso, 'pdf');
      const usuarioId = req.usuario!.id;
      const r = await emTransacao(banco, (c) =>
        criarNotaLida(c, { empresaId, usuarioId, cnpjEmpresa, lida, origem: 'pdf', metodo, anexo: { nome: d.nome || 'nota.pdf', tipo: d.tipo, conteudo: bytes }, substituir, mapa }),
      );
      reply.code(201);
      return { nota: await detalharNota(banco, empresaId, r.id), metodo };
    });

    // ----- Ler de novo, pela IA, o arquivo anexado a um rascunho -----
    app.post<{ Params: { id: string } }>('/notas/:id/reler', { config: LIMITE_IA }, async (req, reply) => {
      const empresaId = empresaDo(req);
      const n = await carregarNota(banco, empresaId, req.params.id);
      if (n.status !== 'rascunho' && n.status !== 'aguardando_conferencia') throw new ErroHttp(409, 'Só dá para ler de novo uma nota que ainda está para conferir.');
      if (n.origem !== 'pdf' && n.origem !== 'chave') throw new ErroHttp(400, 'Esta nota não veio de um PDF.');
      const a = (await banco.query('SELECT nome, tipo, conteudo FROM notas_anexos WHERE nota_id = $1 ORDER BY criado_em DESC LIMIT 1', [n.id])).rows[0];
      if (!a) throw new ErroHttp(400, 'Esta nota não tem PDF ou foto anexado. Use "Enviar PDF ou foto".');
      if (!iaDisponivel()) throw new ErroHttp(400, 'A leitura por IA ainda não está ligada: falta cadastrar a variável ANTHROPIC_API_KEY no servidor.');
      const empresa = (await banco.query('SELECT cnpj, razao_social FROM empresas WHERE id = $1', [empresaId])).rows[0];
      const cnpjEmpresa = String(empresa?.cnpj ?? '').replace(/\D/g, '');
      const bytes: Buffer = Buffer.isBuffer(a.conteudo) ? a.conteudo : Buffer.from(String(a.conteudo).replace(/^\\x/, ''), 'hex');
      let lida: NotaLida;
      const cad = await cadastrosParaIa(banco, empresaId, n.direcao !== 'saida');
      try {
        lida = completarLeitura(await lerNotaComIa(bytes, a.tipo, { cnpjEmpresa: cnpjEmpresa || null, razaoEmpresa: empresa?.razao_social ?? null, cadastros: cad.ia }));
      } catch (e) {
        if (e instanceof ErroIa) throw new ErroHttp(502, e.message);
        throw e;
      }
      if (!lida.textoUtil) throw new ErroHttp(422, 'A IA não conseguiu ler este arquivo. Confira se é o documento da nota e se está legível.');
      if (n.chave_acesso) {
        if (lida.chaveAcesso && lida.chaveAcesso !== n.chave_acesso) lida.avisos.push('A chave lida pela IA é diferente da chave já registrada. Vale a já registrada.');
        lida.chaveAcesso = n.chave_acesso;
        lida.chaveVia = (n.leitura?.chaveVia as NotaLida['chaveVia']) ?? lida.chaveVia;
      }
      completarPelaChave(lida);
      const usuarioId = req.usuario!.id;
      const r = await emTransacao(banco, (c) => criarNotaLida(c, { empresaId, usuarioId, cnpjEmpresa, lida, origem: 'pdf', metodo: 'ia', anexo: null, substituir: n.id, mapa: cad.mapa }));
      reply.code(201);
      return { nota: await detalharNota(banco, empresaId, r.id) };
    });

    // ----- Nota pela chave lida no código de barras (câmera ou leitor USB) -----
    const corpoPostNotasChave = z.object({ chave: z.string({ required_error: 'Informe a chave de acesso.' }) });
    app.post('/notas/chave', { schema: { body: corpoPostNotasChave } }, async (req, reply) => {
      const { chave } = corpoPostNotasChave.parse(req.body);
      const limpa = chave.replace(/\D/g, '');
      if (limpa.length !== 44 && limpa.length !== 50) throw new ErroHttp(400, `A chave de acesso tem 44 números (NF-e) ou 50 (NFS-e nacional); veio com ${limpa.length}.`);
      if (!chaveAceita(limpa)) throw new ErroHttp(400, 'Chave de acesso inválida: confira os números (o último é o dígito verificador).');
      const empresaId = empresaDo(req);
      const empresa = (await banco.query('SELECT cnpj FROM empresas WHERE id = $1', [empresaId])).rows[0];
      const cnpjEmpresa = String(empresa?.cnpj ?? '').replace(/\D/g, '');
      await conferirDuplicada(banco, empresaId, limpa, 'chave');
      const lida = completarPelaChave({ ...notaVazia(), chaveAcesso: limpa, chaveVia: 'codigo_barras', textoUtil: false });
      lida.conferir.push('itens', 'total');
      if (lida.emitente?.documento && !cnpjValido(lida.emitente.documento) && lida.emitente.documento.length === 14) lida.emitente = null;
      // O cartão "Completar com o PDF da nota" orienta o próximo passo na tela.
      const usuarioId = req.usuario!.id;
      const r = await emTransacao(banco, (c) => criarNotaLida(c, { empresaId, usuarioId, cnpjEmpresa, lida, origem: 'chave', metodo: 'codigo_barras', anexo: null, substituir: null }));
      reply.code(201);
      return { nota: await detalharNota(banco, empresaId, r.id) };
    });

    // ----- Nota lançada à mão -----
    app.post('/notas', { schema: { body: esquemaNotaManual } }, async (req, reply) => {
      const d = esquemaNotaManual.parse(req.body);
      const empresaId = empresaDo(req);
      const usuarioId = req.usuario!.id;
      const tipo = d.direcao === 'saida' ? 'receita' : 'despesa';
      const id = await emTransacao(banco, async (c) => {
        await validarPessoa(c, empresaId, d.direcao, d.fornecedorId, d.clienteId);
        if (d.chaveAcesso && (await c.query('SELECT 1 FROM notas_fiscais WHERE empresa_id = $1 AND chave_acesso = $2 AND excluido_em IS NULL', [empresaId, d.chaveAcesso])).rowCount)
          throw new ErroHttp(409, 'Já existe uma nota com esta chave de acesso.');
        if (d.numero && (d.fornecedorId || d.clienteId)) {
          const dup = (
            await c.query(
              `SELECT 1 FROM notas_fiscais WHERE empresa_id = $1 AND numero = $2 AND coalesce(serie, '') = coalesce($3, '') AND modelo = $4
                  AND (fornecedor_id = $5 OR cliente_id = $6) AND excluido_em IS NULL AND status <> 'cancelada'`,
              [empresaId, d.numero, d.serie, d.modelo, d.fornecedorId, d.clienteId],
            )
          ).rowCount;
          if (dup) throw new ErroHttp(409, `A nota ${d.numero}${d.serie ? `/${d.serie}` : ''} deste ${tipo === 'despesa' ? 'fornecedor' : 'cliente'} já foi lançada.`);
        }
        const sugerir = await criarSugeridor(c, empresaId, tipo, d.fornecedorId);
        const n = (
          await c.query(
            `INSERT INTO notas_fiscais (empresa_id, direcao, modelo, chave_acesso, numero, serie, data_emissao, competencia, fornecedor_id, cliente_id,
                                        frete_centavos, desconto_centavos, outras_centavos, forma_pagamento, observacoes, origem, status, criado_por_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'manual','rascunho',$16) RETURNING *`,
            [empresaId, d.direcao, d.modelo, d.chaveAcesso, d.numero, d.serie, d.dataEmissao, d.competencia ?? d.dataEmissao, d.fornecedorId, d.clienteId,
              d.frete, d.desconto, d.outras, d.formaPagamento, d.observacoes, usuarioId],
          )
        ).rows[0];
        for (const [k, i] of d.itens.entries()) {
          await validarApropriacao(c, empresaId, tipo, i);
          const s = i.planoContaId ? null : sugerir(i.descricao, null);
          await c.query(
            `INSERT INTO notas_itens (empresa_id, nota_id, numero_item, descricao, unidade, quantidade, valor_produto_centavos, plano_conta_id, centro_custo_id, veiculo_id, regra_id, sugestao)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [empresaId, n.id, k + 1, i.descricao, i.unidade, i.quantidade, i.valor, i.planoContaId ?? s?.planoContaId ?? null,
              i.planoContaId ? i.centroCustoId : i.centroCustoId ?? s?.centroCustoId ?? null, i.veiculoId ?? (i.planoContaId ? null : s?.veiculoId ?? null), s?.regraId ?? null, s?.sugestao ?? null],
          );
        }
        for (const x of d.duplicatas) {
          await c.query('INSERT INTO notas_duplicatas (empresa_id, nota_id, numero, vencimento, valor_centavos) VALUES ($1,$2,$3,$4,$5)', [empresaId, n.id, x.numero, x.vencimento, x.valor]);
        }
        await recalcularManual(c, n.id);
        await auditar(c, { empresaId, usuarioId, acao: 'criar', entidade: 'notas_fiscais', entidadeId: n.id, depois: d });
        return n.id as string;
      });
      reply.code(201);
      return { nota: await detalharNota(banco, empresaId, id) };
    });

    app.patch<{ Params: { id: string } }>('/notas/:id', { schema: { body: esquemaAlterarNota } }, async (req) => {
      const d = esquemaAlterarNota.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const n = await exigirRascunho(c, empresaId, req.params.id);
        const manual = DIGITAVEL.has(n.origem);
        const soManual = (['modelo', 'numero', 'serie', 'dataEmissao', 'frete', 'desconto', 'outras'] as const).filter((k) => d[k] !== undefined);
        if (!manual && soManual.length) throw new ErroHttp(400, 'Os dados fiscais vêm do XML e não podem ser alterados.');
        const fornecedorId = d.fornecedorId !== undefined ? d.fornecedorId : n.fornecedor_id;
        const clienteId = d.clienteId !== undefined ? d.clienteId : n.cliente_id;
        await validarPessoa(c, empresaId, n.direcao, fornecedorId, clienteId);
        const campos: Record<string, unknown> = {
          // Corrigir a emissão leva junto a competência, se ela era a própria emissão.
          competencia: d.competencia ?? (d.dataEmissao && String(n.competencia) === String(n.data_emissao) ? d.dataEmissao : undefined),
          observacoes: d.observacoes,
          faturado_documento: d.faturadoDocumento,
          fornecedor_id: d.fornecedorId,
          cliente_id: d.clienteId,
          forma_pagamento: d.formaPagamento,
          modelo: d.modelo,
          numero: d.numero,
          serie: d.serie,
          data_emissao: d.dataEmissao,
          frete_centavos: d.frete,
          desconto_centavos: d.desconto,
          outras_centavos: d.outras,
        };
        // Trocar o fornecedor desfaz a ligação com o contrato, que era do anterior.
        if (d.fornecedorId !== undefined && d.fornecedorId !== n.fornecedor_id)
          Object.assign(campos, { contrato_id: null, contrato_pagamento: null, autorizacao_id: null, contrato_itens: null });
        const sets: string[] = [];
        const valores: unknown[] = [];
        for (const [col, v] of Object.entries(campos)) {
          if (v === undefined) continue;
          valores.push(v);
          sets.push(`${col} = $${valores.length + 1}`);
        }
        if (sets.length) await c.query(`UPDATE notas_fiscais SET ${sets.join(', ')}, atualizado_em = now() WHERE id = $1`, [n.id, ...valores]);
        if (d.duplicatas) {
          await c.query('DELETE FROM notas_duplicatas WHERE nota_id = $1', [n.id]);
          for (const x of d.duplicatas)
            await c.query('INSERT INTO notas_duplicatas (empresa_id, nota_id, numero, vencimento, valor_centavos) VALUES ($1,$2,$3,$4,$5)', [empresaId, n.id, x.numero, x.vencimento, x.valor]);
        }
        if (manual && (d.frete !== undefined || d.desconto !== undefined || d.outras !== undefined)) await recalcularManual(c, n.id);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'notas_fiscais', entidadeId: n.id, antes: { ...n, xml: undefined }, depois: d });
      });
      return { nota: await detalharNota(banco, empresaId, req.params.id) };
    });

    // ----- Itens -----
    app.post<{ Params: { id: string } }>('/notas/:id/itens', { schema: { body: esquemaItemManual } }, async (req, reply) => {
      const d = esquemaItemManual.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const n = await exigirRascunho(c, empresaId, req.params.id);
        if (!DIGITAVEL.has(n.origem)) throw new ErroHttp(400, 'Os itens vêm do XML e não podem ser incluídos à mão.');
        await validarApropriacao(c, empresaId, n.direcao === 'saida' ? 'receita' : 'despesa', d);
        const prox = (await c.query('SELECT coalesce(max(numero_item), 0) + 1 AS n FROM notas_itens WHERE nota_id = $1', [n.id])).rows[0].n;
        await c.query(
          `INSERT INTO notas_itens (empresa_id, nota_id, numero_item, descricao, unidade, quantidade, valor_produto_centavos, plano_conta_id, centro_custo_id, veiculo_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [empresaId, n.id, prox, d.descricao, d.unidade, d.quantidade, d.valor, d.planoContaId, d.centroCustoId, d.veiculoId],
        );
        await recalcularManual(c, n.id);
      });
      reply.code(201);
      return { nota: await detalharNota(banco, empresaId, req.params.id) };
    });

    // Divide uma linha de nota de compra em duas, para ligar cada parte a um item diferente do pedido.
    // A parte que sai (quantidade informada) vira uma linha nova, com valor proporcional.
    const corpoPostNotasItensDividir = z
    .object({ quantidade: z.preprocess(numeroBr, z.number({ invalid_type_error: 'Quantidade inválida.' }).positive('Quantidade inválida.')) })
    .strict();
    app.post<{ Params: { id: string } }>('/notas/itens/:id/dividir', { schema: { body: corpoPostNotasItensDividir } }, async (req) => {
      const d = corpoPostNotasItensDividir
        .parse(req.body);
      const empresaId = empresaDo(req);
      const notaId = await emTransacao(banco, async (c) => {
        const i = (await c.query('SELECT * FROM notas_itens WHERE id = $1 AND empresa_id = $2', [UUID.test(req.params.id) ? req.params.id : null, empresaId])).rows[0];
        if (!i) throw naoEncontrado('Item');
        const n = await exigirRascunho(c, empresaId, i.nota_id);
        if (n.direcao !== 'entrada') throw new ErroHttp(400, 'Só notas de compra podem ser divididas.');
        const qtdAtual = Number(i.quantidade);
        const sai = Number(d.quantidade.toFixed(4));
        if (!(sai > 0 && sai < qtdAtual)) throw new ErroHttp(400, `Informe uma quantidade entre 0 e ${qtdAtual.toLocaleString('pt-BR')} para a parte que sai desta linha.`);
        const fica = Number((qtdAtual - sai).toFixed(4));
        const valorTotal = Number(i.valor_produto_centavos);
        const valorSai = Math.round((valorTotal * sai) / qtdAtual);
        const valorFica = valorTotal - valorSai;
        const prox = (await c.query('SELECT coalesce(max(numero_item), 0) + 1 AS n FROM notas_itens WHERE nota_id = $1', [n.id])).rows[0].n;
        // A linha original fica com a parte restante; a vinculação ao pedido não pode passar do que ela agora recebe.
        await c.query(
          `UPDATE notas_itens SET quantidade = $2, valor_produto_centavos = $3,
             quantidade_pedido = CASE WHEN quantidade_pedido IS NULL THEN NULL ELSE LEAST(quantidade_pedido, $2) END
           WHERE id = $1`,
          [i.id, fica, valorFica],
        );
        // A linha nova herda a obra, o insumo e o estoque; a etapa e o item da obra são escolhidos de novo.
        await c.query(
          `INSERT INTO notas_itens (empresa_id, nota_id, numero_item, codigo_produto, descricao, ncm, cfop, unidade, quantidade, valor_produto_centavos,
                                    plano_conta_id, centro_custo_id, veiculo_id, obra_id, obra_estoque_id, insumo_id, fator_estoque)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
          [empresaId, n.id, prox, i.codigo_produto, i.descricao, i.ncm, i.cfop, i.unidade, sai, valorSai, i.plano_conta_id, i.centro_custo_id, i.veiculo_id, i.obra_id, i.obra_estoque_id, i.insumo_id, i.fator_estoque],
        );
        await recalcularManual(c, n.id);
        return n.id;
      });
      return { nota: await detalharNota(banco, empresaId, notaId) };
    });

    app.patch<{ Params: { id: string } }>('/notas/itens/:id', { schema: { body: esquemaAlterarItem } }, async (req) => {
      const d = esquemaAlterarItem.parse(req.body);
      const empresaId = empresaDo(req);
      const notaId = await emTransacao(banco, async (c) => {
        const i = (await c.query('SELECT * FROM notas_itens WHERE id = $1 AND empresa_id = $2', [UUID.test(req.params.id) ? req.params.id : null, empresaId])).rows[0];
        if (!i) throw naoEncontrado('Item');
        const n = await exigirRascunho(c, empresaId, i.nota_id);
        const fiscais = (['descricao', 'unidade', 'quantidade', 'valor'] as const).filter((k) => d[k] !== undefined);
        if (!DIGITAVEL.has(n.origem) && fiscais.length) throw new ErroHttp(400, 'Descrição, quantidade e valor vêm do XML e não podem ser alterados.');
        await validarApropriacao(c, empresaId, n.direcao === 'saida' ? 'receita' : 'despesa', d);
        // Apropriação para o estoque da construtora: obra, insumo da obra e etapa.
        if (d.obraId !== undefined || d.obraItemId !== undefined || d.eapNoId !== undefined || d.obraEstoqueId !== undefined) {
          if (n.direcao !== 'entrada') throw new ErroHttp(400, 'Só notas de compra têm apropriação de estoque.');
          const obraId = d.obraId !== undefined ? d.obraId : i.obra_id;
          const obraItemId = d.obraItemId !== undefined ? d.obraItemId : i.obra_item_id;
          const eapNoId = d.eapNoId !== undefined ? d.eapNoId : i.eap_no_id;
          if (obraItemId && !obraId) throw new ErroHttp(400, 'Escolha a obra do insumo.');
          if (eapNoId && !obraId) throw new ErroHttp(400, 'Escolha a obra da etapa.');
          await validarApropriacaoObra(c, empresaId, obraId, obraItemId, eapNoId);
          // Estoque de recebimento: se a obra muda e nenhum estoque é escolhido, volta ao padrão da obra.
          const obraEstoqueId = d.obraEstoqueId !== undefined ? d.obraEstoqueId : d.obraId !== undefined ? null : i.obra_estoque_id;
          if (obraEstoqueId) {
            const est = (await c.query('SELECT obra_id FROM obra_estoques WHERE id = $1 AND empresa_id = $2 AND ativo', [obraEstoqueId, empresaId])).rows[0];
            if (!est) throw new ErroHttp(400, 'Estoque não encontrado ou inativo.');
            if (est.obra_id && est.obra_id !== obraId) throw new ErroHttp(400, 'Este estoque é de outra obra.');
          }
          await c.query('UPDATE notas_itens SET obra_id = $2, obra_item_id = $3, eap_no_id = $4, obra_estoque_id = $5 WHERE id = $1', [i.id, obraId, obraItemId, eapNoId, obraEstoqueId ?? null]);
        }
        // Ligação com o insumo do estoque.
        let fator = d.fatorEstoque;
        if (d.insumoId) {
          if (n.direcao !== 'entrada') throw new ErroHttp(400, 'Só notas de compra entram no estoque.');
          const ins = (await c.query('SELECT unidade FROM insumos WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL', [d.insumoId, empresaId])).rows[0];
          if (!ins) throw new ErroHttp(400, 'Insumo não encontrado.');
          if (fator === undefined || fator === null) fator = (i.insumo_id === d.insumoId && i.fator_estoque ? Number(i.fator_estoque) : null) ?? fatorPadrao(d.unidade ?? i.unidade, ins.unidade);
          if (!fator) throw new ErroHttp(400, `Informe quantos ${ins.unidade === 'm3' ? 'm³' : ins.unidade} vale cada ${i.unidade || 'unidade'} da nota.`);
        }
        if (d.insumoId === null) fator = null;
        // Vínculo com o item do pedido: a linha da nota recebe uma parte (ou o todo) desse item.
        if (d.pedidoItemId !== undefined || d.quantidadePedido !== undefined) {
          if (n.direcao !== 'entrada') throw new ErroHttp(400, 'Só notas de compra podem ser ligadas a itens do pedido.');
          const pedidoItemId = d.pedidoItemId !== undefined ? d.pedidoItemId : i.pedido_item_id;
          if (pedidoItemId) {
            if (!n.pedido_id) throw new ErroHttp(400, 'Esta nota não está ligada a um pedido de compra.');
            const pi = (await c.query('SELECT id FROM pedidos_itens WHERE id = $1 AND pedido_id = $2', [pedidoItemId, n.pedido_id])).rows[0];
            if (!pi) throw new ErroHttp(400, 'Este item não pertence ao pedido desta nota.');
          }
          let qtdPedido: number | null = null;
          if (pedidoItemId) {
            if (typeof d.quantidadePedido === 'number') qtdPedido = d.quantidadePedido;
            else if (d.pedidoItemId !== undefined && d.pedidoItemId !== i.pedido_item_id) qtdPedido = Number(i.quantidade);
            else qtdPedido = i.quantidade_pedido !== null && i.quantidade_pedido !== undefined ? Number(i.quantidade_pedido) : Number(i.quantidade);
          }
          await c.query('UPDATE notas_itens SET pedido_item_id = $2, quantidade_pedido = $3 WHERE id = $1', [i.id, pedidoItemId ?? null, qtdPedido]);
        }
        const campos: Record<string, unknown> = {
          vinculo_sugestao: d.insumoId !== undefined ? null : undefined,
          insumo_id: d.insumoId,
          fator_estoque: d.insumoId !== undefined || d.fatorEstoque !== undefined ? fator : undefined,
          plano_conta_id: d.planoContaId,
          centro_custo_id: d.centroCustoId,
          veiculo_id: d.veiculoId,
          descricao: d.descricao,
          unidade: d.unidade,
          quantidade: d.quantidade,
          valor_produto_centavos: d.valor,
        };
        const sets: string[] = [];
        const valores: unknown[] = [];
        for (const [col, v] of Object.entries(campos)) {
          if (v === undefined) continue;
          valores.push(v);
          sets.push(`${col} = $${valores.length + 1}`);
        }
        // Quem escolheu à mão deixa de ser "sugestão".
        if (d.planoContaId !== undefined) sets.push('sugestao = NULL', 'regra_id = NULL');
        if (sets.length) await c.query(`UPDATE notas_itens SET ${sets.join(', ')} WHERE id = $1`, [i.id, ...valores]);
        if (d.valor !== undefined) await recalcularManual(c, n.id);
        return n.id as string;
      });
      return { nota: await detalharNota(banco, empresaId, notaId) };
    });

    // Aplica a mesma apropriação a vários itens: categoria e centro de custo (ex.: nos itens sem categoria) e, em todos
    // os itens, a obra e o estoque de recebimento.
    const corpoPostNotasApropriar = z
    .object({
      planoContaId: z.union([z.string().uuid('Escolha a categoria.'), z.literal('')]).nullable().optional().transform((v) => v || null),
      centroCustoId: uuidOpc,
      veiculoId: uuidOpc,
      obraId: uuidOpc,
      obraEstoqueId: uuidOpc,
      somenteSemCategoria: z.boolean().optional().default(true),
    });
    app.post<{ Params: { id: string } }>('/notas/:id/apropriar', { schema: { body: corpoPostNotasApropriar } }, async (req) => {
      const d = corpoPostNotasApropriar
        .parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const n = await exigirRascunho(c, empresaId, req.params.id);
        await validarApropriacao(c, empresaId, n.direcao === 'saida' ? 'receita' : 'despesa', d);
        if (!d.planoContaId && !d.centroCustoId && !d.obraId) throw new ErroHttp(400, 'Escolha a categoria, o centro de custo ou a obra para aplicar.');
        if (d.planoContaId) {
          await c.query(
            `UPDATE notas_itens SET plano_conta_id = $2, centro_custo_id = $3, veiculo_id = coalesce($4, veiculo_id), sugestao = NULL, regra_id = NULL
              WHERE nota_id = $1 AND (NOT $5 OR plano_conta_id IS NULL)`,
            [n.id, d.planoContaId, d.centroCustoId, d.veiculoId, d.somenteSemCategoria],
          );
        } else if (d.centroCustoId) {
          await c.query('UPDATE notas_itens SET centro_custo_id = $2 WHERE nota_id = $1', [n.id, d.centroCustoId]);
        }
        if (d.obraId) {
          if (n.direcao !== 'entrada') throw new ErroHttp(400, 'Só notas de compra têm apropriação de estoque.');
          await validarApropriacaoObra(c, empresaId, d.obraId, null, null);
          if (d.obraEstoqueId) {
            const est = (await c.query('SELECT obra_id FROM obra_estoques WHERE id = $1 AND empresa_id = $2 AND ativo', [d.obraEstoqueId, empresaId])).rows[0];
            if (!est) throw new ErroHttp(400, 'Estoque não encontrado ou inativo.');
            if (est.obra_id && est.obra_id !== d.obraId) throw new ErroHttp(400, 'Este estoque é de outra obra.');
          }
          // Insumo e etapa já escolhidos continuam só se forem da mesma obra.
          await c.query(
            `UPDATE notas_itens SET obra_item_id = CASE WHEN obra_id = $2 THEN obra_item_id END,
                    eap_no_id = CASE WHEN obra_id = $2 THEN eap_no_id END, obra_id = $2, obra_estoque_id = $3
              WHERE nota_id = $1`,
            [n.id, d.obraId, d.obraEstoqueId ?? null],
          );
        }
      });
      return { nota: await detalharNota(banco, empresaId, req.params.id) };
    });

    app.delete<{ Params: { id: string } }>('/notas/itens/:id', async (req) => {
      const empresaId = empresaDo(req);
      const notaId = await emTransacao(banco, async (c) => {
        const i = (await c.query('SELECT * FROM notas_itens WHERE id = $1 AND empresa_id = $2', [UUID.test(req.params.id) ? req.params.id : null, empresaId])).rows[0];
        if (!i) throw naoEncontrado('Item');
        const n = await exigirRascunho(c, empresaId, i.nota_id);
        if (!DIGITAVEL.has(n.origem)) throw new ErroHttp(400, 'Os itens vêm do XML e não podem ser removidos.');
        if ((await c.query('SELECT count(*)::int AS n FROM notas_itens WHERE nota_id = $1', [n.id])).rows[0].n <= 1) throw new ErroHttp(400, 'A nota precisa de pelo menos um item.');
        await c.query('DELETE FROM notas_itens WHERE id = $1', [i.id]);
        await recalcularManual(c, n.id);
        return n.id as string;
      });
      return { nota: await detalharNota(banco, empresaId, notaId) };
    });

    // ----- Vínculo com abastecimentos e OS -----
    app.get<{ Params: { id: string } }>('/notas/itens/:id/candidatos', async (req) => {
      const empresaId = empresaDo(req);
      const i = (await banco.query('SELECT * FROM notas_itens WHERE id = $1 AND empresa_id = $2', [UUID.test(req.params.id) ? req.params.id : null, empresaId])).rows[0];
      if (!i) throw naoEncontrado('Item');
      const n = await carregarNota(banco, empresaId, i.nota_id);
      const emissao = String(n.data_emissao);
      const abast = (
        await banco.query(
          `SELECT a.id, a.data_hora, a.litros, a.valor_total_centavos, a.posto, a.fornecedor_id, a.nota_item_id, v.codigo,
                  coalesce(f.nome_fantasia, f.razao_social) AS fornecedor_nome,
                  ni.descricao AS outro_item, nf.numero AS outra_nota
             FROM abastecimentos a JOIN veiculos v ON v.id = a.veiculo_id
             LEFT JOIN fornecedores f ON f.id = a.fornecedor_id
             LEFT JOIN notas_itens ni ON ni.id = a.nota_item_id AND ni.id <> $2
             LEFT JOIN notas_fiscais nf ON nf.id = ni.nota_id
            WHERE a.empresa_id = $1 AND a.excluido_em IS NULL AND a.origem = 'posto'
              AND (a.nota_item_id = $2 OR (a.data_hora::date BETWEEN $3::date - 62 AND $3::date + 1))
            ORDER BY (a.nota_item_id = $2) DESC NULLS LAST, (a.fornecedor_id = $4) DESC NULLS LAST, a.data_hora DESC
            LIMIT 400`,
          [empresaId, i.id, emissao, n.fornecedor_id],
        )
      ).rows;
      const osItens = (
        await banco.query(
          `SELECT oi.id, oi.tipo, oi.descricao, oi.quantidade, round(oi.quantidade * oi.valor_unitario_centavos) AS total, oi.nota_item_id,
                  o.numero, o.abertura, o.status, o.fornecedor_id, v.codigo, coalesce(f.nome_fantasia, f.razao_social) AS fornecedor_nome,
                  ni.descricao AS outro_item
             FROM os_itens oi JOIN ordens_servico o ON o.id = oi.os_id JOIN veiculos v ON v.id = o.veiculo_id
             LEFT JOIN fornecedores f ON f.id = o.fornecedor_id
             LEFT JOIN notas_itens ni ON ni.id = oi.nota_item_id AND ni.id <> $2
            WHERE oi.empresa_id = $1 AND oi.excluido_em IS NULL AND o.status <> 'cancelada'
              AND (oi.nota_item_id = $2 OR (o.abertura BETWEEN $3::date - 120 AND $3::date + 15))
            ORDER BY (oi.nota_item_id = $2) DESC NULLS LAST, (o.fornecedor_id = $4) DESC NULLS LAST, o.abertura DESC, o.numero DESC, oi.criado_em
            LIMIT 400`,
          [empresaId, i.id, emissao, n.fornecedor_id],
        )
      ).rows;
      return {
        item: { id: i.id, descricao: i.descricao, quantidade: Number(i.quantidade), unidade: i.unidade, valorCusto: reais(i.valor_custo_centavos) },
        abastecimentos: abast.map((a) => ({
          id: a.id,
          dataHora: a.data_hora,
          litros: Number(a.litros),
          valor: reais(a.valor_total_centavos),
          veiculoCodigo: a.codigo,
          posto: a.fornecedor_nome ?? a.posto,
          mesmoFornecedor: !!n.fornecedor_id && a.fornecedor_id === n.fornecedor_id,
          vinculado: a.nota_item_id === i.id,
          emOutraNota: a.nota_item_id && a.nota_item_id !== i.id ? `${a.outro_item ?? 'outro item'}${a.outra_nota ? ` (NF ${a.outra_nota})` : ''}` : null,
        })),
        osItens: osItens.map((o) => ({
          id: o.id,
          tipo: o.tipo,
          descricao: o.descricao,
          quantidade: Number(o.quantidade),
          total: reais(o.total),
          osNumero: o.numero,
          abertura: o.abertura,
          osStatus: o.status,
          veiculoCodigo: o.codigo,
          oficina: o.fornecedor_nome,
          mesmoFornecedor: !!n.fornecedor_id && o.fornecedor_id === n.fornecedor_id,
          vinculado: o.nota_item_id === i.id,
          emOutraNota: o.nota_item_id && o.nota_item_id !== i.id ? o.outro_item ?? 'outro item' : null,
        })),
      };
    });

    const corpoPutNotasItensVinculos = z
    .object({ abastecimentoIds: z.array(z.string().uuid()).max(500).optional().default([]), osItemIds: z.array(z.string().uuid()).max(500).optional().default([]) });
    app.put<{ Params: { id: string } }>('/notas/itens/:id/vinculos', { schema: { body: corpoPutNotasItensVinculos } }, async (req) => {
      const d = corpoPutNotasItensVinculos
        .parse(req.body);
      const empresaId = empresaDo(req);
      const notaId = await emTransacao(banco, async (c) => {
        const i = (await c.query('SELECT * FROM notas_itens WHERE id = $1 AND empresa_id = $2', [UUID.test(req.params.id) ? req.params.id : null, empresaId])).rows[0];
        if (!i) throw naoEncontrado('Item');
        const n = await exigirRascunho(c, empresaId, i.nota_id);
        if (n.direcao !== 'entrada') throw new ErroHttp(400, 'Só notas de compra se ligam a abastecimentos e OS.');
        if (d.abastecimentoIds.length) {
          const r = (
            await c.query(
              `SELECT count(*)::int AS n, count(*) FILTER (WHERE nota_item_id IS NOT NULL AND nota_item_id <> $3)::int AS outros
                 FROM abastecimentos WHERE empresa_id = $1 AND id = ANY($2::uuid[]) AND excluido_em IS NULL`,
              [empresaId, d.abastecimentoIds, i.id],
            )
          ).rows[0];
          if (r.n !== new Set(d.abastecimentoIds).size) throw new ErroHttp(400, 'Abastecimento não encontrado.');
          if (r.outros) throw new ErroHttp(409, 'Algum abastecimento escolhido já está ligado a outra nota.');
        }
        if (d.osItemIds.length) {
          const r = (
            await c.query(
              `SELECT count(*)::int AS n, count(*) FILTER (WHERE nota_item_id IS NOT NULL AND nota_item_id <> $3)::int AS outros
                 FROM os_itens WHERE empresa_id = $1 AND id = ANY($2::uuid[]) AND excluido_em IS NULL`,
              [empresaId, d.osItemIds, i.id],
            )
          ).rows[0];
          if (r.n !== new Set(d.osItemIds).size) throw new ErroHttp(400, 'Item de OS não encontrado.');
          if (r.outros) throw new ErroHttp(409, 'Algum item de OS escolhido já está ligado a outra nota.');
        }
        await c.query('UPDATE abastecimentos SET nota_item_id = NULL, atualizado_em = now() WHERE nota_item_id = $1 AND NOT (id = ANY($2::uuid[]))', [i.id, d.abastecimentoIds]);
        await c.query('UPDATE abastecimentos SET nota_item_id = $1, atualizado_em = now() WHERE empresa_id = $2 AND id = ANY($3::uuid[])', [i.id, empresaId, d.abastecimentoIds]);
        await c.query('UPDATE os_itens SET nota_item_id = NULL WHERE nota_item_id = $1 AND NOT (id = ANY($2::uuid[]))', [i.id, d.osItemIds]);
        await c.query('UPDATE os_itens SET nota_item_id = $1 WHERE empresa_id = $2 AND id = ANY($3::uuid[])', [i.id, empresaId, d.osItemIds]);
        // Ligado a OS de um único veículo: o item passa a ser desse veículo.
        if (d.osItemIds.length) {
          const v = (
            await c.query('SELECT DISTINCT o.veiculo_id FROM os_itens oi JOIN ordens_servico o ON o.id = oi.os_id WHERE oi.id = ANY($1::uuid[])', [d.osItemIds])
          ).rows;
          if (v.length === 1) await c.query('UPDATE notas_itens SET veiculo_id = $2 WHERE id = $1', [i.id, v[0].veiculo_id]);
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'notas_itens', entidadeId: i.id, depois: d });
        return n.id as string;
      });
      return { nota: await detalharNota(banco, empresaId, notaId) };
    });

    // ----- Contrato da nota -----
    app.get<{ Params: { id: string } }>('/notas/:id/contratos', async (req) => {
      const empresaId = empresaDo(req);
      const n = await carregarNota(banco, empresaId, req.params.id);
      if (n.direcao !== 'entrada' || !n.fornecedor_id) return { contratos: [] };
      const itensNota = (await banco.query('SELECT id, descricao, unidade, quantidade FROM notas_itens WHERE nota_id = $1 ORDER BY numero_item, criado_em', [n.id])).rows
        .map((x) => ({ id: x.id as string, descricao: x.descricao as string, unidade: (x.unidade ?? '') as string, quantidade: Number(x.quantidade) }));
      const ks = (await banco.query("SELECT id, numero, objeto, escopo FROM contratos WHERE empresa_id = $1 AND fornecedor_id = $2 AND status = 'vigente' ORDER BY numero", [empresaId, n.fornecedor_id])).rows;
      const contratos = [];
      for (const k of ks) {
        const itens = (
          await banco.query(
            `SELECT ci.id, ci.descricao, ci.unidade, ci.preco_unitario_centavos, ci.quantidade - coalesce((SELECT sum(mi.quantidade) FROM medicoes_itens mi JOIN medicoes m ON m.id = mi.medicao_id
                                                                                                WHERE mi.contrato_item_id = ci.id AND m.status IN ('rascunho', 'aguardando_aprovacao', 'aprovada')), 0) AS saldo
               FROM contratos_itens ci WHERE ci.contrato_id = $1 ORDER BY ci.ordem, ci.descricao`,
            [k.id],
          )
        ).rows.map((x) => ({ id: x.id as string, descricao: x.descricao as string, unidade: x.unidade as string, preco: Number(x.preco_unitario_centavos) / 100, saldo: Number(x.saldo) }));
        const sugestoes = sugerirVinculos(itensNota, itens.map((i) => ({ id: i.id, descricao: i.descricao, unidade: i.unidade, quantidade: i.saldo, recebido: 0 })));
        const autorizacoes = (
          await banco.query(
            `SELECT a.id, a.numero, a.bruto_centavos, a.vencimento FROM autorizacoes_pagamento a
              WHERE a.contrato_id = $1 AND a.status = 'aprovada' AND a.tipo = 'medicao'
                AND NOT EXISTS (SELECT 1 FROM notas_fiscais x WHERE x.autorizacao_id = a.id AND x.id <> $2 AND x.status = 'confirmada' AND x.excluido_em IS NULL)
              ORDER BY a.numero`,
            [k.id, n.id],
          )
        ).rows.map((a) => ({ id: a.id as string, numero: a.numero as number, valor: Number(a.bruto_centavos) / 100, vencimento: a.vencimento }));
        // Medições aprovadas ainda sem nota: o financeiro escolhe qual esta nota recebe (a autorização acompanha a escolha).
        const medicoes = (
          await banco.query(
            `SELECT m.id, m.numero, m.sequencia, m.periodo_inicio, m.periodo_fim, m.valor_centavos, a.id AS ap_id, a.numero AS ap_numero, a.status AS ap_status, a.liquido_centavos
               FROM medicoes m
               LEFT JOIN LATERAL (SELECT x.* FROM autorizacoes_pagamento x WHERE x.medicao_id = m.id AND x.status IN ('aguardando_aprovacao', 'aprovada') ORDER BY x.numero DESC LIMIT 1) a ON true
              WHERE m.contrato_id = $1 AND m.status = 'aprovada' AND m.nota_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM notas_fiscais x WHERE x.autorizacao_id = a.id AND x.id <> $2 AND x.status = 'confirmada' AND x.excluido_em IS NULL)
              ORDER BY m.numero`,
            [k.id, n.id],
          )
        ).rows.map((m) => ({
          id: m.id as string, numero: m.numero as number, sequencia: (m.sequencia ?? null) as number | null, periodoInicio: m.periodo_inicio as string, periodoFim: m.periodo_fim as string,
          valor: Number(m.valor_centavos) / 100,
          autorizacao: m.ap_id ? { id: m.ap_id as string, numero: m.ap_numero as number, status: m.ap_status as 'aguardando_aprovacao' | 'aprovada', liquido: Number(m.liquido_centavos) / 100 } : null,
        }));
        contratos.push({
          medicoes,
          id: k.id as string, numero: k.numero as number, objeto: k.objeto as string, pagamentoSugerido: pagamentoSugerido(k.escopo),
          itens: itens.map((i) => ({ ...i, sugestao: sugestoes.filter((x) => x.pedidoItemId === i.id).reduce((t, x) => t + x.quantidade, 0) })),
          autorizacoes,
        });
      }
      return { contratos };
    });

    app.put<{ Params: { id: string } }>('/notas/:id/contrato', { schema: { body: esquemaContratoDaNota } }, async (req) => {
      const d = esquemaContratoDaNota.parse(req.body);
      const empresaId = empresaDo(req);
      // Serviço com medição escolhida: usa a autorização ativa dela ou pede uma agora, pela alçada da empresa.
      let autorizacaoId = d.autorizacaoId ?? null;
      if (d.contratoId && d.medicaoId && !autorizacaoId && d.pagamento !== 'nota') {
        const nota = (await banco.query('SELECT status FROM notas_fiscais WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL', [req.params.id, empresaId])).rows[0];
        if (!nota) throw naoEncontrado('Nota');
        if (!['rascunho', 'aguardando_conferencia'].includes(nota.status)) throw new ErroHttp(409, 'Só nota em rascunho pode mudar de contrato.');
        const m = (await banco.query('SELECT id, status, nota_id FROM medicoes WHERE id = $1 AND empresa_id = $2 AND contrato_id = $3', [d.medicaoId, empresaId, d.contratoId])).rows[0];
        if (!m) throw new ErroHttp(400, 'Medição não pertence a este contrato.');
        const ativa = (await banco.query("SELECT id FROM autorizacoes_pagamento WHERE medicao_id = $1 AND status IN ('aguardando_aprovacao', 'aprovada') ORDER BY numero DESC LIMIT 1", [m.id])).rows[0];
        autorizacaoId = ativa
          ? (ativa.id as string)
          : (await criarAutorizacaoPagamento(banco, empresaId, req.usuario!, corpoPostAutorizacoes.parse({ tipo: 'medicao', medicaoId: m.id }))).id;
      }
      await emTransacao(banco, async (c) => {
        const n = await exigirRascunho(c, empresaId, req.params.id);
        let k: { id: string; escopo: string | null } | null = null;
        if (d.contratoId) {
          if (n.direcao !== 'entrada') throw new ErroHttp(400, 'Só notas de compra se ligam a contratos.');
          if (n.pedido_id) throw new ErroHttp(409, 'Esta nota já está ligada a um pedido de compra.');
          const r = (await c.query("SELECT id, escopo FROM contratos WHERE id = $1 AND empresa_id = $2 AND fornecedor_id = $3 AND status = 'vigente'", [d.contratoId, empresaId, n.fornecedor_id])).rows[0];
          if (!r) throw new ErroHttp(400, 'Contrato vigente deste fornecedor não encontrado.');
          k = r;
          const ids = new Set((await c.query('SELECT id FROM contratos_itens WHERE contrato_id = $1', [r.id])).rows.map((x) => x.id as string));
          if (d.itens.some((i) => !ids.has(i.contratoItemId))) throw new ErroHttp(400, 'Item não pertence ao contrato.');
        }
        const pagamento = k ? d.pagamento ?? pagamentoSugerido(k.escopo) : null;
        if (pagamento === 'autorizacao' && autorizacaoId && !(await c.query('SELECT 1 FROM autorizacoes_pagamento WHERE id = $1 AND contrato_id = $2', [autorizacaoId, k!.id])).rowCount)
          throw new ErroHttp(400, 'Autorização de outro contrato.');
        await c.query('UPDATE notas_fiscais SET contrato_id = $2, contrato_pagamento = $3, autorizacao_id = $4, contrato_itens = $5, atualizado_em = now() WHERE id = $1', [
          n.id, k?.id ?? null, pagamento, pagamento === 'autorizacao' ? autorizacaoId : null, pagamento === 'nota' ? JSON.stringify(d.itens.filter((i) => i.quantidade > 0)) : null,
        ]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'notas_fiscais', entidadeId: n.id, depois: { contratoId: k?.id ?? null, pagamento } });
      });
      return { nota: await detalharNota(banco, empresaId, req.params.id) };
    });

    // ----- Confirmação: gera o lançamento com apropriações e parcelas -----
    app.post<{ Params: { id: string } }>('/notas/:id/confirmar', { schema: { body: esquemaConfirmar } }, async (req) => {
      const d = esquemaConfirmar.parse(req.body ?? {});
      const empresaId = empresaDo(req);
      const usuarioId = req.usuario!.id;
      await emTransacao(banco, async (c) => {
        const n = await exigirRascunho(c, empresaId, req.params.id);
        const det = await detalharNota(c, empresaId, n.id);
        if (det.pendencias.length) throw new ErroHttp(400, `Antes de confirmar: ${det.pendencias.join(' ')}`);
        const tipo = det.tipo;
        const itens = (await c.query('SELECT * FROM notas_itens WHERE nota_id = $1 ORDER BY numero_item, criado_em', [n.id])).rows;
        const justificativa = d.faturamentoJustificativa ?? null;
        if (tipo === 'despesa') {
          await conferirFaturamento(c, {
            empresaId, documento: n.faturado_documento, obraIds: itens.map((i) => i.obra_id), centroIds: itens.map((i) => i.centro_custo_id),
            confirmar: d.confirmarFaturamento, justificativa,
          });
          await c.query('UPDATE notas_fiscais SET faturamento_justificativa = $2 WHERE id = $1', [n.id, justificativa]);
        }
        const pessoa = det.fornecedorNome ?? det.clienteNome ?? det.emitenteNome ?? '';
        const nomeModelo: Record<string, string> = { nfe: 'NF-e', nfce: 'NFC-e', nfse: 'NFS-e', cte: 'CT-e', cupom: 'Cupom', recibo: 'Recibo', outro: 'Nota' };
        const documento = `${nomeModelo[n.modelo] ?? 'Nota'} ${n.numero ?? 's/n'}${n.serie ? `/${n.serie}` : ''}`;
        const principal = [...itens].sort((a, b) => Number(b.valor_custo_centavos) - Number(a.valor_custo_centavos))[0];
        const descricao = `${pessoa} · ${principal.descricao}${itens.length > 1 ? ` e mais ${itens.length - 1}` : ''}`.slice(0, 200);
        // Fornecedor com contrato vigente e nota solta é o caminho do pagamento em dobro: pede confirmação.
        if (tipo === 'despesa' && !n.contrato_id && !n.pedido_id && !d.confirmarSemContrato) {
          const ks = (await c.query("SELECT numero FROM contratos WHERE empresa_id = $1 AND fornecedor_id = $2 AND status = 'vigente' ORDER BY numero", [empresaId, n.fornecedor_id])).rows;
          if (ks.length)
            throw new ErroHttp(409, `Este fornecedor tem contrato vigente (nº ${ks.map((k) => k.numero).join(', ')}). Se a nota é de um deles, ligue a nota ao contrato para não pagar duas vezes. Lançar sem contrato?`, { codigo: 'tem_contrato' });
        }
        if (n.contrato_id && n.contrato_pagamento === 'autorizacao') {
          const a = (
            await c.query(
              `SELECT a.*,
                      EXISTS (SELECT 1 FROM notas_fiscais x WHERE x.autorizacao_id = a.id AND x.id <> $3 AND x.status = 'confirmada' AND x.excluido_em IS NULL) AS usada
                 FROM autorizacoes_pagamento a WHERE a.id = $1 AND a.empresa_id = $2 FOR UPDATE`,
              [n.autorizacao_id, empresaId, n.id],
            )
          ).rows[0];
          if (a && a.status === 'aguardando_aprovacao') throw new ErroHttp(409, `A autorização ${a.numero} espera a aprovação do gestor. Confirme a nota depois que ela for aprovada.`);
          if (!a || a.status !== 'aprovada') throw new ErroHttp(409, 'Escolha uma medição aprovada, com autorização de pagamento aprovada, para receber esta nota.');
          if (a.usada) throw new ErroHttp(409, `A autorização ${a.numero} já tem outra nota anexada.`);
          if (d.baixa) throw new ErroHttp(400, 'O pagamento é o da autorização: dê a baixa em Contas a pagar.');
          // A conta a pagar nasce aqui, quando o financeiro recebe a nota. Autorizações de antes desta regra já têm a conta: só ligam a nota.
          let lancId = a.lancamento_id as string | null;
          const ativo = lancId ? (await c.query("SELECT 1 FROM lancamentos WHERE id = $1 AND status <> 'cancelado' AND excluido_em IS NULL", [lancId])).rowCount : 0;
          if (!ativo) {
            if (!String(a.documento ?? '').trim() && n.numero) await c.query('UPDATE autorizacoes_pagamento SET documento = $2 WHERE id = $1', [a.id, `NF ${n.numero}`]);
            await cancelarContasAPagar(c, a, usuarioId);
            await gerarContasAPagar(c, empresaId, a.id, usuarioId);
            lancId = (await c.query('SELECT lancamento_id FROM autorizacoes_pagamento WHERE id = $1', [a.id])).rows[0].lancamento_id as string;
          }
          await c.query(
            `UPDATE notas_fiscais SET status = 'confirmada', lancamento_id = $2, conferido_por_id = $3, conferido_em = now(), atualizado_em = now() WHERE id = $1`,
            [n.id, lancId, usuarioId],
          );
          await registrarEntradasNota(c, empresaId, n.id, usuarioId);
          await registrarEntradasObra(c, empresaId, n.id, usuarioId);
          await auditar(c, { empresaId, usuarioId, acao: 'confirmar', entidade: 'notas_fiscais', entidadeId: n.id, depois: { anexadaNaAutorizacao: a.numero } });
          return;
        }
        const l = (
          await c.query(
            `INSERT INTO lancamentos (empresa_id, tipo, competencia, descricao, documento, valor_total_centavos, cliente_id, fornecedor_id, nota_id, origem, status, observacoes, criado_por_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'confirmado',$11,$12) RETURNING *`,
            [empresaId, tipo, n.competencia, descricao, documento, n.total_centavos, n.cliente_id, n.fornecedor_id, n.id, n.origem === 'xml' ? 'xml' : 'manual', n.observacoes, usuarioId],
          )
        ).rows[0];
        await c.query('UPDATE lancamentos SET faturado_documento = $2, faturamento_justificativa = $3 WHERE id = $1', [l.id, n.faturado_documento, justificativa]);

        // Apropriações: uma por item; itens ligados a abastecimentos ou OS de vários veículos são rateados por veículo.
        for (const i of itens) {
          const custo = Number(i.valor_custo_centavos);
          if (custo <= 0) continue;
          let partes: { veiculoId: string | null; valor: number; obs: string | null }[] = [{ veiculoId: i.veiculo_id, valor: custo, obs: null }];
          const ab = (
            await c.query(
              `SELECT a.veiculo_id, sum(coalesce(a.valor_total_centavos, 0)) AS valor, sum(a.litros) AS litros FROM abastecimentos a JOIN veiculos v ON v.id = a.veiculo_id
                WHERE a.nota_item_id = $1 AND a.excluido_em IS NULL GROUP BY a.veiculo_id, v.codigo ORDER BY v.codigo`,
              [i.id],
            )
          ).rows;
          const os = (
            await c.query(
              `SELECT o.veiculo_id, sum(round(oi.quantidade * oi.valor_unitario_centavos)) AS valor FROM os_itens oi JOIN ordens_servico o ON o.id = oi.os_id
                WHERE oi.nota_item_id = $1 AND oi.excluido_em IS NULL GROUP BY o.veiculo_id ORDER BY min(o.numero)`,
              [i.id],
            )
          ).rows;
          const base = ab.length ? ab : os;
          if (base.length) {
            const usaValor = base.every((x) => Number(x.valor) > 0);
            const pesos = base.map((x) => (usaValor ? Number(x.valor) : Number(x.litros ?? 1)));
            const valores = dividirProporcional(custo, pesos);
            partes = base.map((x, k) => ({ veiculoId: x.veiculo_id, valor: valores[k], obs: ab.length ? 'rateado pelos abastecimentos' : 'rateado pelas OS' }));
          }
          for (const p of partes.filter((x) => x.valor > 0)) {
            await c.query(
              `INSERT INTO apropriacoes (empresa_id, lancamento_id, plano_conta_id, centro_custo_id, veiculo_id, descricao, valor_centavos, nota_item_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
              [empresaId, l.id, i.plano_conta_id, i.centro_custo_id, p.veiculoId, `${i.descricao}${p.obs ? ` (${p.obs})` : ''}`.slice(0, 200), p.valor, i.id],
            );
          }
        }

        // Parcelas: as duplicatas da nota ou um vencimento único.
        const dups = (await c.query('SELECT * FROM notas_duplicatas WHERE nota_id = $1 ORDER BY vencimento, numero', [n.id])).rows;
        const parcelas = dups.length
          ? dups.map((x) => ({ vencimento: String(x.vencimento), valor: Number(x.valor_centavos) }))
          : [{ vencimento: d.vencimento ?? String(n.data_emissao), valor: Number(n.total_centavos) }];
        const ids: string[] = [];
        for (const [k, p] of parcelas.entries()) {
          const r = await c.query('INSERT INTO parcelas (empresa_id, lancamento_id, numero, vencimento, valor_centavos) VALUES ($1,$2,$3,$4,$5) RETURNING id', [
            empresaId, l.id, k + 1, p.vencimento, p.valor,
          ]);
          ids.push(r.rows[0].id);
        }
        if (d.baixa) {
          for (const pid of ids) await baixarParcela(c, empresaId, usuarioId, pid, { ...d.baixa, forma: d.baixa.forma ?? n.forma_pagamento, juros: 0, desconto: 0 });
        }

        // Aprende: guarda a apropriação de cada item para as próximas notas deste fornecedor.
        if (d.aprender && n.direcao === 'entrada' && n.fornecedor_id) {
          for (const i of itens) {
            const texto = normalizar(i.descricao).slice(0, 80);
            if (!texto) continue;
            const veiculoFixo = i.veiculo_id && !(await c.query('SELECT 1 FROM abastecimentos WHERE nota_item_id = $1 UNION ALL SELECT 1 FROM os_itens WHERE nota_item_id = $1 LIMIT 1', [i.id])).rowCount ? i.veiculo_id : null;
            await c.query(
              `INSERT INTO regras_apropriacao (empresa_id, fornecedor_id, texto_contem, plano_conta_id, centro_custo_id, veiculo_id, origem, vezes_aplicada)
               VALUES ($1,$2,$3,$4,$5,$6,'aprendida',1)
               ON CONFLICT (empresa_id, coalesce(fornecedor_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(texto_contem, ''), coalesce(ncm, ''))
               DO UPDATE SET plano_conta_id = EXCLUDED.plano_conta_id, centro_custo_id = EXCLUDED.centro_custo_id, veiculo_id = EXCLUDED.veiculo_id,
                             vezes_aplicada = regras_apropriacao.vezes_aplicada + 1, ativo = true, atualizado_em = now()`,
              [empresaId, n.fornecedor_id, texto, i.plano_conta_id, i.centro_custo_id, veiculoFixo],
            );
          }
          // Categoria mais usada (em valor) vira a categoria padrão do fornecedor.
          await c.query(
            `UPDATE fornecedores SET categoria_padrao_id = (
                SELECT plano_conta_id FROM notas_itens WHERE nota_id = $2 GROUP BY plano_conta_id ORDER BY sum(valor_custo_centavos) DESC LIMIT 1),
                atualizado_em = now()
              WHERE id = $1`,
            [n.fornecedor_id, n.id],
          );
        }

        await c.query(
          `UPDATE notas_fiscais SET status = 'confirmada', lancamento_id = $2, conferido_por_id = $3, conferido_em = now(), atualizado_em = now() WHERE id = $1`,
          [n.id, l.id, usuarioId],
        );
        if (n.direcao === 'entrada') {
          await registrarEntradasNota(c, empresaId, n.id, usuarioId);
          await registrarEntradasObra(c, empresaId, n.id, usuarioId);
        }
        if (n.contrato_id) await registrarMedicaoDaNota(c, empresaId, n, usuarioId);
        await auditar(c, { empresaId, usuarioId, acao: 'confirmar', entidade: 'notas_fiscais', entidadeId: n.id, depois: { lancamentoId: l.id, parcelas: parcelas.length, baixa: !!d.baixa } });
      });
      return { nota: await detalharNota(banco, empresaId, req.params.id) };
    });

    app.post<{ Params: { id: string } }>('/notas/:id/reabrir', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const n = await carregarNota(c, empresaId, req.params.id, true);
        if (n.status !== 'confirmada') throw new ErroHttp(409, 'Só notas confirmadas podem ser reabertas.');
        await desfazerLancamento(c, n, req.usuario!.id);
        await c.query("UPDATE notas_fiscais SET status = 'rascunho', lancamento_id = NULL, conferido_por_id = NULL, conferido_em = NULL, atualizado_em = now() WHERE id = $1", [n.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'notas_fiscais', entidadeId: n.id, depois: { status: 'rascunho', reaberta: true } });
      });
      return { nota: await detalharNota(banco, empresaId, req.params.id) };
    });

    // Cancelamento: a nota foi cancelada pelo emitente. Fica no histórico, sem valor.
    app.post<{ Params: { id: string } }>('/notas/:id/cancelar', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const n = await carregarNota(c, empresaId, req.params.id, true);
        if (n.status === 'cancelada') throw new ErroHttp(409, 'Esta nota já está cancelada.');
        await desfazerLancamento(c, n, req.usuario!.id);
        await c.query('UPDATE abastecimentos SET nota_item_id = NULL WHERE nota_item_id IN (SELECT id FROM notas_itens WHERE nota_id = $1)', [n.id]);
        await c.query('UPDATE os_itens SET nota_item_id = NULL WHERE nota_item_id IN (SELECT id FROM notas_itens WHERE nota_id = $1)', [n.id]);
        await c.query("UPDATE notas_fiscais SET status = 'cancelada', lancamento_id = NULL, atualizado_em = now() WHERE id = $1", [n.id]);
        if (n.pedido_id) await atualizarStatusRecebimento(c, n.pedido_id);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'notas_fiscais', entidadeId: n.id, antes: { status: n.status }, depois: { status: 'cancelada' } });
      });
      return { nota: await detalharNota(banco, empresaId, req.params.id) };
    });

    // Exclusão do rascunho (importou errado): libera a chave para importar de novo.
    app.delete<{ Params: { id: string } }>('/notas/:id', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const n = await exigirRascunho(c, empresaId, req.params.id);
        await c.query('UPDATE abastecimentos SET nota_item_id = NULL WHERE nota_item_id IN (SELECT id FROM notas_itens WHERE nota_id = $1)', [n.id]);
        await c.query('UPDATE os_itens SET nota_item_id = NULL WHERE nota_item_id IN (SELECT id FROM notas_itens WHERE nota_id = $1)', [n.id]);
        await c.query('UPDATE notas_fiscais SET excluido_em = now(), pedido_id = NULL, atualizado_em = now() WHERE id = $1', [n.id]);
        if (n.pedido_id) {
          await c.query('UPDATE notas_itens SET pedido_item_id = NULL, quantidade_pedido = NULL WHERE nota_id = $1', [n.id]);
          await atualizarStatusRecebimento(c, n.pedido_id);
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'notas_fiscais', entidadeId: n.id, antes: { ...n, xml: undefined } });
      });
      return { ok: true };
    });

    // ----- Regras de apropriação -----
    app.get('/regras-apropriacao', async (req) => {
      const r = await banco.query(
        `SELECT r.*, coalesce(f.nome_fantasia, f.razao_social) AS fornecedor_nome, pc.codigo, pc.nome AS plano_nome, cc.nome AS centro_nome, v.codigo AS veiculo_codigo
           FROM regras_apropriacao r JOIN plano_contas pc ON pc.id = r.plano_conta_id
           LEFT JOIN fornecedores f ON f.id = r.fornecedor_id LEFT JOIN centros_custo cc ON cc.id = r.centro_custo_id LEFT JOIN veiculos v ON v.id = r.veiculo_id
          WHERE r.empresa_id = $1 ORDER BY r.ativo DESC, fornecedor_nome NULLS LAST, r.texto_contem`,
        [empresaDo(req)],
      );
      return {
        regras: r.rows.map((x) => ({
          id: x.id,
          fornecedorId: x.fornecedor_id,
          fornecedorNome: x.fornecedor_nome,
          textoContem: x.texto_contem,
          ncm: x.ncm,
          planoContaId: x.plano_conta_id,
          planoNome: `${x.codigo} ${x.plano_nome}`,
          centroCustoId: x.centro_custo_id,
          centroNome: x.centro_nome,
          veiculoId: x.veiculo_id,
          veiculoCodigo: x.veiculo_codigo,
          origem: x.origem,
          vezesAplicada: x.vezes_aplicada,
          ativo: x.ativo,
        })),
      };
    });

    const corpoPostRegrasApropriacao = z
    .object({
      fornecedorId: uuidOpc,
      textoContem: z.string().trim().max(80).optional().nullable().transform((v) => (v ? normalizar(v) || null : null)),
      ncm: z.string().optional().nullable().transform((v) => (v ?? '').replace(/\D/g, '') || null),
      planoContaId: z.string({ required_error: 'Escolha a categoria.' }).uuid('Escolha a categoria.'),
      centroCustoId: uuidOpc,
      veiculoId: uuidOpc,
    })
    .refine((x) => x.fornecedorId || x.textoContem || x.ncm, 'Informe o fornecedor, um texto da descrição ou o NCM.');
    app.post('/regras-apropriacao', { schema: { body: corpoPostRegrasApropriacao } }, async (req, reply) => {
      const d = corpoPostRegrasApropriacao
        .parse(req.body);
      const empresaId = empresaDo(req);
      await validarApropriacao(banco, empresaId, 'despesa', d);
      if (d.fornecedorId) await validarPessoa(banco, empresaId, 'entrada', d.fornecedorId, null);
      const r = await banco.query(
        `INSERT INTO regras_apropriacao (empresa_id, fornecedor_id, texto_contem, ncm, plano_conta_id, centro_custo_id, veiculo_id, origem)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'usuario')
         ON CONFLICT (empresa_id, coalesce(fornecedor_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(texto_contem, ''), coalesce(ncm, ''))
         DO UPDATE SET plano_conta_id = EXCLUDED.plano_conta_id, centro_custo_id = EXCLUDED.centro_custo_id, veiculo_id = EXCLUDED.veiculo_id,
                       origem = 'usuario', ativo = true, atualizado_em = now()
         RETURNING id`,
        [empresaId, d.fornecedorId, d.textoContem, d.ncm, d.planoContaId, d.centroCustoId, d.veiculoId],
      );
      reply.code(201);
      return { id: r.rows[0].id };
    });

    const corpoPatchRegrasApropriacao = z.object({ ativo: z.boolean() });
    app.patch<{ Params: { id: string } }>('/regras-apropriacao/:id', { schema: { body: corpoPatchRegrasApropriacao } }, async (req) => {
      const d = corpoPatchRegrasApropriacao.parse(req.body);
      const r = await banco.query('UPDATE regras_apropriacao SET ativo = $3, atualizado_em = now() WHERE id = $1 AND empresa_id = $2', [
        UUID.test(req.params.id) ? req.params.id : null,
        empresaDo(req),
        d.ativo,
      ]);
      if (!r.rowCount) throw naoEncontrado('Regra');
      return { ok: true };
    });
  };
}
