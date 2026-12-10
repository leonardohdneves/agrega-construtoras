// Categoria do contrato aplicada aos lançamentos gerados por ele que ainda têm parcela em aberto.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let planos: string[] = [];
let centro = '';
let fornecedor = '';
const hoje = '2026-12-08';

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_categoria_contrato');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  planos = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento ORDER BY codigo LIMIT 2`, [ctx.empresas.a])).rows.map((r) => r.id as string);
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra' } })).corpo.obra.id;
  centro = (await ctx.banco.query('SELECT centro_custo_id AS c FROM obras WHERE id = $1', [obra])).rows[0].c;
  fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Drill' } })).corpo.fornecedor.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('trocar a categoria do contrato avisa e aplica só aos lançamentos em aberto', { skip: semBanco }, async () => {
  const c = await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId: fornecedor, objeto: 'Contenção', tipo: 'itens', inicio: hoje, planoContaId: planos[0], centroCustoId: centro, itens: [{ descricao: 'Parede', unidade: 'm2', quantidade: 100, precoUnitario: 100 }] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const k = c.corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }] } });
  const mid = m.corpo.medicao.id;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/enviar-aprovacao`);
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);
  const a = (await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10' } })).corpo.autorizacao;
  await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${a.id}/aprovar`);
  await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/receber-sem-nota`, { corpo: { motivo: 'Teste sem nota' } });

  const sem = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato;
  assert.equal(sem.lancamentosOutraCategoria, 0, 'recém-gerado: nada divergente');

  // O contrato é trocado depois da geração do lançamento.
  await ctx.banco.query('UPDATE contratos SET plano_conta_id = $2 WHERE id = $1', [k.id, planos[1]]);
  const dep = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato;
  assert.equal(dep.lancamentosOutraCategoria, 1);

  const r = await ctx.pedir('dono', 'POST', `/api/sup/contratos/${k.id}/aplicar-categoria`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual([r.corpo.aplicados, r.corpo.contrato.lancamentosOutraCategoria], [1, 0]);
  const lid = (await ctx.banco.query('SELECT lancamento_id AS l FROM autorizacoes_pagamento WHERE id = $1', [a.id])).rows[0].l;
  const cats = (await ctx.banco.query('SELECT DISTINCT plano_conta_id AS p FROM apropriacoes WHERE lancamento_id = $1', [lid])).rows.map((x) => x.p);
  assert.deepEqual(cats, [planos[1]]);

  // Parcela paga: o lançamento quitado não muda mais.
  await ctx.banco.query('UPDATE contratos SET plano_conta_id = $2 WHERE id = $1', [k.id, planos[0]]);
  const conta = (await ctx.pedir('dono', 'POST', '/api/fin/contas', { corpo: { nome: 'Caixa', tipo: 'caixa', saldoInicial: 0 } })).corpo.conta.id;
  await ctx.banco.query("UPDATE parcelas SET status = 'paga', data_pagamento = $2, conta_financeira_id = $3, valor_pago_centavos = valor_centavos WHERE lancamento_id = $1", [lid, hoje, conta]);
  const quitado = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato;
  assert.equal(quitado.lancamentosOutraCategoria, 0);
});

test('lançamento de autorização não é cancelado sozinho; a nota regera a conta se ela foi cancelada', { skip: semBanco }, async () => {
  const c = await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId: fornecedor, objeto: 'Outro serviço', tipo: 'itens', inicio: hoje, planoContaId: planos[0], centroCustoId: centro, itens: [{ descricao: 'Serviço', unidade: 'm2', quantidade: 100, precoUnitario: 100 }] } });
  const k = c.corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }] } });
  const mid = m.corpo.medicao.id;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/enviar-aprovacao`);
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);
  const a = (await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10' } })).corpo.autorizacao;
  await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${a.id}/aprovar`);
  await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/receber-sem-nota`, { corpo: { motivo: 'Teste sem nota' } });
  const lid = (await ctx.banco.query('SELECT lancamento_id AS l FROM autorizacoes_pagamento WHERE id = $1', [a.id])).rows[0].l;

  const cancela = await ctx.pedir('dono', 'POST', `/api/fin/lancamentos/${lid}/cancelar`, { corpo: {} });
  assert.equal(cancela.status, 409, JSON.stringify(cancela.corpo));
  assert.match(cancela.corpo.erro ?? cancela.corpo.mensagem ?? JSON.stringify(cancela.corpo), /autorização de pagamento/);

  // Dado já quebrado (lançamento cancelado por baixo): a nota não confirma em silêncio.
  await ctx.banco.query("UPDATE lancamentos SET status = 'cancelado' WHERE id = $1", [lid]);
  const nota = await ctx.pedir('dono', 'POST', '/api/fin/notas', { corpo: { numero: '77', dataEmissao: hoje, fornecedorId: fornecedor, itens: [{ descricao: 'Serviço', unidade: 'un', quantidade: 1, valor: 1000, planoContaId: planos[0], centroCustoId: centro }] } });
  assert.equal(nota.status, 201, JSON.stringify(nota.corpo));
  const nid = nota.corpo.nota.id;
  await ctx.pedir('dono', 'PUT', `/api/fin/notas/${nid}/contrato`, { corpo: { contratoId: k.id, pagamento: 'autorizacao', medicaoId: mid } });
  // Confirmar a nota gera de novo a conta a pagar da autorização (a anterior estava cancelada).
  const conf = await ctx.pedir('dono', 'POST', `/api/fin/notas/${nid}/confirmar`, { corpo: { vencimento: '2027-01-10', confirmarFaturamento: true } });
  assert.equal(conf.status, 200, JSON.stringify(conf.corpo));
  const novo = (await ctx.banco.query('SELECT l.id, l.status FROM autorizacoes_pagamento a JOIN lancamentos l ON l.id = a.lancamento_id WHERE a.id = $1', [a.id])).rows[0];
  assert.notEqual(novo.id, lid);
  assert.equal(novo.status, 'confirmado');
});

