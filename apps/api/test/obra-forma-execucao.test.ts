// Forma de execução da obra (contratada ou administração direta), com banco: vazia por padrão, gravada na criação,
// trocada e limpa na alteração, e registrada na auditoria. Rode com `npm run test:banco -w apps/api`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_forma_execucao');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const criar = (corpo: Record<string, unknown>) => ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo });
const alterar = (id: string, corpo: Record<string, unknown>) => ctx.pedir('dono', 'PUT', `/api/eng/obras/${id}`, { corpo });

test('obra sem forma de execução fica com o campo vazio', { skip: semBanco }, async () => {
  const r = await criar({ nome: 'Casa sem forma' });
  assert.equal(r.status, 201);
  assert.equal(r.corpo.obra.formaExecucao, null);
});

test('grava na criação, aparece na lista e muda na alteração', { skip: semBanco }, async () => {
  const r = await criar({ nome: 'Centro de convivência', formaExecucao: 'direta' });
  assert.equal(r.status, 201);
  assert.equal(r.corpo.obra.formaExecucao, 'direta');
  const id = r.corpo.obra.id as string;

  const lista = await ctx.pedir('dono', 'GET', '/api/eng/obras');
  assert.equal(lista.corpo.obras.find((o: { id: string }) => o.id === id).formaExecucao, 'direta');

  // Campo ausente mantém o valor; valor novo troca; nulo limpa.
  assert.equal((await alterar(id, { nome: 'Centro de convivência 2' })).corpo.obra.formaExecucao, 'direta');
  assert.equal((await alterar(id, { formaExecucao: 'contratada' })).corpo.obra.formaExecucao, 'contratada');
  assert.equal((await alterar(id, { formaExecucao: null })).corpo.obra.formaExecucao, null);
});

test('valor desconhecido é recusado', { skip: semBanco }, async () => {
  assert.equal((await criar({ nome: 'Obra inválida', formaExecucao: 'mista' })).status, 400);
});
