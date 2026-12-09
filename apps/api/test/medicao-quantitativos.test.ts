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
