// Conferência nota x pedido: compara o valor líquido (desconto da nota rateado) com o preço líquido do pedido.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { divergenciasPedido } from '../src/rotas/notas.ts';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let nota: string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_nota_liquida');
  const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;
  const forn = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Ferro' } })).corpo.fornecedor.id;
  const pedido = await um(`INSERT INTO pedidos_compra (empresa_id, numero, data, fornecedor_id, status, total_centavos) VALUES ($1, 1, '2026-11-10', $2, 'aprovado', 1690000) RETURNING id`, [ctx.empresas.a, forn]);
  nota = await um(
    `INSERT INTO notas_fiscais (empresa_id, data_emissao, competencia, status, origem, pedido_id, desconto_centavos) VALUES ($1, '2026-11-11', '2026-11-01', 'rascunho', 'manual', $2, 456720) RETURNING id`,
    [ctx.empresas.a, pedido],
  );
  // quantidade, preço líquido do pedido (centavos), valor bruto na nota (centavos): números da NF 172789
  const linhas = [[80, 11376, 1156000], [180, 2968, 678600], [36, 6825, 312120]];
  for (const [k, [qtd, preco, bruto]] of linhas.entries()) {
    const pi = await um(`INSERT INTO pedidos_itens (empresa_id, pedido_id, descricao, unidade, quantidade, preco_unitario_centavos) VALUES ($1, $2, 'Vergalhão', 'BR', $3, $4) RETURNING id`, [ctx.empresas.a, pedido, qtd, preco]);
    await ctx.banco.query(
      `INSERT INTO notas_itens (empresa_id, nota_id, numero_item, descricao, quantidade, valor_produto_centavos, valor_custo_centavos, pedido_item_id, quantidade_pedido) VALUES ($1, $2, $3, 'Vergalhão', $4, $5, $5, $6, $4)`,
      [ctx.empresas.a, nota, k + 1, qtd, bruto, pi],
    );
  }
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('desconto no total da nota não gera divergência quando o líquido bate com o pedido', { skip: semBanco }, async () => {
  assert.deepEqual(await divergenciasPedido(ctx.banco, nota), []);
});

test('preço diferente continua sendo apontado, mostrando bruto e desconto', { skip: semBanco }, async () => {
  await ctx.banco.query('UPDATE notas_itens SET valor_produto_centavos = 1256000 WHERE nota_id = $1 AND numero_item = 1', [nota]);
  const d = await divergenciasPedido(ctx.banco, nota);
  assert.ok(d.some((x) => /Item 1.*líquido: bruto/.test(x)), d.join('\n'));
});
