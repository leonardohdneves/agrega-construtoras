// Acesso único por login: um acesso pessoal aberto por usuário. As duas primeiras partes rodam sem banco;
// o resto, com o app de verdade (rode com `npm run test:banco -w apps/api`). A biometria barrada está em passkeys.test.ts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { liberarLogin, prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';
import { config } from '../src/config.ts';
import { contaComoUso, decidirEntrada, lerAparelho, mensagemEmUso } from '../src/lib/acessos.ts';
import { hashCodigo } from '../src/lib/entrada-conta.ts';
import { gerarHashSenha } from '../src/lib/senha.ts';
import { criarToken, lerToken } from '../src/lib/token.ts';
import { COOKIE_SESSAO, criarTokenMcp } from '../src/sessao.ts';

// ---------- A regra, sem banco ----------
test('decidirEntrada: barra só outro navegador com uso nos últimos 15 minutos', () => {
  assert.deepEqual(decidirEntrada(null, 15), { entra: true, encerrarAnterior: null });
  assert.deepEqual(decidirEntrada({ mesmoNavegador: true, segundosSemUso: 0 }, 15), { entra: true, encerrarAnterior: 'novo_login' });
  assert.deepEqual(decidirEntrada({ mesmoNavegador: false, segundosSemUso: 0 }, 15), { entra: false });
  assert.deepEqual(decidirEntrada({ mesmoNavegador: false, segundosSemUso: 15 * 60 - 1 }, 15), { entra: false });
  assert.deepEqual(decidirEntrada({ mesmoNavegador: false, segundosSemUso: 15 * 60 }, 15), { entra: true, encerrarAnterior: 'sem_uso' });
});

test('decidirEntrada com derrubar: só muda o caso em que a entrada seria barrada', () => {
  assert.deepEqual(decidirEntrada({ mesmoNavegador: false, segundosSemUso: 0 }, 15, true), { entra: true, encerrarAnterior: 'derrubado' });
  assert.deepEqual(decidirEntrada(null, 15, true), { entra: true, encerrarAnterior: null });
  assert.deepEqual(decidirEntrada({ mesmoNavegador: true, segundosSemUso: 0 }, 15, true), { entra: true, encerrarAnterior: 'novo_login' });
  assert.deepEqual(decidirEntrada({ mesmoNavegador: false, segundosSemUso: 15 * 60 }, 15, true), { entra: true, encerrarAnterior: 'sem_uso' });
});

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const EDGE = `${CHROME} Edg/140.0.0.0`;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36';

test('aparelho, mensagem e o que conta como uso', () => {
  assert.equal(lerAparelho(CHROME), 'Chrome no Windows');
  assert.equal(lerAparelho(EDGE), 'Edge no Windows');
  assert.equal(lerAparelho(IPHONE), 'Safari no iPhone');
  assert.equal(lerAparelho(ANDROID), 'Samsung Internet no Android');
  assert.equal(lerAparelho(undefined), null);

  assert.equal(
    mensagemEmUso('Chrome no Windows', 185),
    'Este login já está em uso em outro aparelho (Chrome no Windows, último uso há 3 minutos). Para entrar aqui, derrube o outro acesso no botão abaixo. O que não foi salvo por lá se perde.',
  );
  assert.ok(mensagemEmUso(null, 5).startsWith('Este login já está em uso em outro aparelho (último uso há menos de 1 minuto).'));

  assert.equal(contaComoUso('POST', '/api/auth/atividade'), true);
  assert.equal(contaComoUso('PUT', '/api/eng/obras/1'), true);
  assert.equal(contaComoUso('GET', '/api/prod/minhas-cargas'), false);
  assert.equal(contaComoUso('POST', '/api/com/obra-propostas/calcular'), false, 'a tela calcula sozinha');
});

