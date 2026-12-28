// Ambiente de teste do administrador do sistema: entra com o próprio login, fica preso à empresa de teste, nada sai e nada é cobrado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { liberarLogin, prepararAppTeste, semBanco, tokenDeAcesso, type ContextoTeste } from './apoio/app-teste.ts';

const CHAVE = 'chave-do-conta-no-teste';
let ctx: ContextoTeste;
before(async () => {
  process.env.CONTA_APP_KEY = CHAVE;
  if (!semBanco) ctx = await prepararAppTeste('teste_ambiente');
});
after(async () => {
  delete process.env.CONTA_APP_KEY;
  if (ctx) await ctx.fechar();
});

const admin = (metodo: 'GET' | 'POST' | 'PUT', url: string, corpo?: unknown) => ctx.pedir('admin_sistema', metodo, url, { corpo });
const conta = (metodo: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => ctx.app.inject({ method: metodo, url, headers: { 'x-app-key': CHAVE }, ...(payload ? { payload } : {}) });
const empresaTeste = async () => (await ctx.banco.query('SELECT * FROM empresas WHERE ambiente_teste')).rows[0];

test('só o administrador do sistema vê, entra, liga e desliga', { skip: semBanco }, async () => {
  for (const [m, r] of [['GET', ''], ['POST', '/entrar'], ['POST', '/ligar'], ['POST', '/desligar'], ['POST', '/sair']] as const) {
    assert.equal((await ctx.pedir('dono', m, `/api/ambiente-teste${r}`)).status, 403, `dono em ${r || '/'}`);
    assert.equal((await ctx.pedir(null, m, `/api/ambiente-teste${r}`)).status, 401);
  }
  assert.deepEqual((await admin('GET', '/api/ambiente-teste')).corpo, { criado: false, ligado: true });
  assert.equal((await admin('POST', '/api/ambiente-teste/desligar')).status, 409, 'ainda não foi criado');
});

test('dentro do teste ele é o dono da empresa de teste e perde os clientes de vista', { skip: semBanco }, async () => {
  assert.equal((await admin('POST', '/api/ambiente-teste/entrar')).status, 200);
  const e = await empresaTeste();
  const eu = (await admin('GET', '/api/auth/eu')).corpo;
  assert.equal(eu.usuario.perfil, 'dono');
  assert.equal(eu.empresa.id, e.id);
  assert.equal(eu.cobranca, null);
  assert.deepEqual(eu.ambienteTeste, { podeSair: true });

  // As telas e as rotas de administrador ficam fechadas até sair.
  for (const url of ['/api/admin/empresas', '/api/admin/acompanhamento', `/api/admin/empresas/${ctx.empresas.a}/dados`, '/api/ambiente-teste']) assert.equal((await admin('GET', url)).status, 403, url);
  // Só a empresa de teste: a lista de usuários e de obras vem vazia de gente e obra dos clientes.
  assert.deepEqual((await admin('GET', '/api/usuarios')).corpo.usuarios, []);
  assert.equal((await admin('GET', '/api/fin/plano-contas')).status, 200);
  assert.ok((await ctx.banco.query('SELECT count(*)::int AS n FROM plano_contas WHERE empresa_id = $1', [e.id])).rows[0].n > 0, 'nasce com o plano de contas');
  // Trabalha de verdade: o cadastro nasce na empresa de teste, em nome dele.
  const cliente = await admin('POST', '/api/com/clientes', { razaoSocial: 'Cliente de teste' });
  assert.equal(cliente.status, 201, JSON.stringify(cliente.corpo));
  assert.equal((await ctx.banco.query("SELECT empresa_id FROM clientes WHERE razao_social = 'Cliente de teste'")).rows[0].empresa_id, e.id);
  // O CNPJ fictício não dá lugar ao de um cliente.
  const troca = await admin('PUT', '/api/empresa', { razaoSocial: 'Ambiente de teste', nomeFantasia: 'Teste', cnpj: '11.222.333/0001-81', regimeTributario: 'simples', aliquotasDre: {}, telefone: null, cidade: null });
  assert.equal(troca.status, 400);
  assert.match(troca.corpo.erro, /CNPJ não muda/);
});

test('convite no teste não manda e-mail: devolve o link; o convidado não sai nem administra', { skip: semBanco }, async () => {
  const buscar = globalThis.fetch;
  const saidas: string[] = [];
  globalThis.fetch = (async (u: unknown) => { saidas.push(String(u)); return new Response('{}'); }) as typeof fetch;
  Object.assign(process.env, { RESEND_API_KEY: 'x', EMAIL_FROM: 'Agrega <ola@exemplo.test>' });
  try {
    const r = await admin('POST', '/api/usuarios', { nome: 'Compradora do Teste', email: 'compras@teste.teste', perfil: 'comprador' });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.conviteEnviado, false);
    assert.match(r.corpo.linkConvite, /\/convite\/\S+$/);
    const de = await admin('POST', `/api/usuarios/${r.corpo.usuario.id}/convite`);
    assert.equal(de.corpo.conviteEnviado, false);
    assert.notEqual(de.corpo.linkConvite, r.corpo.linkConvite);

    const e = await empresaTeste();
    await ctx.banco.query("UPDATE usuarios SET senha_hash = 'x' WHERE id = $1", [r.corpo.usuario.id]);
    await ctx.app.inject({ method: 'POST', url: '/api/auth/esqueci', payload: { email: 'compras@teste.teste' } });
    assert.equal((await ctx.banco.query('SELECT 1 FROM redefinicoes_senha WHERE usuario_id = $1', [r.corpo.usuario.id])).rowCount, 0);
    assert.deepEqual(saidas, []);

    const token = await tokenDeAcesso(ctx.banco, { id: r.corpo.usuario.id, empresaId: e.id, perfil: 'comprador' });
    const chamar = (method: 'GET' | 'POST', url: string) => ctx.app.inject({ method, url, headers: { authorization: `Bearer ${token}` } });
    assert.deepEqual((await chamar('GET', '/api/auth/eu')).json().ambienteTeste, { podeSair: false });
    assert.equal((await chamar('POST', '/api/ambiente-teste/sair')).statusCode, 403);
  } finally {
    globalThis.fetch = buscar;
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
  }
});