test('lançamento gerado com descrição longa (até 300) pode ser editado', { skip: semBanco }, async () => {
  const base = { tipo: 'despesa', competencia: hoje, descricao: 'Curta', valorTotal: 100, parcelas: [{ vencimento: '2027-01-10', valor: 100 }] };
  const c = await ctx.pedir('dono', 'POST', '/api/fin/lancamentos', { corpo: { ...base, apropriacoes: [{ planoContaId: planos[0], centroCustoId: centro }] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const id = c.corpo.lancamento.id;
  const completo = { ...base, documento: null, clienteId: null, fornecedorId: null, observacoes: null, apropriacoes: [{ planoContaId: planos[0], centroCustoId: centro, veiculoId: null }] };
  const ok = await ctx.pedir('dono', 'PUT', `/api/fin/lancamentos/${id}`, { corpo: { ...completo, descricao: 'X'.repeat(280) } });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  const demais = await ctx.pedir('dono', 'PUT', `/api/fin/lancamentos/${id}`, { corpo: { ...completo, descricao: 'Y'.repeat(301) } });
  assert.equal(demais.status, 400);
});

test('contrato alterado depois: recalcula as retenções da autorização e regera as contas a pagar', { skip: semBanco }, async () => {
  const c = await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId: fornecedor, objeto: 'Retenção depois', tipo: 'itens', inicio: hoje, planoContaId: planos[0], centroCustoId: centro, itens: [{ descricao: 'Serviço', unidade: 'm2', quantidade: 100, precoUnitario: 100 }] } });
  const k = c.corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }] } });
  const mid = m.corpo.medicao.id;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/enviar-aprovacao`);
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);
  const a = (await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10' } })).corpo.autorizacao;
  await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${a.id}/aprovar`);
  const lanc = async () => (await ctx.banco.query('SELECT lancamento_id AS l, lancamento_impostos_id AS i, iss_centavos AS iss, liquido_centavos AS liq FROM autorizacoes_pagamento WHERE id = $1', [a.id])).rows[0];
  const valorLanc = async (id: string) => Number((await ctx.banco.query('SELECT valor_total_centavos AS v FROM lancamentos WHERE id = $1', [id])).rows[0].v);
  assert.equal((await lanc()).l, null, 'aprovada: ainda sem conta a pagar');
  assert.equal((await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato.autorizacoesRetencaoDesatualizada.length, 0);

  // O contrato passa a reter 5% de ISS antes do recebimento: só a autorização é recalculada.
  await ctx.banco.query('UPDATE contratos SET iss_pct = 5 WHERE id = $1', [k.id]);
  const aviso = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato.autorizacoesRetencaoDesatualizada;
  assert.deepEqual(aviso.map((x: { liquidoAtual: number; liquidoNovo: number }) => [x.liquidoAtual, x.liquidoNovo]), [[1000, 950]]);
  const r = await ctx.pedir('dono', 'POST', `/api/sup/contratos/${k.id}/recalcular-retencoes`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual([r.corpo.recalculadas, r.corpo.contrato.autorizacoesRetencaoDesatualizada.length], [1, 0]);
  let ap = await lanc();
  assert.deepEqual([Number(ap.iss), Number(ap.liq), ap.l], [5000, 95000, null]);

  // O financeiro recebe: a conta nasce com o líquido e a dos impostos retidos.
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/receber-sem-nota`, { corpo: { motivo: 'Sem nota' } })).status, 200);
  ap = await lanc();
  assert.equal(await valorLanc(ap.l), 95000);
  assert.equal(await valorLanc(ap.i), 5000);

  // Contrato muda de novo depois do recebimento: regera as contas (a antiga é cancelada).
  const antigo = ap.l;
  await ctx.banco.query('UPDATE contratos SET iss_pct = 0 WHERE id = $1', [k.id]);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/contratos/${k.id}/recalcular-retencoes`)).corpo.recalculadas, 1);
  ap = await lanc();
  assert.notEqual(ap.l, antigo);
  assert.equal(await valorLanc(ap.l), 100000);
  assert.equal((await ctx.banco.query('SELECT status FROM lancamentos WHERE id = $1', [antigo])).rows[0].status, 'cancelado');
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/contratos/${k.id}/recalcular-retencoes`)).corpo.recalculadas, 0);
});

test('definir as retenções do contrato recalcula a autorização ainda sem pagamento', { skip: semBanco }, async () => {
  const c = await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId: fornecedor, objeto: 'Sem retenção', tipo: 'itens', inicio: hoje, planoContaId: planos[0], centroCustoId: centro, itens: [{ descricao: 'Serviço', unidade: 'm2', quantidade: 100, precoUnitario: 100 }] } });
  const k = c.corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }] } });
  const mid = m.corpo.medicao.id;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/enviar-aprovacao`);
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);
  const a = (await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10' } })).corpo.autorizacao;
  await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${a.id}/aprovar`);
  const antes = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato;
  assert.deepEqual(antes.autorizacoesSemPagamento.map((x: { bruto: number; liquidoAtual: number }) => [x.bruto, x.liquidoAtual]), [[1000, 1000]]);

  const ruim = await ctx.pedir('dono', 'POST', `/api/sup/contratos/${k.id}/retencoes`, { corpo: { retencoes: { caucao: 0, iss: 50, inss: 0, ir: 0, pcc: 0 } } });
  assert.equal(ruim.status, 400, 'ISS acima de 10% é recusado');
  const r = await ctx.pedir('dono', 'POST', `/api/sup/contratos/${k.id}/retencoes`, { corpo: { retencoes: { caucao: 5, iss: 2, inss: 0, ir: 0, pcc: 0 } } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.recalculadas, 1);
  assert.deepEqual([r.corpo.contrato.retencoes.caucao, r.corpo.contrato.retencoes.iss], [5, 2]);
  const ap = (await ctx.banco.query('SELECT caucao_centavos AS c, iss_centavos AS i, liquido_centavos AS l FROM autorizacoes_pagamento WHERE id = $1', [a.id])).rows[0];
  assert.deepEqual([Number(ap.c), Number(ap.i), Number(ap.l)], [5000, 2000, 93000]);
  // Só dono/gestor mexe nas retenções do contrato.
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/sup/contratos/${k.id}/retencoes`, { corpo: { retencoes: { caucao: 0, iss: 0, inss: 0, ir: 0, pcc: 0 } } })).status, 403);
});

