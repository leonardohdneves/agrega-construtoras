// Usuário somente leitura: o gestor marca no cadastro, e o servidor recusa tudo o que altera dados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_somente_leitura');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const marcar = (perfil: 'comprador' | 'dono', somenteLeitura: boolean, por: 'dono' | 'gestor' = 'dono') =>
  ctx.pedir(por, 'PATCH', `/api/usuarios/${perfil === 'dono' ? ctx.usuarios.a.dono.id : ctx.usuarios.a.comprador.id}`, { corpo: { somenteLeitura } });

test('o gestor marca o usuário como leitor: ele consulta, mas não grava', { skip: semBanco }, async () => {
  const antes = await ctx.pedir('comprador', 'POST', '/api/sup/fornecedores-teste-leitor', { corpo: {} });
  assert.notEqual(antes.status, 403, 'antes de marcar, a guarda não barra');
  const r = await marcar('comprador', true, 'gestor');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.usuario.somenteLeitura, true);
  assert.equal(r.corpo.usuario.administrador, false);
  assert.equal((await ctx.pedir('comprador', 'GET', '/api/sup/solicitacoes')).status, 200);
  const grava = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: { tipo: 'servico' } });
  assert.equal(grava.status, 403);
  assert.deepEqual({ somenteLeitura: grava.corpo.somenteLeitura }, { somenteLeitura: true });
  const eu = await ctx.pedir('comprador', 'GET', '/api/auth/eu');
  assert.equal(eu.corpo.usuario.somenteLeitura, true);
  const volta = await marcar('comprador', false);
  assert.equal(volta.corpo.usuario.somenteLeitura, false);
  assert.notEqual((await ctx.pedir('comprador', 'POST', '/api/sup/fornecedores-teste-leitor', { corpo: {} })).status, 403);
});

test('o dono não pode ser leitor, e ninguém muda a própria marca', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'POST', '/api/usuarios', { corpo: { nome: 'Dono leitor', email: 'dono-leitor@a.teste', senha: 'Senha-forte-123', perfil: 'dono', somenteLeitura: true } });
  assert.equal(r.status, 400);
  const eu = await ctx.pedir('dono', 'PATCH', `/api/usuarios/${ctx.usuarios.a.dono.id}`, { corpo: { somenteLeitura: true } });
  assert.equal(eu.status, 400);
  const novo = await ctx.pedir('dono', 'POST', '/api/usuarios', { corpo: { nome: 'Leitor novo', email: 'leitor-novo@a.teste', senha: 'Senha-forte-123', perfil: 'comprador', administrador: true, somenteLeitura: true } });
  assert.equal(novo.status, 201, JSON.stringify(novo.corpo));
  assert.equal(novo.corpo.usuario.somenteLeitura, true);
  assert.equal(novo.corpo.usuario.administrador, false, 'leitor não administra');
});
