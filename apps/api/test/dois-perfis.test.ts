// Segundo perfil: as permissões se somam; só entre os perfis combináveis.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_dois_perfis');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const patch = (id: string, perfilSecundario: string | null) => ctx.pedir('dono', 'PATCH', `/api/usuarios/${id}`, { corpo: { perfilSecundario } });

test('comprador que acumula financeiro passa a ver o fluxo de caixa e continua comprando', { skip: semBanco }, async () => {
  const id = ctx.usuarios.a.comprador.id;
  const fluxo = async () => (await ctx.pedir('comprador', 'GET', '/api/ger/fluxo')).status;
  assert.equal(await fluxo(), 403);
  const r = await patch(id, 'financeiro');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.usuario.perfilSecundario, 'financeiro');
  assert.ok(r.corpo.usuario.modulosEfetivos.includes('financeiro'));
  assert.ok(r.corpo.usuario.modulosEfetivos.includes('suprimentos'));
  assert.notEqual(await fluxo(), 403);
  assert.equal((await ctx.pedir('comprador', 'GET', '/api/sup/solicitacoes')).status, 200);
  await patch(id, null);
  assert.equal(await fluxo(), 403);
});

test('não acumula com perfil restrito nem repetido', { skip: semBanco }, async () => {
  assert.equal((await patch(ctx.usuarios.a.comprador.id, 'engenheiro_obra')).status, 400);
  assert.equal((await patch(ctx.usuarios.a.comprador.id, 'comprador')).status, 400);
  assert.equal((await patch(ctx.usuarios.a.engenheiro_obra.id, 'comprador')).status, 400);
});