// ---------- Com banco ----------
const SENHA = 'Senha-de-teste-123';
const EU = '/api/auth/eu';
let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_acesso_unico');
  await ctx.banco.query('UPDATE usuarios SET senha_hash = $1', [await gerarHashSenha(SENHA)]);
  await ctx.banco.query('UPDATE acessos SET encerrado_em = now(), motivo = \'saiu\' WHERE encerrado_em IS NULL');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

let ip = 0;
type Metodo = 'GET' | 'POST' | 'PUT' | 'PATCH';
/** Um navegador de teste: guarda o cookie entre as chamadas, como o de verdade. */
function navegador(agente = CHROME) {
  let cookie: string | undefined;
  const chamar = async (metodo: Metodo, url: string, corpo?: unknown) => {
    const headers: Record<string, string> = { 'user-agent': agente };
    if (cookie) headers.cookie = `${COOKIE_SESSAO}=${cookie}`;
    const r = await ctx.app.inject({ method: metodo, url, headers, remoteAddress: `10.9.${Math.floor(++ip / 250)}.${ip % 250}`, ...(corpo === undefined ? {} : { payload: corpo as object }) });
    const novo = r.cookies.find((c) => c.name === COOKIE_SESSAO);
    if (novo) cookie = novo.value || undefined;
    let dados: any = r.body;
    try {
      dados = r.json();
    } catch {
      /* página HTML */
    }
    return { status: r.statusCode, corpo: dados };
  };
  return { chamar, entrar: (email: string, senha = SENHA, derrubar?: unknown) => chamar('POST', '/api/auth/entrar', { email, senha, derrubar }), eu: () => chamar('GET', EU), cookie: () => cookie, usarCookie: (c: string) => { cookie = c; } };
}
const id = (perfil: 'dono' | 'gestor' | 'comprador' | 'vendedor' | 'almoxarife' | 'administrativo' | 'financeiro', letra: 'a' | 'b' = 'a') => ctx.usuarios[letra][perfil].id;
const acessos = async (usuarioId: string) => (await ctx.banco.query('SELECT * FROM acessos WHERE usuario_id = $1 ORDER BY aberto_em, encerrado_em NULLS LAST', [usuarioId])).rows;
const aberto = async (usuarioId: string) => (await ctx.banco.query('SELECT * FROM acessos WHERE usuario_id = $1 AND encerrado_em IS NULL', [usuarioId])).rows;
/** Faz de conta que ninguém usa o acesso há `minutos`. */
const semUsoHa = (usuarioId: string, minutos: number) => ctx.banco.query('UPDATE acessos SET ultimo_uso = now() - make_interval(mins => $2) WHERE usuario_id = $1 AND encerrado_em IS NULL', [usuarioId, minutos]);

test('segundo navegador é barrado com 409; o primeiro continua; a tentativa fica registrada', { skip: semBanco }, async () => {
  const um = navegador(CHROME);
  const dois = navegador(IPHONE);
  assert.equal((await um.entrar('comprador@a.teste')).status, 200);
  // Senha errada continua com a mensagem de sempre, sem contar que o login está em uso.
  const errada = await dois.entrar('comprador@a.teste', 'senha-errada-1');
  assert.equal(errada.status, 401);
  assert.equal(errada.corpo.erro, 'E-mail ou senha incorretos.');
  const r = await dois.entrar('comprador@a.teste');
  assert.equal(r.status, 409);
  assert.equal(r.corpo.codigo, 'login_em_uso');
  assert.match(r.corpo.erro, /Chrome no Windows/);
  assert.equal(dois.cookie(), undefined, 'o barrado não ganha cookie');
  assert.equal((await um.eu()).status, 200, 'quem estava dentro não cai');
  const b = (await ctx.banco.query('SELECT * FROM acessos_barrados WHERE usuario_id = $1', [id('comprador')])).rows;
  assert.equal(b.length, 1);
  assert.deepEqual([b[0].aparelho, b[0].aparelho_em_uso, b[0].como_entrou], ['Safari no iPhone', 'Chrome no Windows', 'senha']);
  await um.chamar('POST', '/api/auth/sair');
});

