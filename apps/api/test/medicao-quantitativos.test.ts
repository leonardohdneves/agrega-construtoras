// Medição por quantitativos também no contrato de valor global com planilha.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let base: Record<string, unknown>;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_medicao_quantitativos');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  const plano = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  const fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Empreiteira' } })).corpo.fornecedor.id;
  base = { fornecedorId: fornecedor, objeto: 'Paredes', tipo: 'global', valorGlobal: 1000, inicio: '2026-12-01', planoContaId: plano };
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const planilha = [{ descricao: 'Alvenaria', unidade: 'm2', quantidade: 100, precoUnitario: 8 }, { descricao: 'Chapisco', unidade: 'm2', quantidade: 100, precoUnitario: 2 }];

test('contrato global com planilha mede por quantitativos e por valor, dentro do mesmo saldo', { skip: semBanco }, async () => {
  const k = (await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { ...base, itens: planilha } })).corpo.contrato;
  assert.equal(k.itens.length, 2);
  assert.equal(k.resumo.valorContrato, 1000);
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const medir = (extra: Record<string, unknown>) => ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', ...extra } });

  const q = await medir({ itens: [{ contratoItemId: k.itens[0].id, quantidade: 50 }] });
  assert.equal(q.status, 201, JSON.stringify(q.corpo));
  assert.deepEqual([q.corpo.medicao.valor, q.corpo.medicao.base, q.corpo.medicao.itens.length, q.corpo.medicao.itens[0].atual], [400, 'quantidades', 2, 50]);
  assert.equal((await medir({ itens: [{ contratoItemId: k.itens[0].id, quantidade: 51 }] })).status, 409, 'saldo do item');
  const v = await medir({ valor: 500 });
  assert.equal(v.status, 201, JSON.stringify(v.corpo));
  assert.equal(v.corpo.medicao.itens.length, 0);
  assert.equal((await medir({ itens: [{ contratoItemId: k.itens[1].id, quantidade: 100 }] })).status, 409, 'saldo do valor global');

  // Item medido não sai da planilha, mesmo num contrato global.
  const semItens = await ctx.pedir('dono', 'PUT', `/api/sup/contratos/${k.id}`, { corpo: { ...base, itens: [] } });
  assert.equal(semItens.status, 409, JSON.stringify(semItens.corpo));
});

test('contrato global sem planilha continua por valor ou percentual', { skip: semBanco }, async () => {
  const k = (await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: base })).corpo.contrato;
  assert.equal(k.itens.length, 0);
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const r = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', percentual: 25 } });
  assert.deepEqual([r.status, r.corpo.medicao.valor, r.corpo.medicao.base], [201, 250, 'percentual']);
});

test('valor digitado no item fica exato, mesmo que a quantidade (3 casas) não reproduza o centavo', { skip: semBanco }, async () => {
  const k = (await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { ...base, valorGlobal: 2000000, itens: [{ descricao: 'Contenção', unidade: 'm3', quantidade: 1172.4, precoUnitario: 1105.34 }] } })).corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const medir = (item: Record<string, unknown>) => ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', itens: [{ contratoItemId: k.itens[0].id, ...item }] } });
  // R$ 115.000,00 / 1.105,34 = 104,0397...; com 3 casas (104,040) o valor sairia R$ 114.999,57 (R$ 0,43 a menos por arredondar a quantidade).
  const sem = await medir({ quantidade: 104.04 });
  assert.equal(sem.corpo.medicao.valor, 114999.57);
  const exato = await medir({ quantidade: 104.04, valor: 115000 });
  assert.equal(exato.status, 201, JSON.stringify(exato.corpo));
  assert.equal(exato.corpo.medicao.valor, 115000);
  assert.equal(exato.corpo.medicao.itens[0].valorAtual, 115000);
  // Valor que não bate com a quantidade (adulterado) é ignorado: vale quantidade × preço.
  const falso = await medir({ quantidade: 104.04, valor: 1 });
  assert.equal(falso.corpo.medicao.valor, 114999.57);
});

test('medição lançada segue sozinha para o gestor; editar enquanto aguarda reenvia', { skip: semBanco }, async () => {
  const k = (await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { ...base, valorGlobal: 5000, itens: [{ descricao: 'Reboco', unidade: 'm2', quantidade: 100, precoUnitario: 10 }] } })).corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const corpo = (quantidade: number) => ({ contratoId: k.id, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', itens: [{ contratoItemId: k.itens[0].id, quantidade }] });
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: corpo(10) });
  assert.equal(m.status, 201, JSON.stringify(m.corpo));
  assert.equal(m.corpo.medicao.status, 'aguardando_aprovacao');
  assert.ok(m.corpo.medicao.enviadoAprovacaoEm);
  const ed = await ctx.pedir('dono', 'PUT', `/api/sup/medicoes/${m.corpo.medicao.id}`, { corpo: corpo(20) });
  assert.equal(ed.status, 200, JSON.stringify(ed.corpo));
  assert.deepEqual([ed.corpo.medicao.status, ed.corpo.medicao.valor], ['aguardando_aprovacao', 200]);
  const ap = await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${m.corpo.medicao.id}/aprovar`);
  assert.equal(ap.corpo.medicao.status, 'aprovada');
  // Aprovada, ela é alterada só depois de reaberta: o PUT recusa.
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/sup/medicoes/${m.corpo.medicao.id}`, { corpo: corpo(30) })).status, 409);
});

