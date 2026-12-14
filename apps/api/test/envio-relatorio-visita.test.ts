import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra: string;
let visita: string;
const envios: { to: string[]; subject: string; html: string }[] = [];
const fetchOriginal = globalThis.fetch;

before(async () => {
  if (semBanco) return;
  process.env.RESEND_API_KEY = 'chave-teste';
  process.env.EMAIL_FROM = 'Agrega <avisos@agregaerp.com.br>';
  delete process.env.ANTHROPIC_API_KEY;
  globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      envios.push(JSON.parse(init!.body!));
      return new Response('{"id":"x"}', { status: 200 });
    }
    return fetchOriginal(url as string, init as RequestInit);
  }) as typeof fetch;
  ctx = await prepararAppTeste('teste_envio_visita');
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'VIS-9', nome: 'Residencial Aurora', tipo: 'acompanhamento' } })).corpo.obra.id;
  visita = (await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/visitas`, { corpo: { data: '2026-12-14', responsavel: 'Eng. Carla', observacoes: 'Concretagem acompanhada.' } })).corpo.id;
});
after(async () => {
  globalThis.fetch = fetchOriginal;
  if (ctx) await ctx.fechar();
});

test('contato do cliente, envio por e-mail, histórico e link público do relatório', { skip: semBanco }, async () => {
  const ruim = await ctx.pedir('dono', 'PUT', `/api/eng/obras/${obra}/contato-cliente`, { corpo: { nome: 'Marcos', email: 'sem-arroba' } });
  assert.equal(ruim.status, 400);
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/eng/obras/${obra}/contato-cliente`, { corpo: { nome: 'Marcos', email: 'Marcos@Cliente.com.br' } })).status, 200);

  const info = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/visitas/${visita}/envio`)).corpo;
  assert.equal(info.contato.email, 'marcos@cliente.com.br');
  assert.equal(info.emailAtivo, true);
  assert.equal(info.iaAtiva, false);
  assert.equal(info.donoAssinou, false);

  // Sem IA configurada, o pedido de sugestão é recusado com aviso claro.
  assert.equal((await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/visitas/${visita}/mensagem-ia`, { corpo: { tom: 'formal' } })).status, 503);

  assert.equal((await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/visitas/${visita}/enviar`, { corpo: { para: [], assunto: 'Relatório' } })).status, 400);
  const ok = await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/visitas/${visita}/enviar`, {
    corpo: { para: ['marcos@cliente.com.br'], copiaParaMim: true, assunto: 'Relatório da visita 1', mensagem: 'Olá, Marcos.' },
  });
  assert.equal(ok.status, 200);
  assert.equal(envios.length, 2); // cliente + cópia
  assert.deepEqual(envios[0].to, ['marcos@cliente.com.br']);
  const link = envios[0].html.match(/relatorio\/([A-Za-z0-9_-]{20,})/);
  assert.ok(link, 'o e-mail leva o link do relatório');

  const depois = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/visitas/${visita}/envio`)).corpo;
  assert.equal(depois.envios.length, 1);
  assert.equal(depois.envios[0].situacao, 'enviado');

  // Link público: sem login mostra o relatório; token errado não.
  const pub = await ctx.pedir(null, 'GET', `/api/relatorio-visita/${link![1]}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.corpo.visita.observacoes, 'Concretagem acompanhada.');
  assert.equal((await ctx.pedir(null, 'GET', `/api/relatorio-visita/${'x'.repeat(30)}`)).status, 404);

  // Outra empresa não envia nem vê o histórico desta visita.
  assert.equal((await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/visitas/${visita}/enviar`, { empresa: 'b', corpo: { para: ['a@b.com'], assunto: 'Relatório' } })).status, 404);
});

test('o cliente do contrato da obra vem do cadastro de clientes, com nome e e-mail', { skip: semBanco }, async () => {
  const antes = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/visitas/${visita}/envio`)).corpo;
  assert.equal(antes.cliente, null);
  const cl = (await ctx.banco.query(
    `INSERT INTO clientes (empresa_id, tipo_pessoa, razao_social, nome_fantasia, email) VALUES ($1, 'PJ', 'Aurora Incorporadora Ltda', 'Aurora Incorp', ' Contato@Aurora.com.br ') RETURNING id`,
    [ctx.empresas.a],
  )).rows[0].id;
  await ctx.banco.query(
    `INSERT INTO contratos_cliente (empresa_id, numero, cliente_id, obra_id, tipo, titulo, valor_total_centavos, origem) VALUES ($1, 1, $2, $3, 'acompanhamento', 'Acompanhamento Aurora', 100000, 'direto')`,
    [ctx.empresas.a, cl, obra],
  );
  const depois = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/visitas/${visita}/envio`)).corpo;
  assert.deepEqual(depois.cliente, { nome: 'Aurora Incorp', email: 'contato@aurora.com.br', empresa: true });
  // O nome do cliente do cadastro vai para a linha de assinatura do relatório (tela interna e link público).
  assert.equal((await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/visitas/${visita}`)).corpo.obra.cliente, 'Aurora Incorp');
  const token = (await ctx.banco.query('SELECT relatorio_token FROM obra_visitas WHERE id = $1', [visita])).rows[0].relatorio_token;
  assert.equal((await ctx.pedir(null, 'GET', `/api/relatorio-visita/${token}`)).corpo.obra.cliente, 'Aurora Incorp');
});