test('o mesmo navegador entra de novo; trocar de usuário nele fecha o acesso do anterior', { skip: semBanco }, async () => {
  const n = navegador();
  assert.equal((await n.entrar('comprador@a.teste')).status, 200);
  const antigo = n.cookie()!;
  assert.equal((await n.entrar('comprador@a.teste')).status, 200, 'mesmo navegador, mesmo usuário');
  assert.equal((await aberto(id('comprador'))).length, 1);
  const outraAba = navegador();
  outraAba.usarCookie(antigo);
  const r = await outraAba.eu();
  assert.deepEqual([r.status, r.corpo.codigo, r.corpo.motivo], [401, 'acesso_encerrado', 'novo_login']);
  // Outro usuário no mesmo navegador: o acesso anterior não fica aberto para trás.
  assert.equal((await n.entrar('vendedor@a.teste')).status, 200);
  assert.equal((await aberto(id('comprador'))).length, 0);
  assert.equal((await aberto(id('vendedor'))).length, 1);
  await n.chamar('POST', '/api/auth/sair');
});

test('15 minutos sem uso liberam o login, e o acesso antigo cai com o motivo', { skip: semBanco }, async () => {
  const um = navegador();
  const dois = navegador(IPHONE);
  await um.entrar('comprador@a.teste');
  await semUsoHa(id('comprador'), 14);
  assert.equal((await dois.entrar('comprador@a.teste')).status, 409);
  await semUsoHa(id('comprador'), 40);
  assert.equal((await um.eu()).status, 200, 'sem uso, o acesso não cai sozinho');
  assert.equal((await dois.entrar('comprador@a.teste')).status, 200);
  const r = await um.eu();
  assert.deepEqual([r.status, r.corpo.codigo, r.corpo.motivo], [401, 'acesso_encerrado', 'sem_uso']);
  assert.equal(r.corpo.erro, 'Seu acesso foi encerrado porque este login entrou em outro aparelho depois de 15 minutos sem uso aqui.');
  // O cookie do acesso que caiu ainda vai no pedido, mas já não faz deste o navegador do login: continua barrado.
  assert.equal((await um.entrar('comprador@a.teste')).status, 409);
  await dois.chamar('POST', '/api/auth/sair');
});

test('sair libera na hora, até com o cookie vencido', { skip: semBanco }, async () => {
  const um = navegador();
  await um.entrar('comprador@a.teste');
  const dados = lerToken(um.cookie(), config.jwtSecret)!;
  const vencido = criarToken({ sub: dados.sub, emp: dados.emp, per: dados.per, ver: dados.ver, ini: dados.ini, sid: dados.sid }, config.jwtSecret, 60, Math.floor(Date.now() / 1000) - 3600);
  um.usarCookie(vencido);
  assert.equal((await um.eu()).status, 401, 'vencido não dá acesso');
  assert.equal((await um.chamar('POST', '/api/auth/sair')).status, 200);
  assert.equal((await acessos(id('comprador'))).at(-1).motivo, 'saiu');
  const dois = navegador(IPHONE);
  assert.equal((await dois.entrar('comprador@a.teste')).status, 200);
  await dois.chamar('POST', '/api/auth/sair');
});

test('dois logins ao mesmo tempo: um entra e o outro recebe 409', { skip: semBanco }, async () => {
  for (let i = 0; i < 5; i++) {
    const r = await Promise.all([navegador().entrar('vendedor@a.teste'), navegador(IPHONE).entrar('vendedor@a.teste')]);
    assert.deepEqual(r.map((x) => x.status).sort(), [200, 409], JSON.stringify(r.map((x) => x.corpo)));
    assert.equal((await aberto(id('vendedor'))).length, 1);
    await liberarLogin(ctx.banco, id('vendedor'));
  }
});

