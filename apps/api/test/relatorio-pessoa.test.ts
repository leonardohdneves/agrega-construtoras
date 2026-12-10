// Relatório por fornecedor/cliente: os lançamentos que formam cada total.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let plano = '';
let fornecedor = '';

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_relatorio_pessoa');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  plano = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Drill Relatório' } })).corpo.fornecedor.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

async function lancar(descricao: string, valor: number, fornecedorId: string | null) {
  const r = await ctx.pedir('dono', 'POST', '/api/fin/lancamentos', { corpo: { tipo: 'despesa', competencia: '2026-11-10', descricao, valorTotal: valor, fornecedorId, apropriacoes: [{ planoContaId: plano }], parcelas: [{ vencimento: '2026-12-10', valor }] } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo.lancamento.id as string;
}

test('a lista da pessoa fecha com o total do relatório, inclusive em "Não informado"', { skip: semBanco }, async () => {
  await lancar('Medição 1', 1000, fornecedor);
  await lancar('Medição 2', 250.5, fornecedor);
  await lancar('Sem fornecedor', 80, null);
  const q = 'de=2026-11&ate=2026-11';
  const rel = (await ctx.pedir('dono', 'GET', `/api/rel/financeiro?${q}`)).corpo.porPessoa as { tipo: string; nome: string; valor: number; lancamentos: number }[];
  for (const nome of ['Drill Relatório', 'Não informado']) {
    const linha = rel.find((p) => p.tipo === 'despesa' && p.nome === nome)!;
    const det = (await ctx.pedir('dono', 'GET', `/api/rel/financeiro/pessoa?${q}&tipo=despesa&nome=${encodeURIComponent(nome)}`)).corpo;
    assert.equal(det.temMais, false);
    assert.equal(det.lancamentos.length, linha.lancamentos, nome);
    assert.equal(Math.round(det.lancamentos.reduce((s: number, l: { valor: number }) => s + l.valor * 100, 0)), Math.round(linha.valor * 100), nome);
  }
  const drill = (await ctx.pedir('dono', 'GET', `/api/rel/financeiro/pessoa?${q}&tipo=despesa&nome=${encodeURIComponent('Drill Relatório')}`)).corpo.lancamentos;
  assert.deepEqual(drill.map((l: { descricao: string }) => l.descricao).sort(), ['Medição 1', 'Medição 2']);
  assert.equal(drill[0].situacao, 'aberta');
  // Outro período: nada.
  const vazio = (await ctx.pedir('dono', 'GET', `/api/rel/financeiro/pessoa?de=2026-01&ate=2026-01&tipo=despesa&nome=${encodeURIComponent('Drill Relatório')}`)).corpo;
  assert.equal(vazio.lancamentos.length, 0);
  // Só dono/gestor/financeiro: comprador não vê o relatório.
  assert.equal((await ctx.pedir('comprador', 'GET', `/api/rel/financeiro/pessoa?${q}&tipo=despesa&nome=x`)).status, 403);
});
