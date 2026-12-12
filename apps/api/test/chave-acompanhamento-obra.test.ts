// Chave de acompanhamento da obra (integração com o Agrega Incorporadoras). Precisa de TEST_DATABASE_URL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obraA = '';
let obraB = '';

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_chave_obra');
  obraA = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-A', nome: 'Obra A' } })).corpo.obra.id;
  obraB = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { empresa: 'b', corpo: { codigo: 'OB-B', nome: 'Obra B' } })).corpo.obra.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const ler = (chave?: string) =>
  ctx.app.inject({ method: 'GET', url: '/api/integracoes/incorporadoras/obra', headers: chave ? { authorization: `Bearer ${chave}` } : {} });

test('sem chave ou com chave inventada: 401', { skip: semBanco }, async () => {
  assert.equal((await ler()).statusCode, 401);
  assert.equal((await ler('agr_obra_' + 'x'.repeat(32))).statusCode, 401);
  assert.equal((await ler('qualquer')).statusCode, 401);
});

test('gera a chave, lê o resumo sem login e só o hash fica no banco', { skip: semBanco }, async () => {
  assert.deepEqual((await ctx.pedir('dono', 'GET', `/api/eng/obras/${obraA}/chave-acompanhamento`)).corpo, { ativa: false });
  const g = await ctx.pedir('dono', 'POST', `/api/eng/obras/${obraA}/chave-acompanhamento`);
  assert.equal(g.status, 200, JSON.stringify(g.corpo));
  assert.match(g.corpo.chave, /^agr_obra_[A-Za-z0-9_-]{32}$/);
  const r = await ler(g.corpo.chave);
  assert.equal(r.statusCode, 200, r.body);
  const corpo = JSON.parse(r.body);
  assert.equal(corpo.obra.nome, 'Obra A');
  assert.equal(corpo.avancoFisico, 0);
  assert.equal(r.headers['cache-control'], 'no-store');
  const linhas = (await ctx.banco.query('SELECT chave_hash, prefixo, ultimo_uso_em FROM obra_chaves_acompanhamento WHERE obra_id = $1', [obraA])).rows;
  assert.equal(linhas.length, 1);
  assert.ok(!JSON.stringify(linhas).includes(g.corpo.chave));
  assert.ok(linhas[0].ultimo_uso_em);
  const st = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obraA}/chave-acompanhamento`)).corpo;
  assert.equal(st.ativa, true);
  assert.equal(st.chave, undefined);
});

test('gerar outra chave revoga a anterior', { skip: semBanco }, async () => {
  const velha = (await ctx.pedir('dono', 'POST', `/api/eng/obras/${obraA}/chave-acompanhamento`)).corpo.chave;
  const nova = (await ctx.pedir('dono', 'POST', `/api/eng/obras/${obraA}/chave-acompanhamento`)).corpo.chave;
  assert.equal((await ler(velha)).statusCode, 401);
  assert.equal((await ler(nova)).statusCode, 200);
});

test('revogar derruba a chave', { skip: semBanco }, async () => {
  const chave = (await ctx.pedir('dono', 'POST', `/api/eng/obras/${obraA}/chave-acompanhamento`)).corpo.chave;
  assert.equal((await ctx.pedir('dono', 'DELETE', `/api/eng/obras/${obraA}/chave-acompanhamento`)).status, 200);
  assert.equal((await ler(chave)).statusCode, 401);
  assert.equal((await ctx.pedir('dono', 'GET', `/api/eng/obras/${obraA}/chave-acompanhamento`)).corpo.ativa, false);
});

test('a chave de uma obra não abre outra, e outra empresa não mexe na chave', { skip: semBanco }, async () => {
  const chaveA = (await ctx.pedir('dono', 'POST', `/api/eng/obras/${obraA}/chave-acompanhamento`)).corpo.chave;
  const chaveB = (await ctx.pedir('dono', 'POST', `/api/eng/obras/${obraB}/chave-acompanhamento`, { empresa: 'b' })).corpo.chave;
  assert.equal(JSON.parse((await ler(chaveA)).body).obra.nome, 'Obra A');
  assert.equal(JSON.parse((await ler(chaveB)).body).obra.nome, 'Obra B');
  assert.equal((await ctx.pedir('dono', 'POST', `/api/eng/obras/${obraB}/chave-acompanhamento`)).status, 404);
  assert.equal((await ctx.pedir('dono', 'DELETE', `/api/eng/obras/${obraB}/chave-acompanhamento`)).status, 404);
  assert.equal((await ler(chaveB)).statusCode, 200);
});

test('só dono e gestor gerenciam a chave', { skip: semBanco }, async () => {
  for (const perfil of ['mestre_obra', 'engenheiro_obra', 'financeiro', 'comprador'] as const) {
    assert.equal((await ctx.pedir(perfil, 'POST', `/api/eng/obras/${obraA}/chave-acompanhamento`)).status, 403, perfil);
  }
  assert.equal((await ctx.pedir('gestor', 'GET', `/api/eng/obras/${obraA}/chave-acompanhamento`)).status, 200);
  assert.equal((await ctx.pedir(null, 'POST', `/api/eng/obras/${obraA}/chave-acompanhamento`)).status, 401);
});