test('derrubar: quem foi barrado e acertou a senha encerra o outro acesso e entra; o antigo recebe o motivo', { skip: semBanco }, async () => {
  const um = navegador();
  const dois = navegador(IPHONE);
  await um.entrar('comprador@a.teste');
  // Sem a senha certa, ou com outro valor no lugar de true, nada é derrubado.
  const errada = await dois.entrar('comprador@a.teste', 'senha-errada-1', true);
  assert.deepEqual([errada.status, errada.corpo.erro], [401, 'E-mail ou senha incorretos.']);
  for (const v of ['sim', 'true', 1, false]) assert.equal((await dois.entrar('comprador@a.teste', SENHA, v)).status, 409, String(v));
  assert.equal((await um.eu()).status, 200, 'quem estava dentro não cai');

  assert.equal((await dois.entrar('comprador@a.teste', SENHA, true)).status, 200);
  assert.equal((await dois.eu()).status, 200);
  const r = await um.eu();
  assert.deepEqual(
    [r.status, r.corpo.codigo, r.corpo.motivo, r.corpo.erro],
    [401, 'acesso_encerrado', 'derrubado', 'Seu acesso foi encerrado porque este login entrou em outro aparelho. Se não foi você, troque a senha.'],
  );
  const fim = (await acessos(id('comprador'))).at(-2);
  assert.deepEqual([fim.motivo, fim.encerrado_por_id], ['derrubado', id('comprador')]);
  assert.equal((await aberto(id('comprador'))).length, 1);

  // Os outros casos seguem com o motivo de sempre, e sem acesso aberto a pessoa só entra.
  assert.equal((await dois.entrar('comprador@a.teste', SENHA, true)).status, 200);
  assert.equal((await acessos(id('comprador'))).at(-2).motivo, 'novo_login');
  await semUsoHa(id('comprador'), 40);
  assert.equal((await um.entrar('comprador@a.teste', SENHA, true)).status, 200);
  assert.equal((await acessos(id('comprador'))).at(-2).motivo, 'sem_uso');
  await um.chamar('POST', '/api/auth/sair');
  assert.equal((await dois.entrar('comprador@a.teste', SENHA, true)).status, 200);
  await dois.chamar('POST', '/api/auth/sair');
});

test('dois derrubar ao mesmo tempo: nunca erro, e fica um acesso aberto só', { skip: semBanco }, async () => {
  await navegador(EDGE).entrar('vendedor@a.teste');
  for (let i = 0; i < 5; i++) {
    const dupla = [navegador(), navegador(IPHONE)];
    const r = await Promise.all(dupla.map((n) => n.entrar('vendedor@a.teste', SENHA, true)));
    assert.deepEqual(r.map((x) => x.status), [200, 200], JSON.stringify(r.map((x) => x.corpo)));
    assert.equal((await aberto(id('vendedor'))).length, 1);
    assert.deepEqual((await Promise.all(dupla.map((n) => n.eu()))).map((x) => x.status).sort(), [200, 401], 'só um dos dois continua dentro');
  }
  await liberarLogin(ctx.banco, id('vendedor'));
});

