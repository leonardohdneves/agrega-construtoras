// Primeiro acesso do desenvolvedor (DEV_EMAIL): link de uso único que cria a senha de um login preso à empresa de teste.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { primeiroAcessoDoDev } from '../src/lib/primeiro-acesso.ts';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

const DEV = 'dev@exemplo.test';
const SENHA = 'Senha-de-teste-123';
let ctx: ContextoTeste;
before(async () => {
  if (!semBanco) ctx = await prepararAppTeste('teste_primeiro_acesso');
});
after(async () => {
  if (ctx) await ctx.fechar();
});
const token = (link: string | null) => link!.split('/convite/')[1]!;
const aceitar = (t: string, senha = SENHA) => ctx.app.inject({ method: 'POST', url: `/api/auth/convite/${t}/aceitar`, payload: { senha } });

test('sem DEV_EMAIL nada acontece; e-mail que já tem conta não ganha link nem muda', { skip: semBanco }, async () => {
  assert.equal(await primeiroAcessoDoDev(ctx.banco as never, '', () => {}), null);
  assert.equal((await ctx.banco.query('SELECT count(*)::int AS n FROM empresas WHERE ambiente_teste')).rows[0].n, 0);
  const antes = (await ctx.banco.query('SELECT * FROM usuarios WHERE id = $1', [ctx.usuarios.a.dono.id])).rows[0];
  const falas: string[] = [];
  assert.equal(await primeiroAcessoDoDev(ctx.banco as never, antes.email.toUpperCase(), (m) => falas.push(m)), null);
  assert.match(falas[0]!, /já tem conta/);
  assert.deepEqual((await ctx.banco.query('SELECT * FROM usuarios WHERE id = $1', [antes.id])).rows[0], antes);
});

test('o link cria a senha, vale depois de um reinício e só uma vez', { skip: semBanco }, async () => {
  const falas: string[] = [];
  const primeiro = token(await primeiroAcessoDoDev(ctx.banco as never, ` ${DEV.toUpperCase()} `, (m) => falas.push(m)));
  const segundo = token(await primeiroAcessoDoDev(ctx.banco as never, DEV, () => {}));
  assert.ok(falas[0]!.includes(primeiro) && falas[0]!.includes('14 dias'));
  assert.equal((await ctx.banco.query('SELECT count(*)::int AS n FROM usuarios WHERE email = $1', [DEV])).rows[0].n, 1);
  assert.equal((await ctx.banco.query("SELECT count(*)::int AS n FROM convites_usuario WHERE token_hash LIKE '%' || $1 || '%'", [primeiro])).rows[0].n, 0, 'no banco, só o hash');

  const r = await aceitar(primeiro);
  assert.equal(r.statusCode, 200, r.body);
  // Senha criada: nem o mesmo link nem o do outro reinício trocam a senha.
  for (const t of [primeiro, segundo]) assert.equal((await aceitar(t, 'Outra-senha-1234')).statusCode, 404);
  assert.equal(await primeiroAcessoDoDev(ctx.banco as never, DEV, () => {}), null, 'com a senha criada, não nasce link novo');

  const cookie = r.cookies[0]!;
  const get = (url: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie: `${cookie.name}=${cookie.value}` } });
  const eu = (await get('/api/auth/eu')).json();
  const e = (await ctx.banco.query('SELECT id FROM empresas WHERE ambiente_teste')).rows[0];
  assert.equal(eu.usuario.perfil, 'dono');
  assert.equal(eu.empresa.id, e.id);
  assert.equal(eu.cobranca, null);
  for (const url of ['/api/admin/empresas', '/api/ambiente-teste']) assert.equal((await get(url)).statusCode, 403, url);
  assert.equal((await ctx.banco.query("SELECT count(*)::int AS n FROM auditoria WHERE empresa_id = $1 AND acao = 'criar'", [e.id])).rows[0].n >= 2, true, 'fica no registro');
});

test('o administrador do sistema entra na mesma empresa de teste', { skip: semBanco }, async () => {
  assert.equal((await ctx.pedir('admin_sistema', 'POST', '/api/ambiente-teste/entrar')).status, 200);
  assert.equal((await ctx.banco.query('SELECT count(*)::int AS n FROM empresas WHERE ambiente_teste')).rows[0].n, 1);
});
