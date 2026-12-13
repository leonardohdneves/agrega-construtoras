// "Esqueci a senha": código por e-mail, uso único, limite de tentativas e fim das sessões antigas.
// Rode com `npm run test:banco -w apps/api`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_esqueci_senha');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const sha = (c: string) => createHash('sha256').update(c).digest('hex');
const post = (url: string, payload: object) => ctx.app.inject({ method: 'POST', url, payload });

async function emailDoDono() {
  return (await ctx.banco.query('SELECT id, email FROM usuarios WHERE id = $1', [ctx.usuarios.a.dono.id])).rows[0] as { id: string; email: string };
}
async function darCodigo(usuarioId: string, codigo: string, minutos = 15) {
  await ctx.banco.query('UPDATE redefinicoes_senha SET usado_em = now() WHERE usuario_id = $1 AND usado_em IS NULL', [usuarioId]);
  await ctx.banco.query(`INSERT INTO redefinicoes_senha (usuario_id, codigo_hash, expira_em) VALUES ($1, $2, now() + make_interval(mins => $3))`, [usuarioId, sha(codigo), minutos]);
}

test('pedir código responde igual para e-mail que não existe', { skip: semBanco }, async () => {
  const dono = await emailDoDono();
  const a = await post('/api/auth/esqueci', { email: dono.email });
  const b = await post('/api/auth/esqueci', { email: 'ninguem@nao-existe.com' });
  assert.equal(a.statusCode, 200);
  assert.equal(b.statusCode, 200);
  assert.equal(a.body, b.body);
  const n = (await ctx.banco.query('SELECT count(*)::int AS n FROM redefinicoes_senha')).rows[0].n;
  assert.equal(n, 1);
});

test('código errado 5 vezes bloqueia o código; o certo depois também falha', { skip: semBanco }, async () => {
  const dono = await emailDoDono();
  await darCodigo(dono.id, '111111');
  for (let i = 0; i < 5; i++) assert.equal((await post('/api/auth/redefinir', { email: dono.email, codigo: '000000', novaSenha: 'NovaSenha123' })).statusCode, 400);
  assert.equal((await post('/api/auth/redefinir', { email: dono.email, codigo: '111111', novaSenha: 'NovaSenha123' })).statusCode, 400);
});

test('código vencido não vale', { skip: semBanco }, async () => {
  const dono = await emailDoDono();
  await darCodigo(dono.id, '222222', -1);
  assert.equal((await post('/api/auth/redefinir', { email: dono.email, codigo: '222222', novaSenha: 'NovaSenha123' })).statusCode, 400);
});

test('código certo troca a senha, vale uma vez só e encerra a sessão antiga', { skip: semBanco }, async () => {
  const dono = await emailDoDono();
  assert.equal((await ctx.pedir('dono', 'GET', '/api/auth/eu')).status, 200);
  await darCodigo(dono.id, '333333');
  const r = await post('/api/auth/redefinir', { email: dono.email, codigo: '333333', novaSenha: 'NovaSenha123' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await post('/api/auth/redefinir', { email: dono.email, codigo: '333333', novaSenha: 'OutraSenha123' })).statusCode, 400);
  assert.equal((await ctx.pedir('dono', 'GET', '/api/auth/eu')).status, 401);
  assert.equal((await post('/api/auth/entrar', { email: dono.email, senha: 'NovaSenha123' })).statusCode, 200);
});