test('o administrador encerra o acesso; quem não é administrador e a outra empresa não; ninguém encerra o próprio', { skip: semBanco }, async () => {
  const alvo = navegador();
  const dono = navegador(EDGE);
  const comum = navegador(IPHONE);
  const deFora = navegador(ANDROID);
  await alvo.entrar('almoxarife@a.teste');
  await dono.entrar('dono@a.teste');
  await comum.entrar('administrativo@a.teste');
  await deFora.entrar('dono@b.teste');
  const rota = `/api/usuarios/${id('almoxarife')}/encerrar-acesso`;

  const lista = (await dono.chamar('GET', '/api/usuarios')).corpo.usuarios as any[];
  const x = lista.find((u) => u.id === id('almoxarife'));
  assert.equal(x.acessoAberto.aparelho, 'Chrome no Windows');
  assert.equal(x.acessoAberto.emUso, true);
  assert.equal(lista.find((u) => u.id === id('vendedor')).acessoAberto, null);

  assert.equal((await comum.chamar('POST', rota)).status, 403, 'não administrador');
  assert.equal((await deFora.chamar('POST', rota)).status, 404, 'outra empresa');
  assert.equal((await dono.chamar('POST', `/api/usuarios/${id('dono')}/encerrar-acesso`)).status, 400, 'o próprio');
  const gestor = navegador(ANDROID);
  await gestor.entrar('gestor@a.teste');
  assert.equal((await gestor.chamar('POST', `/api/usuarios/${id('dono')}/encerrar-acesso`)).status, 403, 'gestor não encerra o dono');
  assert.equal((await alvo.eu()).status, 200);

  assert.equal((await dono.chamar('POST', rota)).status, 200);
  const r = await alvo.eu();
  assert.deepEqual([r.status, r.corpo.codigo, r.corpo.motivo, r.corpo.erro], [401, 'acesso_encerrado', 'administrador', 'O administrador encerrou o seu acesso.']);
  const fim = (await acessos(id('almoxarife'))).at(-1);
  assert.equal(fim.encerrado_por_id, id('dono'));
  assert.ok(fim.encerrado_em);
  assert.equal((await dono.chamar('POST', rota)).status, 400, 'já encerrado');
  const outro = navegador(IPHONE);
  assert.equal((await outro.entrar('almoxarife@a.teste')).status, 200, 'o login ficou livre');

  // Desativar também encerra.
  assert.equal((await dono.chamar('PATCH', `/api/usuarios/${id('almoxarife')}`, { ativo: false })).status, 200);
  assert.equal((await outro.eu()).status, 401);
  assert.equal((await acessos(id('almoxarife'))).at(-1).motivo, 'desativado');
  for (const n of [dono, comum, deFora, gestor]) await n.chamar('POST', '/api/auth/sair');
});

test('senha: trocar a própria mantém o acesso; "esqueci a senha" e a nova senha do administrador encerram', { skip: semBanco }, async () => {
  const n = navegador();
  await n.entrar('financeiro@a.teste');
  const sid = lerToken(n.cookie(), config.jwtSecret)!.sid;
  assert.equal((await n.chamar('PUT', '/api/auth/senha', { senhaAtual: SENHA, novaSenha: 'Outra-senha-456' })).status, 200);
  assert.equal((await n.eu()).status, 200);
  assert.equal(lerToken(n.cookie(), config.jwtSecret)!.sid, sid, 'o mesmo acesso');

  const { createHash } = await import('node:crypto');
  await ctx.banco.query(`INSERT INTO redefinicoes_senha (usuario_id, codigo_hash, expira_em) VALUES ($1, $2, now() + interval '15 minutes')`, [id('financeiro'), createHash('sha256').update('123456').digest('hex')]);
  const outro = navegador(IPHONE);
  assert.equal((await outro.chamar('POST', '/api/auth/redefinir', { email: 'financeiro@a.teste', codigo: '123456', novaSenha: SENHA })).status, 200);
  const r = await n.eu();
  assert.deepEqual([r.status, r.corpo.motivo, r.corpo.erro], [401, 'senha_nova', 'A senha deste login foi trocada. Entre de novo.']);
  assert.equal((await outro.entrar('financeiro@a.teste')).status, 200, 'entra no aparelho novo na hora');

  const dono = navegador(EDGE);
  await dono.entrar('dono@a.teste');
  assert.equal((await dono.chamar('PATCH', `/api/usuarios/${id('financeiro')}`, { senha: 'Senha-nova-789' })).status, 200);
  assert.equal((await outro.eu()).corpo.motivo, 'senha_nova');
  await dono.chamar('POST', '/api/auth/sair');
});

