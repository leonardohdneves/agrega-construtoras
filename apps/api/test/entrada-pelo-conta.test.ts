// Entrada direta pelo Agrega Conta: código de uso único, Suporte Agrega escondido e fora do limite, entrada como dono.
// Rode com `npm run test:banco -w apps/api`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { liberarLogin, prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';
import { COOKIE_SESSAO } from '../src/sessao.ts';

const CHAVE = 'chave-de-teste-do-conta-0123456789';
let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  process.env.CONTA_APP_KEY = CHAVE;
  ctx = await prepararAppTeste('teste_entrada_conta');
});
after(async () => {
  delete process.env.CONTA_APP_KEY;
  if (ctx) await ctx.fechar();
});

const pedirEntrada = (corpo: object, chave: string | null = CHAVE) =>
  ctx.app.inject({ method: 'POST', url: '/api/conta/entrar', headers: chave ? { 'x-app-key': chave } : {}, payload: corpo });
const cookieDe = (r: { cookies: { name: string; value: string }[] }) => r.cookies.find((c) => c.name === COOKIE_SESSAO)?.value;

test('entrar exige a chave do Conta', { skip: semBanco }, async () => {
  assert.equal((await pedirEntrada({ ref: ctx.empresas.a, como: 'suporte' }, null)).statusCode, 401);
});

test('Suporte Agrega entra uma vez só, some das listas e não conta no limite', { skip: semBanco }, async () => {
  const r = await pedirEntrada({ ref: ctx.empresas.a, como: 'suporte' });
  assert.equal(r.statusCode, 200, r.body);
  const { caminho } = r.json();
  assert.match(caminho, /^\/api\/auth\/conta\?c=/);
  const entrou = await ctx.app.inject({ method: 'GET', url: caminho });
  assert.equal(entrou.statusCode, 302);
  assert.equal(entrou.headers.location, '/');
  const sessao = cookieDe(entrou);
  assert.ok(sessao);
  const eu = await ctx.app.inject({ method: 'GET', url: '/api/auth/eu', headers: { cookie: `${COOKIE_SESSAO}=${sessao}` } });
  assert.equal(eu.statusCode, 200, eu.body);
  assert.equal(eu.json().usuario.nome, 'Suporte Agrega');
  assert.equal(eu.json().termosPendente, false);
  // o mesmo link não serve de novo
  assert.equal((await ctx.app.inject({ method: 'GET', url: caminho })).statusCode, 410);
  // escondido da lista de usuários da empresa e fora da contagem enviada ao Conta
  const lista = await ctx.pedir('dono', 'GET', '/api/usuarios');
  assert.ok(!JSON.stringify(lista.corpo).includes('Suporte Agrega'));
  const det = await ctx.app.inject({ method: 'GET', url: '/api/conta/empresas?detalhe=1', headers: { 'x-app-key': CHAVE } });
  const a = det.json().find((e: { id: string }) => e.id === ctx.empresas.a);
  assert.notEqual(a.donoNome, 'Suporte Agrega');
  // uma segunda entrada reaproveita o mesmo usuário
  await pedirEntrada({ ref: ctx.empresas.a, como: 'suporte' });
  const n = (await ctx.banco.query('SELECT count(*)::int AS n FROM usuarios WHERE empresa_id = $1 AND suporte_agrega', [ctx.empresas.a])).rows[0].n;
  assert.equal(n, 1);
  // não entra por senha nem pede código de redefinição
  const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email: `suporte+${ctx.empresas.a}@agregaerp.com.br`, senha: '!' } });
  assert.equal(login.statusCode, 401);
});

test('entrar como dono usa o dono da empresa', { skip: semBanco }, async () => {
  await liberarLogin(ctx.banco, ctx.usuarios.b.dono.id);
  const r = await pedirEntrada({ ref: ctx.empresas.b, como: 'dono', email: 'dono@b.teste' });
  const entrou = await ctx.app.inject({ method: 'GET', url: r.json().caminho });
  const eu = await ctx.app.inject({ method: 'GET', url: '/api/auth/eu', headers: { cookie: `${COOKIE_SESSAO}=${cookieDe(entrou)}` } });
  assert.equal(eu.json().usuario.id, ctx.usuarios.b.dono.id);
});

test('código vencido não entra', { skip: semBanco }, async () => {
  const r = await pedirEntrada({ ref: ctx.empresas.a, como: 'dono' });
  await ctx.banco.query("UPDATE entradas_conta SET expira_em = now() - interval '1 second' WHERE usado_em IS NULL");
  assert.equal((await ctx.app.inject({ method: 'GET', url: r.json().caminho })).statusCode, 410);
});
