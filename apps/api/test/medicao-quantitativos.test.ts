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
