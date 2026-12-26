// Convite de usuário por e-mail: link único, senha criada pela pessoa, reenvio, cancelamento e expiração.
// Rode com `npm run test:banco -w apps/api`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';
import { SENHA_PENDENTE, criarConvite, emailConvite } from '../src/lib/convite-usuario.ts';
import { configEmail } from '../src/lib/email.ts';

let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_convite_usuario');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const post = (url: string, payload: object) => ctx.app.inject({ method: 'POST', url, payload });
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const novo = (email: string) => ({ nome: 'Pessoa Convidada', email, perfil: 'comprador' });

/** Cria um convite como o dono e devolve um token novo (o do e-mail não é capturável nos testes). */
async function convidar(email: string) {
  const r = await ctx.pedir('dono', 'POST', '/api/usuarios', { corpo: novo(email) });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const id = r.corpo.usuario.id as string;
  const { token } = await criarConviteDireto(id);
  return { id, token, resposta: r.corpo };
}
async function criarConviteDireto(usuarioId: string) {
  const c = await ctx.banco.connect();
  try {
    return await criarConvite(c as never, usuarioId, ctx.usuarios.a.dono.id);
  } finally {
    c.release();
  }
}

test('cadastrar não pede senha: o usuário nasce com convite pendente e não entra com senha nenhuma', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'POST', '/api/usuarios', { corpo: { ...novo('pendente@a.teste'), senha: 'SenhaDigitada#1' } });
  assert.equal(r.status, 201);
  assert.equal(r.corpo.usuario.convitePendente, true);
  const u = (await ctx.banco.query('SELECT senha_hash FROM usuarios WHERE lower(email) = $1', ['pendente@a.teste'])).rows[0];
  assert.equal(u.senha_hash, SENHA_PENDENTE);
  const login = await post('/api/auth/entrar', { email: 'pendente@a.teste', senha: 'SenhaDigitada#1' });
  assert.equal(login.statusCode, 401);
  const lista = await ctx.pedir('dono', 'GET', '/api/usuarios');
  const linha = lista.corpo.usuarios.find((x: any) => x.email === 'pendente@a.teste');
  assert.equal(linha.convitePendente, true);
  assert.equal(linha.conviteVencido, false);
  assert.ok(linha.conviteExpiraEm);
});

test('aceitar: a pessoa cria a senha, entra e o convite não vale mais', { skip: semBanco }, async () => {
  const { token } = await convidar('aceita@a.teste');
  const info = await ctx.app.inject({ method: 'GET', url: `/api/auth/convite/${token}` });
  assert.equal(info.statusCode, 200);
  assert.equal(info.json().convite.email, 'aceita@a.teste');
  assert.equal((await post(`/api/auth/convite/${token}/aceitar`, { senha: 'curta' })).statusCode, 400);
  const ok = await post(`/api/auth/convite/${token}/aceitar`, { senha: 'MinhaSenha#2026' });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.ok(ok.headers['set-cookie']);
  // Aceitar já abre o acesso: de outro navegador, só depois de sair (acesso único por login).
  assert.equal((await post('/api/auth/entrar', { email: 'aceita@a.teste', senha: 'MinhaSenha#2026' })).statusCode, 409);
  await ctx.app.inject({ method: 'POST', url: '/api/auth/sair', headers: { cookie: String(ok.headers['set-cookie']).split(';')[0] } });
  assert.equal((await post('/api/auth/entrar', { email: 'aceita@a.teste', senha: 'MinhaSenha#2026' })).statusCode, 200);
  // Ou derrubando o outro acesso com a senha criada (é o que o botão da tela do convite faz: o link já foi gasto).
  assert.equal((await post('/api/auth/entrar', { email: 'aceita@a.teste', senha: 'MinhaSenha#2026', derrubar: true })).statusCode, 200);
  // Reusar o link não funciona.
  assert.equal((await post(`/api/auth/convite/${token}/aceitar`, { senha: 'OutraSenha#2026', derrubar: true })).statusCode, 404);
  const lista = await ctx.pedir('dono', 'GET', '/api/usuarios');
  assert.equal(lista.corpo.usuarios.find((x: any) => x.email === 'aceita@a.teste').convitePendente, false);
});

test('convite vencido ou inventado é recusado', { skip: semBanco }, async () => {
  const { id, token } = await convidar('vencido@a.teste');
  await ctx.banco.query(`UPDATE convites_usuario SET expira_em = now() - interval '1 minute' WHERE usuario_id = $1`, [id]);
  assert.equal((await ctx.app.inject({ method: 'GET', url: `/api/auth/convite/${token}` })).statusCode, 404);
  assert.equal((await post(`/api/auth/convite/${token}/aceitar`, { senha: 'MinhaSenha#2026' })).statusCode, 404);
  assert.equal((await ctx.app.inject({ method: 'GET', url: '/api/auth/convite/token-que-nao-existe' })).statusCode, 404);
  const lista = await ctx.pedir('dono', 'GET', '/api/usuarios');
  assert.equal(lista.corpo.usuarios.find((x: any) => x.email === 'vencido@a.teste').conviteVencido, true);
});

