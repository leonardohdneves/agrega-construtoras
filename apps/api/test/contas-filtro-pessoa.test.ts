// Contas a pagar e a receber: filtro por fornecedor (a pagar) ou cliente (a receber).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let plano = '';
let planoReceita = '';

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_contas_filtro_pessoa');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  plano = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  planoReceita = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'receita' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('o filtro por fornecedor traz só as parcelas dele e a lista de opções mostra quem tem conta', { skip: semBanco }, async () => {
  const f1 = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Aço Filtro' } })).corpo.fornecedor.id;
  const f2 = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Brita Filtro' } })).corpo.fornecedor.id;
  await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Sem conta Filtro' } });
  const lancar = async (descricao: string, valor: number, fornecedorId: string | null) => {
    const r = await ctx.pedir('dono', 'POST', '/api/fin/lancamentos', { corpo: { tipo: 'despesa', competencia: '2026-11-10', descricao, valorTotal: valor, fornecedorId, apropriacoes: [{ planoContaId: plano }], parcelas: [{ vencimento: '2027-02-10', valor }] } });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
  };
  await lancar('Aço 1', 100, f1);
  await lancar('Aço 2', 50, f1);
  await lancar('Brita 1', 30, f2);
  await lancar('Sem fornecedor', 5, null);

  const todas = (await ctx.pedir('dono', 'GET', '/api/fin/parcelas?tipo=despesa&situacao=abertas')).corpo;
  assert.equal(todas.parcelas.length, 4);
  assert.deepEqual(todas.pessoas.map((x: { nome: string }) => x.nome), ['Aço Filtro', 'Brita Filtro']);

  const so = (await ctx.pedir('dono', 'GET', `/api/fin/parcelas?tipo=despesa&situacao=abertas&pessoaId=${f1}`)).corpo;
  assert.deepEqual(so.parcelas.map((p: { descricao: string }) => p.descricao).sort(), ['Aço 1', 'Aço 2']);
  assert.equal(so.total, 150);
  // As opções continuam mostrando todos, para dar para trocar de fornecedor sem limpar o filtro.
  assert.equal(so.pessoas.length, 2);

  assert.equal((await ctx.pedir('dono', 'GET', '/api/fin/parcelas?tipo=despesa&pessoaId=nao-e-id')).status, 400);
});

test('o filtro a receber usa o cliente, não o fornecedor', { skip: semBanco }, async () => {
  const c1 = (await ctx.pedir('dono', 'POST', '/api/adm/clientes', { corpo: { razaoSocial: 'Cliente Filtro' } })).corpo.cliente.id;
  const r = await ctx.pedir('dono', 'POST', '/api/fin/lancamentos', { corpo: { tipo: 'receita', competencia: '2026-11-10', descricao: 'Venda filtro', valorTotal: 70, clienteId: c1, apropriacoes: [{ planoContaId: planoReceita }], parcelas: [{ vencimento: '2027-02-10', valor: 70 }] } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const com = (await ctx.pedir('dono', 'GET', `/api/fin/parcelas?tipo=receita&situacao=abertas&pessoaId=${c1}`)).corpo;
  assert.deepEqual(com.parcelas.map((p: { descricao: string }) => p.descricao), ['Venda filtro']);
  assert.deepEqual(com.pessoas.map((x: { nome: string }) => x.nome), ['Cliente Filtro']);
  // Um id de cliente não casa com a coluna de fornecedor na aba a pagar.
  assert.equal((await ctx.pedir('dono', 'GET', `/api/fin/parcelas?tipo=despesa&situacao=abertas&pessoaId=${c1}`)).corpo.parcelas.length, 0);
});
