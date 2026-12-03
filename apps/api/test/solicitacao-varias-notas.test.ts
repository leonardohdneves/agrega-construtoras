// Uma solicitação, itens comprados de fornecedores diferentes: um pedido por fornecedor e cada nota liga ao pedido do seu emitente.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra: string;
let f1: string; // cadastro do fornecedor 1 (cabo)
let f2: string; // cadastro do fornecedor 2 (fio)
let pedidos: { id: string; numero: number }[] = [];

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_solicitacao_varias_notas');
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-NF', nome: 'Obra notas' } })).corpo.obra.id as string;
  await ctx.banco.query(`UPDATE obras SET nivel_apropriacao = 'obra' WHERE id = $1`, [obra]);
  const item = async (codigo: string, descricao: string) => (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', $2, $3, 'm', 900) RETURNING id`, [obra, codigo, descricao])).rows[0].id as string;
  const cabo = await item('C1', 'Cabo');
  const fio = await item('F1', 'Fio');
  const linha = (id: string, q: number) => ({ obraItemId: id, eapNoId: null, quantidade: q, unidade: null, dataNecessaria: null, observacao: null });
  const sol = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', { corpo: { obraId: obra, data: '2026-11-02', necessidade: null, observacao: null, itens: [linha(cabo, 10), linha(fio, 4)] } });
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  const solicitacao = sol.corpo.solicitacao?.id ?? sol.corpo.id;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${solicitacao}/finalizar`)).status, 200);
  f1 = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Cabos Ltda' } })).corpo.fornecedor.id;
  f2 = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Fios SA' } })).corpo.fornecedor.id;
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: solicitacao, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: [f1, f2] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  const cf = Object.fromEntries(det.fornecedores.map((x: { fornecedorId: string; id: string }) => [x.fornecedorId, x.id]));
  const ci = Object.fromEntries(det.itens.map((i: { descricao: string; id: string }) => [i.descricao, i.id]));
  const resposta = async (fornecedor: string, precos: { itemId: string; precoUnitario: number | null }[]) =>
    assert.equal((await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${cf[fornecedor]}`, { corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos } })).status, 200);
  // Cada fornecedor é o mais barato de um item: o cabo vem do 1, o fio do 2.
  await resposta(f1, [{ itemId: ci.Cabo, precoUnitario: 8 }, { itemId: ci.Fio, precoUnitario: 6 }]);
  await resposta(f2, [{ itemId: ci.Cabo, precoUnitario: 10 }, { itemId: ci.Fio, precoUnitario: 5 }]);
  const d = await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/vencedores`, { corpo: { menorPreco: true } });
  assert.equal(d.status, 200, JSON.stringify(d.corpo));
  const fim = await ctx.pedir('dono', 'POST', `/api/sup/cotacoes/${cotacao}/concluir`);
  assert.equal(fim.status, 200, JSON.stringify(fim.corpo));
  pedidos = fim.corpo.pedidos;
  await ctx.banco.query(`UPDATE pedidos_compra SET status = 'aprovado' WHERE id = ANY($1::uuid[])`, [pedidos.map((p) => p.id)]);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

async function notaDe(fornecedor: string, descricao: string, quantidade: number) {
  const n = (await ctx.banco.query(`INSERT INTO notas_fiscais (empresa_id, data_emissao, competencia, status, origem, direcao, fornecedor_id) VALUES ($1, '2026-11-10', '2026-11-01', 'rascunho', 'manual', 'entrada', $2) RETURNING id`, [ctx.empresas.a, fornecedor])).rows[0].id as string;
  const i = (await ctx.banco.query(`INSERT INTO notas_itens (empresa_id, nota_id, numero_item, descricao, unidade, quantidade, valor_produto_centavos, valor_custo_centavos) VALUES ($1, $2, 1, $3, 'm', $4, 100, 100) RETURNING id`, [ctx.empresas.a, n, descricao, quantidade])).rows[0].id as string;
  return { nota: n, item: i };
}

test('itens de fornecedores diferentes viram um pedido para cada fornecedor', { skip: semBanco }, async () => {
  assert.equal(pedidos.length, 2);
  const linhas = (await ctx.banco.query(`SELECT p.fornecedor_id, array_agg(i.descricao ORDER BY i.descricao) AS itens FROM pedidos_compra p JOIN pedidos_itens i ON i.pedido_id = p.id WHERE p.id = ANY($1::uuid[]) GROUP BY p.fornecedor_id`, [pedidos.map((p) => p.id)])).rows;
  const porFornecedor = Object.fromEntries(linhas.map((l) => [l.fornecedor_id, l.itens]));
  assert.deepEqual(porFornecedor[f1], ['Cabo']);
  assert.deepEqual(porFornecedor[f2], ['Fio']);
});

test('cada nota liga ao pedido do seu fornecedor, e não ao do outro', { skip: semBanco }, async () => {
  const pedidoDe = async (f: string) => (await ctx.banco.query('SELECT p.id, i.id AS item FROM pedidos_compra p JOIN pedidos_itens i ON i.pedido_id = p.id WHERE p.id = ANY($1::uuid[]) AND p.fornecedor_id = $2', [pedidos.map((p) => p.id), f])).rows[0];
  const p1 = await pedidoDe(f1);
  const p2 = await pedidoDe(f2);
  const n1 = await notaDe(f1, 'Cabo flexível', 10);
  const n2 = await notaDe(f2, 'Fio rígido', 4);

  const cruzada = await ctx.pedir('dono', 'PUT', `/api/fin/notas/${n1.nota}/pedido`, { corpo: { pedidoId: p2.id, itens: [{ notaItemId: n1.item, pedidoItemId: p2.item, quantidade: 10 }] } });
  assert.equal(cruzada.status, 400, 'nota do fornecedor 1 não entra no pedido do fornecedor 2');

  const a = await ctx.pedir('dono', 'PUT', `/api/fin/notas/${n1.nota}/pedido`, { corpo: { pedidoId: p1.id, itens: [{ notaItemId: n1.item, pedidoItemId: p1.item, quantidade: 10 }] } });
  assert.equal(a.status, 200, JSON.stringify(a.corpo));
  const b = await ctx.pedir('dono', 'PUT', `/api/fin/notas/${n2.nota}/pedido`, { corpo: { pedidoId: p2.id, itens: [{ notaItemId: n2.item, pedidoItemId: p2.item, quantidade: 4 }] } });
  assert.equal(b.status, 200, JSON.stringify(b.corpo));

  const st = (await ctx.banco.query('SELECT id, status FROM pedidos_compra WHERE id = ANY($1::uuid[])', [pedidos.map((p) => p.id)])).rows;
  assert.deepEqual(st.map((x) => x.status), ['recebido', 'recebido']);
});
