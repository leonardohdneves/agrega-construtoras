// Reconciliação da nota com o pedido: "BR" casa com "Barra" pela bitola; nota reaberta continua com o cartão.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { sugerirVinculos } from '../src/rotas/notas.ts';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

const pedidoItens = [
  { id: 'p8', descricao: 'ACO CA-50, 8,0 MM, VERGALHAO', unidade: 'Barra', quantidade: 180, recebido: 0 },
  { id: 'p16', descricao: 'ACO CA-50, 16,0 MM, VERGALHAO', unidade: 'Barra', quantidade: 80, recebido: 0 },
];

test('sugestão: BR é Barra e a bitola escolhe o item', () => {
  const r = sugerirVinculos([{ id: 'n', descricao: 'VERGALHAO CA50 16 MM 5/8 12M', unidade: 'BR', quantidade: 80 }], pedidoItens);
  assert.deepEqual(r, [{ notaItemId: 'n', pedidoItemId: 'p16', quantidade: 80 }]);
});

let ctx: ContextoTeste;
let nota: string;
let pedido: string;
let itemPedido: string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_nota_reconciliar');
  const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;
  const forn = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Ferro' } })).corpo.fornecedor.id;
  pedido = await um(`INSERT INTO pedidos_compra (empresa_id, numero, data, fornecedor_id, status, total_centavos) VALUES ($1, 1, '2026-11-10', $2, 'recebido', 100) RETURNING id`, [ctx.empresas.a, forn]);
  itemPedido = await um(`INSERT INTO pedidos_itens (empresa_id, pedido_id, descricao, unidade, quantidade, preco_unitario_centavos) VALUES ($1, $2, 'ACO CA-50, 16,0 MM, VERGALHAO', 'Barra', 80, 100) RETURNING id`, [ctx.empresas.a, pedido]);
  nota = await um(`INSERT INTO notas_fiscais (empresa_id, data_emissao, competencia, status, origem, direcao, fornecedor_id) VALUES ($1, '2026-11-11', '2026-11-01', 'rascunho', 'manual', 'entrada', $2) RETURNING id`, [ctx.empresas.a, forn]);
  await ctx.banco.query(`INSERT INTO notas_itens (empresa_id, nota_id, numero_item, descricao, unidade, quantidade, valor_produto_centavos, valor_custo_centavos) VALUES ($1, $2, 1, 'VERGALHAO CA50 16 MM', 'BR', 80, 100, 100)`, [ctx.empresas.a, nota]);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const candidatos = async () => (await ctx.pedir('dono', 'GET', `/api/fin/notas/${nota}/pedidos-candidatos`)).corpo.pedidos;

test('pedido marcado como recebido sem nota que cubra os itens volta a ser oferecido', { skip: semBanco }, async () => {
  const p = await candidatos();
  assert.equal(p.length, 1);
  assert.equal(p[0].sugestoes[0].pedidoItemId, itemPedido);
});

test('nota já ligada (reaberta) mostra o pedido dela com o vínculo atual', { skip: semBanco }, async () => {
  await ctx.banco.query('UPDATE notas_fiscais SET pedido_id = $2 WHERE id = $1', [nota, pedido]);
  await ctx.banco.query('UPDATE notas_itens SET pedido_item_id = $2, quantidade_pedido = 40 WHERE nota_id = $1', [nota, itemPedido]);
  const p = await candidatos();
  assert.equal(p.length, 1);
  assert.deepEqual(p[0].sugestoes.map((s: { quantidade: number }) => s.quantidade), [40]);
});
