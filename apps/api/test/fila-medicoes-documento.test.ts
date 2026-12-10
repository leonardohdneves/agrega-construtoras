// Fila "Medições aprovadas" do financeiro: a autorização só autoriza; a conta a pagar nasce no recebimento.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let plano = '';
let centro = '';
let fornecedor = '';
const hoje = '2026-12-08';

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_fila_documento');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  plano = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra' } })).corpo.obra.id;
  centro = (await ctx.banco.query('SELECT centro_custo_id AS c FROM obras WHERE id = $1', [obra])).rows[0].c;
  fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Concreto Fila' } })).corpo.fornecedor.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

async function medicaoAprovada() {
  const c = await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId: fornecedor, objeto: 'Concreto', tipo: 'itens', inicio: hoje, planoContaId: plano, centroCustoId: centro, itens: [{ descricao: 'Concreto', unidade: 'm3', quantidade: 100, precoUnitario: 100 }] } });
  const k = c.corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }] } });
  const mid = m.corpo.medicao.id as string;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/enviar-aprovacao`);
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);
  return mid;
}
const naFila = async (id: string) => !!(await ctx.pedir('financeiro', 'GET', '/api/fin/medicoes-aprovadas')).corpo.medicoes.find((x: { id: string }) => x.id === id);

test('autorizada sem conta fica na fila mesmo com o número da nota digitado; sai quando o financeiro recebe', { skip: semBanco }, async () => {
  const mid = await medicaoAprovada();
  const a = (await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10', documento: 'NFS-e 347' } })).corpo.autorizacao;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${a.id}/aprovar`)).status, 200);
  // Aprovar só autoriza: não nasce conta a pagar.
  assert.equal((await ctx.banco.query('SELECT lancamento_id FROM autorizacoes_pagamento WHERE id = $1', [a.id])).rows[0].lancamento_id, null);
  assert.equal(await naFila(mid), true, 'o número digitado na autorização não substitui o recebimento do financeiro');
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/receber-sem-nota`, { corpo: { motivo: 'Sem nota fiscal' } })).status, 200);
  assert.equal(await naFila(mid), false);
});

test('medição com descontos: o financeiro pede a autorização e a conta nasce pelo líquido', { skip: semBanco }, async () => {
  const c = await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId: fornecedor, objeto: 'Limpeza', tipo: 'itens', inicio: hoje, planoContaId: plano, centroCustoId: centro, retencoes: { caucao: 0, iss: 5, inss: 0, ir: 0, pcc: 0 }, itens: [{ descricao: 'Limpeza', unidade: 'm2', quantidade: 100, precoUnitario: 100 }] } });
  const k = c.corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }], descontos: [{ descricao: 'Adiantamento', valor: 300.25 }] } });
  assert.equal(m.status, 201, JSON.stringify(m.corpo));
  const mid = m.corpo.medicao.id as string;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/enviar-aprovacao`);
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);

  const p = await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/pedir-autorizacao`, { corpo: {} });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  const id = p.corpo.autorizacao.id;
  if (p.corpo.autorizacao.status !== 'aprovada') assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${id}/aprovar`)).status, 200);
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/receber-sem-nota`, { corpo: { motivo: 'Sem nota fiscal' } })).status, 200);
  // 1.000,00 − 5% de ISS − 300,25 de desconto.
  const r = (await ctx.banco.query('SELECT a.descontos_centavos AS d, a.liquido_centavos AS l, x.valor_total_centavos AS conta, i.valor_total_centavos AS impostos FROM autorizacoes_pagamento a JOIN lancamentos x ON x.id = a.lancamento_id JOIN lancamentos i ON i.id = a.lancamento_impostos_id WHERE a.id = $1', [id])).rows[0];
  assert.deepEqual([r.d, r.l, r.conta, r.impostos].map(Number), [30025, 64975, 64975, 5000]);
});

test('desconto com categoria: o serviço entra cheio, a categoria é abatida e o valor a pagar não muda', { skip: semBanco }, async () => {
  const planos = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento AND ativo AND id <> $2 ORDER BY codigo LIMIT 2`, [ctx.empresas.a, plano])).rows.map((x: { id: string }) => x.id);
  const receita = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'receita' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  const k = (await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId: fornecedor, objeto: 'Abatimento', tipo: 'itens', inicio: hoje, planoContaId: plano, centroCustoId: centro, itens: [{ descricao: 'Serviço', unidade: 'm2', quantidade: 100, precoUnitario: 100 }] } })).corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const medir = (descontos: unknown[]) => ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }], descontos } });
  assert.equal((await medir([{ descricao: 'Errado', valor: 10, planoContaId: receita }])).status, 400, 'categoria de receita é recusada');
  const m = await medir([{ descricao: 'Alimentação', valor: 200, planoContaId: planos[0] }, { descricao: 'EPI', valor: 100 }, { descricao: 'Multa', valor: 50 }]);
  assert.equal(m.status, 201, JSON.stringify(m.corpo));
  const mid = m.corpo.medicao.id;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/enviar-aprovacao`);
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);

  // Já aprovada, a categoria ainda pode ser definida.
  const epi = m.corpo.medicao.descontos.find((x: { descricao: string }) => x.descricao === 'EPI').id;
  const rota = `/api/sup/medicoes/${mid}/descontos-categorias`;
  const cat = await ctx.pedir('dono', 'POST', rota, { corpo: { descontos: [{ id: epi, planoContaId: planos[1] }] } });
  assert.equal(cat.status, 200, JSON.stringify(cat.corpo));
  assert.equal(cat.corpo.medicao.descontosCategorizaveis, true);

  const ap = (await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/pedir-autorizacao`, { corpo: {} })).corpo.autorizacao;
  if (ap.status !== 'aprovada') await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${ap.id}/aprovar`);
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/receber-sem-nota`, { corpo: { motivo: 'Sem nota' } })).status, 200);
  const lid = (await ctx.banco.query('SELECT lancamento_id AS l FROM autorizacoes_pagamento WHERE id = $1', [ap.id])).rows[0].l;
  const aprops = async () => Object.fromEntries((await ctx.banco.query('SELECT plano_conta_id AS p, valor_centavos AS v FROM apropriacoes WHERE lancamento_id = $1', [lid])).rows.map((x: { p: string; v: string }) => [x.p, Number(x.v)]));
  // 1.000 medidos − 350 de descontos = 650 a pagar. A multa, sem categoria, só reduz o serviço.
  const esperado = { [plano]: 95000, [planos[0]]: -20000, [planos[1]]: -10000 };
  assert.deepEqual(await aprops(), esperado);
  assert.equal(Number((await ctx.banco.query('SELECT sum(valor_centavos) AS v FROM parcelas WHERE lancamento_id = $1', [lid])).rows[0].v), 65000);
  assert.equal((await ctx.pedir('dono', 'POST', rota, { corpo: { descontos: [{ id: epi, planoContaId: null }] } })).status, 409, 'com a conta gerada não muda mais');

  // Trocar a categoria do contrato não apaga os abatimentos.
  assert.equal((await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato.lancamentosOutraCategoria, 0);

  // O lançamento continua editável com o abatimento; valor negativo em lançamento comum é recusado.
  const l = (await ctx.pedir('dono', 'GET', `/api/fin/lancamentos/${lid}`)).corpo.lancamento;
  const corpo = (x: typeof l, apropriacoes: unknown[]) => ({ tipo: 'despesa', competencia: x.competencia, descricao: x.descricao, documento: x.documento, clienteId: null, fornecedorId: x.fornecedorId, observacoes: x.observacoes, valorTotal: x.valorTotal, apropriacoes, parcelas: [{ vencimento: '2027-03-01', valor: x.valorTotal }] });
  const iguais = l.apropriacoes.map((x: { planoContaId: string; centroCustoId: string; valor: number }) => ({ planoContaId: x.planoContaId, centroCustoId: x.centroCustoId, veiculoId: null, valor: x.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) }));
  const e = await ctx.pedir('dono', 'PUT', `/api/fin/lancamentos/${lid}`, { corpo: corpo(l, iguais) });
  assert.equal(e.status, 200, JSON.stringify(e.corpo));
  assert.deepEqual(await aprops(), esperado);
  const comum = (await ctx.pedir('dono', 'POST', '/api/fin/lancamentos', { corpo: { tipo: 'despesa', competencia: hoje, descricao: 'Comum', valorTotal: 100, apropriacoes: [{ planoContaId: plano }], parcelas: [{ vencimento: '2027-03-01', valor: 100 }] } })).corpo.lancamento;
  const neg = await ctx.pedir('dono', 'PUT', `/api/fin/lancamentos/${comum.id}`, { corpo: corpo(comum, [{ planoContaId: plano, centroCustoId: null, veiculoId: null, valor: 150 }, { planoContaId: planos[0], centroCustoId: null, veiculoId: null, valor: -50 }]) });
  assert.equal(neg.status, 400);
});