test('o número da medição conta só as que valem: cancelada e reprovada não ocupam número e as demais se renumeram', { skip: semBanco }, async () => {
  const k = (await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { ...base, valorGlobal: 9000, itens: [{ descricao: 'Pintura', unidade: 'm2', quantidade: 900, precoUnitario: 10 }] } })).corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const lancar = async () => (await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }] } })).corpo.medicao;
  const ordem = async () => (await ctx.banco.query('SELECT sequencia FROM medicoes WHERE contrato_id = $1 ORDER BY numero', [k.id])).rows.map((r) => r.sequencia);
  const a = await lancar();
  const b = await lancar();
  assert.deepEqual([a.sequencia, b.sequencia], [1, 2]);
  // Cancelar a primeira: a segunda passa a ser a 1ª e a cancelada fica sem ordem.
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${a.id}/cancelar`);
  assert.deepEqual(await ordem(), [null, 1]);
  // Reprovada também não ocupa número: a nova medição é a 2ª.
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${b.id}/reprovar`, { corpo: { motivo: 'Quantidade errada' } });
  const c = await lancar();
  assert.equal(c.sequencia, 1);
  // Corrigir a reprovada a traz de volta, na ordem em que foi lançada.
  await ctx.pedir('dono', 'PUT', `/api/sup/medicoes/${b.id}`, { corpo: { contratoId: k.id, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', itens: [{ contratoItemId: k.itens[0].id, quantidade: 5 }] } });
  assert.deepEqual(await ordem(), [null, 1, 2]);
});

test('o financeiro vê a fila de medições aprovadas (sem abrir contratos) e acompanha as etapas até a nota', { skip: semBanco }, async () => {
  const k = (await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { ...base, valorGlobal: 5000, itens: [{ descricao: 'Forro', unidade: 'm2', quantidade: 100, precoUnitario: 10 }] } })).corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  const m = (await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', itens: [{ contratoItemId: k.itens[0].id, quantidade: 30 }] } })).corpo.medicao;
  const fila = async () => (await ctx.pedir('financeiro', 'GET', '/api/fin/medicoes-aprovadas')).corpo.medicoes.find((x: { id: string }) => x.id === m.id);
  // Aguardando o gestor aprovar a medição: ainda não é do financeiro.
  assert.equal(await fila(), undefined);
  const contador = async () => (await ctx.pedir('financeiro', 'GET', '/api/fin/resumo')).corpo.medicoesAprovadas as number;
  const antes = await contador();
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${m.id}/aprovar`);
  const a = await fila();
  assert.deepEqual([a.etapa, a.valor, a.autorizacao], ['pedir_autorizacao', 300, null]);
  assert.equal('retencoes' in a, false);
  // O painel do financeiro conta a mesma fila.
  assert.equal(await contador(), antes + 1);
  // Quem pede a autorização é o financeiro; o gestor decide (alçada da empresa).
  const pedido = await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${m.id}/pedir-autorizacao`, { corpo: { vencimento: '2027-01-10' } });
  assert.equal(pedido.status, 201);
  assert.equal(pedido.corpo.autorizacao.status, 'aguardando_aprovacao');
  const ap = pedido.corpo.autorizacao;
  assert.equal((await fila()).etapa, 'aguardando_gestor');
  // Com a autorização pedida, o que resta não é mais ação do financeiro no painel.
  assert.equal(await contador(), antes);
  // Pedir de novo não duplica.
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${m.id}/pedir-autorizacao`, { corpo: {} })).status, 409);
  // O financeiro não aprova a própria autorização.
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/sup/autorizacoes/${ap.id}/aprovar`)).status, 403);
  await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${ap.id}/aprovar`);
  // Autorizada: ainda sem conta a pagar. Volta a ser do financeiro, que recebe com nota ou sem nota.
  assert.equal((await fila()).etapa, 'aguardando_nota');
  assert.equal(await contador(), antes + 1);
  const contasAntes = Number((await ctx.banco.query("SELECT count(*) AS n FROM lancamentos WHERE empresa_id = $1 AND origem = 'suprimentos'", [ctx.empresas.a])).rows[0].n);
  // Receber sem nota exige o motivo; só o financeiro (e a gestão) faz.
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${m.id}/receber-sem-nota`, { corpo: { motivo: 'a' } })).status, 400);
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/fin/medicoes-aprovadas/${m.id}/receber-sem-nota`, { corpo: { motivo: 'Autônomo, recibo' } })).status, 403);
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${m.id}/receber-sem-nota`, { corpo: { motivo: 'Autônomo, recibo' } })).status, 200);
  assert.equal(await fila(), undefined, 'recebida: sai da fila');
  assert.equal(await contador(), antes);
  const contasDepois = Number((await ctx.banco.query("SELECT count(*) AS n FROM lancamentos WHERE empresa_id = $1 AND origem = 'suprimentos'", [ctx.empresas.a])).rows[0].n);
  assert.equal(contasDepois, contasAntes + 1, 'a conta a pagar nasceu no recebimento (sem impostos neste contrato)');
  assert.match((await ctx.banco.query('SELECT observacao FROM autorizacoes_pagamento WHERE id = $1', [ap.id])).rows[0].observacao, /sem nota: Autônomo, recibo/);
  assert.equal((await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${m.id}/receber-sem-nota`, { corpo: { motivo: 'De novo' } })).status, 409);
  // A fila é só desta tela: o financeiro continua sem abrir as medições e os contratos de Suprimentos.
  assert.equal((await ctx.pedir('financeiro', 'GET', '/api/sup/medicoes')).status, 403);
  assert.equal((await ctx.pedir('financeiro', 'GET', '/api/sup/contratos')).status, 403);
  // Outra empresa não vê.
  assert.equal((await ctx.pedir('financeiro', 'GET', '/api/fin/medicoes-aprovadas', { empresa: 'b' })).corpo.medicoes.some((x: { id: string }) => x.id === m.id), false);
});
