// Nota ligada a contrato: só um dos dois gera a conta a pagar.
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
  ctx = await prepararAppTeste('teste_nota_contrato');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  plano = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra' } })).corpo.obra.id;
  centro = (await ctx.banco.query('SELECT centro_custo_id AS c FROM obras WHERE id = $1', [obra])).rows[0].c;
  fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Blocos Norte' } })).corpo.fornecedor.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

async function contrato() {
  const r = await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId: fornecedor, objeto: 'Blocos', tipo: 'itens', inicio: hoje, planoContaId: plano, centroCustoId: centro, itens: [{ descricao: 'Bloco cerâmico', unidade: 'un', quantidade: 1000, precoUnitario: 2 }] } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [r.corpo.contrato.id]);
  return r.corpo.contrato;
}
async function nota(numero: string) {
  const r = await ctx.pedir('dono', 'POST', '/api/fin/notas', { corpo: { numero, dataEmissao: hoje, fornecedorId: fornecedor, itens: [{ descricao: 'Bloco cerâmico', unidade: 'un', quantidade: 600, valor: 1200, planoContaId: plano, centroCustoId: centro }] } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo.nota.id as string;
}
const confirmar = (id: string, extra: Record<string, unknown> = {}) => ctx.pedir('dono', 'POST', `/api/fin/notas/${id}/confirmar`, { corpo: { vencimento: '2027-01-10', confirmarFaturamento: true, faturamentoJustificativa: 'teste automatizado', ...extra } });
const contas = async () => Number((await ctx.banco.query("SELECT count(*) AS n FROM lancamentos WHERE empresa_id = $1 AND tipo = 'despesa' AND status <> 'cancelado'", [ctx.empresas.a])).rows[0].n);

test('fornecimento: a nota paga e vira medição; sem autorização; reabrir desfaz', { skip: semBanco }, async () => {
  const k = await contrato();
  const id = await nota('1');
  const solta = await confirmar(id);
  assert.deepEqual([solta.status, solta.corpo.codigo], [409, 'tem_contrato'], JSON.stringify(solta.corpo));

  const cand = (await ctx.pedir('dono', 'GET', `/api/fin/notas/${id}/contratos`)).corpo.contratos;
  assert.equal(cand[0].itens[0].sugestao, 600);
  const liga = await ctx.pedir('dono', 'PUT', `/api/fin/notas/${id}/contrato`, { corpo: { contratoId: k.id, pagamento: 'nota', itens: [{ contratoItemId: k.itens[0].id, quantidade: 600 }] } });
  assert.equal(liga.status, 200, JSON.stringify(liga.corpo));
  assert.equal((await confirmar(id)).status, 200);
  assert.equal(await contas(), 1);

  const det = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato;
  assert.deepEqual([det.itens[0].medido, det.resumo.medido, det.resumo.medicoesSemAutorizacao, det.medicoes[0].notaId], [600, 1200, 0, id]);
  const mid = det.medicoes[0].id;
  assert.equal((await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10' } })).status, 409);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/cancelar`)).status, 409);

  assert.equal((await ctx.pedir('dono', 'POST', `/api/fin/notas/${id}/reabrir`)).status, 200);
  const depois = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato;
  assert.deepEqual([depois.itens[0].medido, await contas()], [0, 0]);
  await ctx.banco.query("UPDATE contratos SET status = 'encerrado' WHERE id = $1", [k.id]);
});

test('serviço: a autorização paga e a nota só é anexada', { skip: semBanco }, async () => {
  const k = await contrato();
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 600 }] } });
  const mid = m.corpo.medicao.id;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/enviar-aprovacao`);
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);
  const a = (await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10' } })).corpo.autorizacao;
  await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${a.id}/aprovar`);
  const antes = await contas();

  const id = await nota('2');
  const outro = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Outro Fornecedor' } })).corpo.fornecedor.id;
  await ctx.pedir('dono', 'PUT', `/api/fin/notas/${id}/contrato`, { corpo: { contratoId: k.id } });
  const trocada = await ctx.pedir('dono', 'PATCH', `/api/fin/notas/${id}`, { corpo: { fornecedorId: outro } });
  assert.equal(trocada.corpo.nota.contrato, null, 'trocar o fornecedor tira o contrato');
  await ctx.pedir('dono', 'PATCH', `/api/fin/notas/${id}`, { corpo: { fornecedorId: fornecedor } });
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/fin/notas/${id}/contrato`, { corpo: { contratoId: k.id, pagamento: 'autorizacao' } })).status, 200);
  assert.equal((await confirmar(id)).status, 409, 'sem escolher a autorização');
  await ctx.pedir('dono', 'PUT', `/api/fin/notas/${id}/contrato`, { corpo: { contratoId: k.id, pagamento: 'autorizacao', autorizacaoId: a.id } });
  const ok = await confirmar(id);
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  assert.equal(await contas(), antes, 'não gera conta nova');

  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${a.id}/cancelar`)).status, 409);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/fin/notas/${id}/reabrir`)).status, 200);
  assert.equal(await contas(), antes, 'reabrir a nota não cancela a conta da autorização');
});
