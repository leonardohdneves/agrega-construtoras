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