test('uso: consulta e atualização automática não contam; atividade e gravação contam, no máximo uma vez por minuto', { skip: semBanco }, async () => {
  const n = navegador();
  await n.entrar('comprador@a.teste');
  const uso = async () => (await aberto(id('comprador')))[0].ultimo_uso as Date;
  await semUsoHa(id('comprador'), 10);
  const antes = await uso();
  for (let i = 0; i < 3; i++) await n.eu();
  await n.chamar('GET', '/api/usuarios');
  assert.deepEqual(await uso(), antes, 'GET não conta');
  assert.equal((await n.chamar('POST', '/api/auth/atividade')).status, 200);
  const depois = await uso();
  assert.ok(+depois > +antes, 'atividade conta');
  await n.chamar('POST', '/api/auth/atividade');
  assert.deepEqual(await uso(), depois, 'não grava de novo dentro do minuto');
  assert.equal((await navegador().chamar('POST', '/api/auth/atividade')).status, 401);
  await n.chamar('POST', '/api/auth/sair');
});

test('Suporte Agrega não barra nem é barrado; o dono pelo Agrega Conta segue a regra', { skip: semBanco }, async () => {
  const chave = 'chave-de-teste-do-conta-0123456789';
  process.env.CONTA_APP_KEY = chave;
  try {
    const link = async (como: 'dono' | 'suporte') => (await ctx.app.inject({ method: 'POST', url: '/api/conta/entrar', headers: { 'x-app-key': chave }, payload: { ref: ctx.empresas.a, como } })).json().caminho as string;
    const s1 = navegador();
    const s2 = navegador(IPHONE);
    assert.equal((await s1.chamar('GET', await link('suporte'))).status, 302);
    assert.equal((await s2.chamar('GET', await link('suporte'))).status, 302, 'dois atendentes ao mesmo tempo');
    assert.equal((await s1.eu()).status, 200);
    assert.equal((await s2.eu()).status, 200);
    const dono = navegador(EDGE);
    assert.equal((await dono.entrar('dono@a.teste')).status, 200, 'o suporte dentro não barra a equipe');
    const pagina = await navegador(IPHONE).chamar('GET', await link('dono'));
    assert.equal(pagina.status, 409);
    assert.match(String(pagina.corpo), /Este login já está em uso em outro aparelho \(Edge no Windows/);
    assert.equal((await dono.eu()).status, 200);
    // O botão da página leva um código novo, de uso único, que vale 5 minutos e só para a mesma pessoa.
    assert.match(String(pagina.corpo), /<form action="\/api\/auth\/conta">[\s\S]*Derrubar o outro acesso e entrar<\/button>/);
    const codigo = (html: unknown) => /name="c" value="([\w-]+)"/.exec(String(html))![1];
    const novo = codigo(pagina.corpo);
    const e = (await ctx.banco.query('SELECT usuario_id, empresa_id, como, extract(epoch FROM expira_em - criado_em)::int AS vale FROM entradas_conta WHERE codigo_hash = $1', [hashCodigo(novo)])).rows[0];
    assert.deepEqual(e, { usuario_id: id('dono'), empresa_id: ctx.empresas.a, como: 'dono', vale: 300 });
    // Sem o derrubar, o código novo é barrado como o primeiro, e a página traz outro.
    const deNovo = await navegador(IPHONE).chamar('GET', `/api/auth/conta?c=${novo}&derrubar=sim`);
    assert.equal(deNovo.status, 409);
    const celular = navegador(IPHONE);
    const botao = `/api/auth/conta?c=${codigo(deNovo.corpo)}&derrubar=true`;
    assert.equal((await celular.chamar('GET', botao)).status, 302);
    assert.equal((await celular.eu()).corpo.usuario.id, id('dono'));
    assert.equal((await dono.eu()).corpo.motivo, 'derrubado');
    assert.equal((await s1.eu()).status, 200, 'o suporte não cai');
    assert.equal((await navegador().chamar('GET', botao)).status, 410, 'o código vale uma vez só');
    for (const n of [s1, s2, celular]) await n.chamar('POST', '/api/auth/sair');
  } finally {
    delete process.env.CONTA_APP_KEY;
  }
});

test('token antigo sem acesso não vale; o do servidor MCP só vale marcado e no cabeçalho', { skip: semBanco }, async () => {
  const u = { sub: id('dono'), emp: ctx.empresas.a, per: 'dono' as const };
  const antigo = criarToken(u, config.jwtSecret, 3600);
  const mcp = criarTokenMcp({ id: u.sub, empresaId: u.emp, perfil: u.per });
  const pedir = async (headers: Record<string, string>) => (await ctx.app.inject({ method: 'GET', url: EU, headers })).statusCode;
  assert.equal(await pedir({ cookie: `${COOKIE_SESSAO}=${antigo}` }), 401);
  assert.equal(await pedir({ authorization: `Bearer ${antigo}` }), 401);
  assert.equal(await pedir({ cookie: `${COOKIE_SESSAO}=${mcp}` }), 401, 'token do MCP no cookie');
  assert.equal(await pedir({ authorization: `Bearer ${mcp}` }), 200);
  // O assistente conectado não ocupa o login.
  const n = navegador();
  assert.equal((await n.entrar('dono@a.teste')).status, 200);
  assert.equal(await pedir({ authorization: `Bearer ${mcp}` }), 200);
  // Um código de acesso inventado também não entra.
  assert.equal(await pedir({ cookie: `${COOKIE_SESSAO}=${criarToken({ ...u, sid: 'inventado' }, config.jwtSecret, 3600)}` }), 401);
  await n.chamar('POST', '/api/auth/sair');
});

test('relatório Acessos: só administrador, só da própria empresa, com filtro por usuário', { skip: semBanco }, async () => {
  const dono = navegador(EDGE);
  await dono.entrar('dono@a.teste');
  const mes = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
  const url = `/api/rel/configuracoes/acessos?de=${mes}&ate=${mes}`;
  const r = await dono.chamar('GET', url);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const almox = r.corpo.acessos.find((x: any) => x.motivo === 'administrador');
  assert.deepEqual([almox.usuario, almox.aparelho, almox.comoEntrou, almox.encerradoPor], ['almoxarife A', 'Chrome no Windows', 'senha', 'dono A']);
  assert.ok(r.corpo.acessos.some((x: any) => x.comoEntrou === 'suporte'), 'o suporte aparece');
  assert.ok(r.corpo.barrados.some((x: any) => x.usuario === 'comprador A' && x.aparelho === 'Safari no iPhone'));
  const derrubado = r.corpo.acessos.find((x: any) => x.motivo === 'derrubado' && x.usuario === 'comprador A');
  assert.equal(derrubado.encerradoPor, 'comprador A', 'quem encerrou foi a própria pessoa');
  assert.ok(derrubado.encerradoEm);
  assert.ok(!JSON.stringify(r.corpo).includes(' B"'), 'nada da outra empresa');
  const so = (await dono.chamar('GET', `${url}&usuario=${id('comprador')}`)).corpo;
  assert.ok(so.acessos.length > 0 && so.acessos.every((x: any) => x.usuario === 'comprador A') && so.barrados.every((x: any) => x.usuario === 'comprador A'));
  assert.equal((await dono.chamar('GET', '/api/rel/configuracoes/acessos?de=2020-01&ate=2020-01')).corpo.acessos.length, 0);
  assert.equal((await dono.chamar('GET', `${url}&usuario=${id('dono', 'b')}`)).corpo.acessos.length, 0);
  const comum = navegador();
  await comum.entrar('administrativo@a.teste');
  assert.equal((await comum.chamar('GET', url)).status, 403);
  for (const n of [dono, comum]) await n.chamar('POST', '/api/auth/sair');
});
