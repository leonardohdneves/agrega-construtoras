// Reabrir pedido cancelado: numa cotação dividida entre fornecedores, o outro pedido (de outros itens) não impede;
// um pedido ativo com os mesmos itens (compra refeita) impede.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let solicitacao: string;
let fornecedores: string[];

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_pedido_reabrir');
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-PR', nome: 'Obra pedido reabrir' } })).corpo.obra.id as string;
  await ctx.banco.query(`UPDATE obras SET nivel_apropriacao = 'obra' WHERE id = $1`, [obra]);
  const item = async (codigo: string, descricao: string) =>
    (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', $2, $3, 'un', 1000) RETURNING id`, [obra, codigo, descricao])).rows[0].id as string;
  const cimento = await item('PR1', 'Cimento');
  const bloco = await item('PR2', 'Bloco cerâmico');
  const sol = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', {
    corpo: {
      obraId: obra, data: '2026-11-02', necessidade: null, observacao: null,
      itens: [cimento, bloco].map((obraItemId) => ({ obraItemId, eapNoId: null, quantidade: 10, unidade: null, dataNecessaria: null, observacao: null })),
    },
  });
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  solicitacao = sol.corpo.solicitacao?.id ?? sol.corpo.id;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${solicitacao}/finalizar`)).status, 200);
  fornecedores = [];
  for (const nome of ['Cimenteira PR', 'Olaria PR'])
    fornecedores.push((await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: nome } })).corpo.fornecedor.id as string);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('cotação dividida: o pedido cancelado volta mesmo com o outro pedido ativo', { skip: semBanco }, async () => {
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: solicitacao, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: fornecedores } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  // Cada fornecedor ganha um item: o primeiro é mais barato no item 1, o segundo no item 2.
  for (const [k, f] of det.fornecedores.entries()) {
    const precos = det.itens.map((it: { id: string }, n: number) => ({ itemId: it.id, precoUnitario: n === k ? 10 : 20, unidade: null }));
    const r = await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${f.id}`, { corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
  }
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/vencedores`, { corpo: { menorPreco: true } })).status, 200);
  const concluir = await ctx.pedir('dono', 'POST', `/api/sup/cotacoes/${cotacao}/concluir`);
  assert.equal(concluir.status, 200, JSON.stringify(concluir.corpo));
  const pedidos = (await ctx.banco.query('SELECT id FROM pedidos_compra WHERE cotacao_id = $1 ORDER BY numero', [cotacao])).rows as { id: string }[];
  assert.equal(pedidos.length, 2, 'um pedido por fornecedor');

  const cancelar = await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${pedidos[0].id}/cancelar`, { corpo: { motivo: 'Fornecedor sem prazo' } });
  assert.equal(cancelar.status, 200, JSON.stringify(cancelar.corpo));
  const reabrir = await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${pedidos[0].id}/reabrir`);
  assert.equal(reabrir.status, 200, JSON.stringify(reabrir.corpo));
  assert.equal(reabrir.corpo.pedido.status, 'rascunho');
});

test('pedido ativo com os mesmos itens impede a reabertura', { skip: semBanco }, async () => {
  const pedido = (await ctx.banco.query('SELECT id FROM pedidos_compra WHERE solicitacao_id = $1 ORDER BY numero LIMIT 1', [solicitacao])).rows[0].id as string;
  // Copia o pedido como se a compra tivesse sido refeita com os mesmos itens.
  const copia = (
    await ctx.banco.query(
      `INSERT INTO pedidos_compra SELECT (jsonb_populate_record(null::pedidos_compra, to_jsonb(p) || jsonb_build_object('id', gen_random_uuid(), 'numero', p.numero + 100, 'status', 'rascunho'))).* FROM pedidos_compra p WHERE p.id = $1 RETURNING id`,
      [pedido],
    )
  ).rows[0].id as string;
  await ctx.banco.query(
    `INSERT INTO pedidos_itens (empresa_id, pedido_id, cotacao_item_id, insumo_id, descricao, unidade, quantidade, preco_unitario_centavos)
     SELECT empresa_id, $2, cotacao_item_id, insumo_id, descricao, unidade, quantidade, preco_unitario_centavos FROM pedidos_itens WHERE pedido_id = $1`,
    [pedido, copia],
  );
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${pedido}/cancelar`, { corpo: { motivo: 'Refeito' } })).status, 200);
  const r = await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${pedido}/reabrir`);
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /mesmos itens/);
});
