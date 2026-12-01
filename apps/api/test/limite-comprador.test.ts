// Limite do comprador: aprova até o valor por pedido, respeita o teto do mês e só dono/gestor definem.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let fornecedor: string;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_limite_comprador');
  fornecedor = (await ctx.banco.query(`INSERT INTO fornecedores (empresa_id, razao_social, categoria) VALUES ($1, 'Fornecedor X', 'fornecedor') RETURNING id`, [ctx.empresas.a])).rows[0].id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

let numero = 0;
async function enviar(reais: number) {
  const id = (
    await ctx.banco.query(`INSERT INTO pedidos_compra (empresa_id, numero, data, fornecedor_id, status, total_centavos) VALUES ($1, $2, current_date, $3, 'rascunho', $4) RETURNING id`, [ctx.empresas.a, ++numero, fornecedor, reais * 100])
  ).rows[0].id as string;
  await ctx.banco.query(`INSERT INTO pedidos_itens (empresa_id, pedido_id, descricao, unidade, quantidade, preco_unitario_centavos) VALUES ($1, $2, 'Item', 'un', 1, $3)`, [ctx.empresas.a, id, reais * 100]);
  const r = await ctx.pedir('comprador', 'POST', `/api/sup/pedidos/${id}/enviar-aprovacao`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  return r.corpo.pedido as { status: string; aprovadoPeloLimiteDe: string | null };
}

test('limite por pedido e teto mensal', { skip: semBanco }, async () => {
  assert.equal((await enviar(100)).status, 'aguardando_aprovacao');
  const url = `/api/ger/compradores/${ctx.usuarios.a.comprador.id}`;
  assert.equal((await ctx.pedir('comprador', 'PUT', url, { corpo: { limite: 1000, tetoMensal: null } })).status, 403);
  const r = await ctx.pedir('gestor', 'PUT', url, { corpo: { limite: 1000, tetoMensal: 1500 } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));

  const dentro = await enviar(900);
  assert.equal(dentro.status, 'aprovado');
  assert.ok(dentro.aprovadoPeloLimiteDe);
  assert.equal((await enviar(1200)).status, 'aguardando_aprovacao', 'acima do limite por pedido');
  assert.equal((await enviar(700)).status, 'aguardando_aprovacao', 'estoura o teto do mês');
  assert.equal((await enviar(600)).status, 'aprovado', 'cabe exatamente no teto');

  const lista = (await ctx.pedir('dono', 'GET', '/api/ger/compradores')).corpo;
  assert.equal(lista.compradores.find((c: { id: string }) => c.id === ctx.usuarios.a.comprador.id).usadoNoMes, 1500);
  assert.equal(lista.aprovados.length, 2);
});