test('o Agrega Conta não enxerga o ambiente de teste', { skip: semBanco }, async () => {
  const e = await empresaTeste();
  for (const q of ['', '?detalhe=1']) {
    const lista = (await conta('GET', `/api/conta/empresas${q}`)).json() as { id: string }[];
    assert.equal(lista.length, 2);
    assert.ok(!lista.some((x) => x.id === e.id));
  }
  assert.equal((await conta('GET', `/api/conta/empresas/${e.id}/contrato`)).statusCode, 404);
  assert.equal((await conta('PUT', `/api/conta/empresas/${e.id}/contrato`, { pacote: 'essencial', limiteObras: 1, limiteUsuarios: 1 })).statusCode, 404);
  assert.equal((await conta('POST', '/api/conta/entrar', { ref: e.id, como: 'suporte' })).statusCode, 404);
});

test('sair volta ao painel, sem o ambiente de teste entre os clientes', { skip: semBanco }, async () => {
  const e = await empresaTeste();
  assert.equal((await admin('POST', '/api/ambiente-teste/sair')).status, 200);
  const eu = (await admin('GET', '/api/auth/eu')).corpo;
  assert.equal(eu.usuario.perfil, 'admin_sistema');
  assert.equal(eu.ambienteTeste, null);
  const lista = (await admin('GET', '/api/admin/empresas')).corpo.empresas as { id: string }[];
  assert.equal(lista.length, 2);
  assert.ok(!((await admin('GET', '/api/admin/acompanhamento')).corpo.empresas as { id: string }[]).some((x) => x.id === e.id));
  for (const r of ['dados', 'apresentacao', 'proposta', 'contrato/historico']) assert.equal((await admin('GET', `/api/admin/empresas/${e.id}/${r}`)).status, 404, r);
});

test('entrar de novo com a senha tira do teste', { skip: semBanco }, async () => {
  await admin('POST', '/api/ambiente-teste/entrar');
  await liberarLogin(ctx.banco, ctx.admin.id);
  ctx.admin.token = await tokenDeAcesso(ctx.banco, { id: ctx.admin.id, empresaId: null, perfil: 'admin_sistema' });
  assert.equal((await admin('GET', '/api/auth/eu')).corpo.usuario.perfil, 'admin_sistema');
});

test('desligar encerra quem está dentro e guarda os dados; ligar reabre; tudo fica no registro', { skip: semBanco }, async () => {
  const e = await empresaTeste();
  assert.deepEqual((await admin('POST', '/api/ambiente-teste/desligar')).corpo, { ok: true, ligado: false });
  assert.equal((await admin('POST', '/api/ambiente-teste/desligar')).status, 200, 'repetir não faz nada');
  const convidado = (await ctx.banco.query("SELECT a.motivo FROM acessos a JOIN usuarios u ON u.id = a.usuario_id WHERE u.empresa_id = $1", [e.id])).rows;
  assert.deepEqual(convidado, [{ motivo: 'teste_desligado' }]);
  const r = await admin('POST', '/api/ambiente-teste/entrar');
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /desligado/);
  assert.deepEqual((await admin('GET', '/api/ambiente-teste')).corpo, { criado: true, ligado: false });
  assert.equal((await admin('POST', '/api/ambiente-teste/ligar')).status, 200);
  assert.equal((await admin('POST', '/api/ambiente-teste/entrar')).status, 200);
  assert.equal((await empresaTeste()).id, e.id, 'a empresa é a mesma');

  const reg = (await ctx.banco.query("SELECT acao, usuario_id, usuario_nome, responsavel_nome FROM auditoria WHERE entidade = 'ambiente_teste' AND empresa_id = $1 ORDER BY id", [e.id])).rows;
  assert.deepEqual(reg.map((x) => x.acao), ['criar', 'entrar', 'sair', 'entrar', 'desligar', 'ligar', 'entrar']);
  assert.ok(reg.every((x) => x.usuario_id === ctx.admin.id && x.usuario_nome && x.responsavel_nome));
});
