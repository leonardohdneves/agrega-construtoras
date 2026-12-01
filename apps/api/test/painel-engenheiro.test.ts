// Painel do engenheiro: só o que ele mesmo solicitou; a rota é dele.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_painel_eng');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('traz só as solicitações do próprio engenheiro', { skip: semBanco }, async () => {
  const inserir = (numero: number, usuario: string) =>
    ctx.banco.query('INSERT INTO solicitacoes_compra (empresa_id, numero, data, solicitante_id) VALUES ($1, $2, current_date, $3)', [ctx.empresas.a, numero, usuario]);
  await inserir(1, ctx.usuarios.a.engenheiro_obra.id);
  await inserir(2, ctx.usuarios.a.dono.id);
  const r = await ctx.pedir('engenheiro_obra', 'GET', '/api/eng/meu-resumo');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.solicitacoes.map((s: { numero: number }) => s.numero), [1]);
  assert.deepEqual(r.corpo.contratos, []);
  assert.equal((await ctx.pedir('comprador', 'GET', '/api/eng/meu-resumo')).status, 403);
});