test('reenviar invalida o link antigo e recomeça o prazo', { skip: semBanco }, async () => {
  const { id, token } = await convidar('reenvia@a.teste');
  await ctx.banco.query(`UPDATE convites_usuario SET expira_em = now() - interval '1 day' WHERE usuario_id = $1`, [id]);
  const r = await ctx.pedir('dono', 'POST', `/api/usuarios/${id}/convite`);
  assert.equal(r.status, 200);
  assert.equal((await ctx.app.inject({ method: 'GET', url: `/api/auth/convite/${token}` })).statusCode, 404);
  const abertos = (await ctx.banco.query(`SELECT count(*)::int AS n FROM convites_usuario WHERE usuario_id = $1 AND aceito_em IS NULL AND cancelado_em IS NULL AND expira_em > now()`, [id])).rows[0].n;
  assert.equal(abertos, 1);
});

test('cancelar: o link morre, a pessoa sai da lista e libera o e-mail', { skip: semBanco }, async () => {
  const { id, token } = await convidar('cancela@a.teste');
  const r = await ctx.pedir('dono', 'DELETE', `/api/usuarios/${id}/convite`);
  assert.equal(r.status, 200);
  assert.equal((await post(`/api/auth/convite/${token}/aceitar`, { senha: 'MinhaSenha#2026' })).statusCode, 404);
  const lista = await ctx.pedir('dono', 'GET', '/api/usuarios');
  assert.equal(lista.corpo.usuarios.some((x: any) => x.email === 'cancela@a.teste'), false);
  assert.equal((await ctx.pedir('dono', 'POST', '/api/usuarios', { corpo: novo('cancela@a.teste') })).status, 201);
});

test('quem já criou a senha não tem convite para reenviar ou cancelar; e só administrador convida', { skip: semBanco }, async () => {
  const ja = ctx.usuarios.a.gestor.id;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/usuarios/${ja}/convite`)).status, 400);
  assert.equal((await ctx.pedir('dono', 'DELETE', `/api/usuarios/${ja}/convite`)).status, 400);
  assert.equal((await ctx.pedir('comprador', 'POST', '/api/usuarios', { corpo: novo('intruso@a.teste') })).status, 403);
  // Convite de outra empresa não é alcançável.
  const { id } = await convidar('daempresaa@a.teste');
  assert.equal((await ctx.pedir('dono', 'POST', `/api/usuarios/${id}/convite`, { empresa: 'b' })).status, 404);
});

test('o limite de usuários do contrato continua valendo para convites', { skip: semBanco }, async () => {
  await ctx.banco.query('UPDATE empresas SET limite_usuarios = (SELECT count(*) FROM usuarios WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL) WHERE id = $1', [ctx.empresas.a]);
  try {
    assert.equal((await ctx.pedir('dono', 'POST', '/api/usuarios', { corpo: novo('alemdolimite@a.teste') })).status, 403);
  } finally {
    await ctx.banco.query('UPDATE empresas SET limite_usuarios = NULL WHERE id = $1', [ctx.empresas.a]);
  }
});

test('"Nova senha" (emergência) cancela o convite pendente', { skip: semBanco }, async () => {
  const { id, token } = await convidar('emergencia@a.teste');
  const r = await ctx.pedir('dono', 'PATCH', `/api/usuarios/${id}`, { corpo: { senha: 'SenhaDeEmergencia#1' } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal((await post(`/api/auth/convite/${token}/aceitar`, { senha: 'MinhaSenha#2026' })).statusCode, 404);
});

test('e-mail do convite: link, validade e marca, sem senha', () => {
  const cfg = configEmail({ RESEND_API_KEY: 'x', EMAIL_FROM: 'Agrega <ola@agregaerp.com.br>', APP_URL: 'https://app.agregaerp.com.br' } as never);
  const m = emailConvite({ nome: 'Maria Souza', email: 'maria@x.com', empresa: 'Construtora X', quemCadastrou: 'João Dono', perfil: 'Comprador', link: 'https://app.agregaerp.com.br/convite/abc' }, cfg);
  assert.equal(m.para, 'maria@x.com');
  for (const parte of [m.texto, m.html ?? '']) {
    assert.match(parte, /\/convite\/abc/);
    assert.match(parte, /14 dias/);
    assert.match(parte, /Criar minha senha|Crie a sua senha/);
    assert.doesNotMatch(parte, /senha provisória/i);
  }
  assert.equal(sha('a').length, 64);
  // Convite é da Equipe Agrega: a assinatura do CEO fica só nas boas-vindas do dono, no cadastro da empresa.
  assert.match(m.texto, /Equipe Agrega/);
  assert.doesNotMatch(m.texto + (m.html ?? ''), /CEO|Leonardo|assinatura-leonardo/);
  assert.equal(m.nomeRemetente, undefined);
  assert.equal(m.responderPara, undefined);
});
