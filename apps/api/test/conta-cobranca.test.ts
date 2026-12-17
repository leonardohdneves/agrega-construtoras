// Integração com o Agrega Conta: criação da empresa com a senha do cadastro e bloqueio por atraso (somente leitura).
// Rode com `npm run test:banco -w apps/api`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomBytes, scryptSync } from 'node:crypto';
import { hashDoContaParaErp } from '../src/lib/conta.ts';
import { conferirSenha } from '../src/lib/senha.ts';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

test('hash do Conta vira o formato do ERP e confere com a senha', async () => {
  const sal = randomBytes(16);
  const h = `scrypt$${sal.toString('base64')}$${scryptSync('senhaforte1', sal, 64).toString('base64')}`;
  const erp = hashDoContaParaErp(h);
  assert.ok(erp);
  assert.ok(await conferirSenha('senhaforte1', erp!));
  assert.ok(!(await conferirSenha('outra-senha', erp!)));
  assert.equal(hashDoContaParaErp('scrypt$x$y'), null);
});

let ctx: ContextoTeste;
let conta: Server;
let regras = { podeEditar: true, podeVer: true, faixa: null as string | null, popupNoLogin: false, motivo: 'ok' };
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_conta_cobranca');
  conta = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ vinculado: true, situacao: 'x', diasAtraso: 12, regras }));
  });
  await new Promise<void>((ok) => conta.listen(0, '127.0.0.1', ok));
  process.env.CONTA_URL = `http://127.0.0.1:${(conta.address() as { port: number }).port}`;
  process.env.CONTA_APP_KEY = 'chave-de-teste-do-conta-0123456789';
});
after(async () => {
  delete process.env.CONTA_URL;
  delete process.env.CONTA_APP_KEY;
  conta?.close();
  if (ctx) await ctx.fechar();
});

const chamar = (url: string, metodo: 'GET' | 'POST', chave: string | null, corpo?: unknown) =>
  ctx.app.inject({ method: metodo, url, headers: chave ? { 'x-app-key': chave } : {}, ...(corpo ? { payload: corpo as object } : {}) });

test('criar-empresa exige a chave do Conta', { skip: semBanco }, async () => {
  assert.equal((await chamar('/api/conta/empresas', 'GET', null)).statusCode, 401);
  assert.equal((await chamar('/api/conta/empresas', 'GET', 'errada')).statusCode, 401);
  assert.equal((await chamar('/api/conta/empresas', 'GET', 'chave-de-teste-do-conta-0123456789')).statusCode, 200);
});

test('criar-empresa cria o dono com a senha do cadastro e ele consegue entrar', { skip: semBanco }, async () => {
  const sal = randomBytes(16);
  const senhaHash = `scrypt$${sal.toString('base64')}$${scryptSync('MinhaSenha123', sal, 64).toString('base64')}`;
  const r = await chamar('/api/conta/criar-empresa', 'POST', 'chave-de-teste-do-conta-0123456789', {
    nome: 'Construtora do Cadastro', cnpj: '11.444.777/0001-61', adminEmail: 'Dono@Cadastro.com', adminNome: 'Zé Dono', senhaHash, usuarios: 5,
  });
  assert.equal(r.statusCode, 201, r.body);
  // Nasce no Essencial (Engenharia, Financeiro e Suprimentos); o Conta envia em seguida o pacote contratado.
  const criada = (await ctx.banco.query('SELECT contrato_pacote, modulos_contratados, limite_obras, limite_usuarios FROM empresas WHERE id = $1', [JSON.parse(r.body).id])).rows[0];
  assert.equal(criada.contrato_pacote, 'essencial');
  assert.deepEqual([...criada.modulos_contratados].sort(), ['configuracoes', 'engenharia', 'financeiro', 'suprimentos']);
  assert.equal(criada.limite_obras, null);
  assert.equal(criada.limite_usuarios, 5);
  const dup = await chamar('/api/conta/criar-empresa', 'POST', 'chave-de-teste-do-conta-0123456789', { nome: 'Outra', cnpj: '11444777000161', adminEmail: 'x@y.com', senhaHash });
  assert.equal(dup.statusCode, 409);
  const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email: 'dono@cadastro.com', senha: 'MinhaSenha123' } });
  assert.equal(login.statusCode, 200, login.body);
  const errada = await ctx.app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email: 'dono@cadastro.com', senha: 'errada123' } });
  assert.equal(errada.statusCode, 401);
});

test('atraso de 10 dias ou mais: leitura passa, alteração é recusada com 402', { skip: semBanco }, async () => {
  regras = { podeEditar: false, podeVer: true, faixa: 'vermelha', popupNoLogin: true, motivo: 'atraso_10_dias' };
  // o cache do módulo guarda a resposta por 5 minutos: usa uma empresa que ainda não foi consultada
  const lista = await ctx.pedir('dono', 'GET', '/api/eng/obras');
  assert.equal(lista.status, 200);
  const criar = await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra bloqueada' } });
  assert.equal(criar.status, 402);
  const eu = await ctx.pedir('dono', 'GET', '/api/auth/eu');
  assert.equal(eu.status, 200);
  assert.equal(eu.corpo.cobranca.regras.popupNoLogin, true);
});