test('lista de contratos: filtra por prestador e devolve as opções da situação', { skip: semBanco }, async () => {
  const novoFornecedor = async (nome: string) => (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: nome } })).corpo.fornecedor.id as string;
  const fa = await novoFornecedor('Prestador Alfa Lista');
  const fb = await novoFornecedor('Prestador Beta Lista');
  const criar = async (fornecedorId: string, objeto: string) => {
    const c = await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId, objeto, tipo: 'itens', inicio: hoje, planoContaId: planos[0], centroCustoId: centro, itens: [{ descricao: 'Serviço', unidade: 'm2', quantidade: 1, precoUnitario: 100 }] } });
    assert.equal(c.status, 201, JSON.stringify(c.corpo));
    return c.corpo.contrato.id as string;
  };
  const a1 = await criar(fa, 'Obra A1');
  const a2 = await criar(fa, 'Obra A2');
  const b1 = await criar(fb, 'Obra B1');

  const todos = (await ctx.pedir('dono', 'GET', '/api/sup/contratos')).corpo;
  assert.ok([a1, a2, b1].every((id) => todos.contratos.some((k: { id: string }) => k.id === id)));
  const nomes = todos.fornecedores.map((x: { nome: string }) => x.nome);
  assert.ok(nomes.includes('Prestador Alfa Lista') && nomes.includes('Prestador Beta Lista'));

  const so = (await ctx.pedir('dono', 'GET', `/api/sup/contratos?fornecedorId=${fa}`)).corpo;
  assert.deepEqual(so.contratos.map((k: { id: string }) => k.id).sort(), [a1, a2].sort());
  // As opções não somem quando um prestador está escolhido.
  assert.ok(so.fornecedores.some((x: { id: string }) => x.id === fb));
  assert.equal((await ctx.pedir('dono', 'GET', '/api/sup/contratos?fornecedorId=nao-e-id')).status, 400);
});
