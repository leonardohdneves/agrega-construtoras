// Custos indiretos montados como planilha (EAP) com serviços da obra, sem BDI, entrando na formação do preço.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra: string;
let servico: string;
let outraObra: string;
let servicoDeOutra: string;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_planilha_indireta');
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra com indiretos' } })).corpo.obra.id as string;
  outraObra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Outra obra' } })).corpo.obra.id as string;
  const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;
  const insumo = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'I-VIG', 'Vigia', 'mês', 300000) RETURNING id`, [obra]);
  servico = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'composicao', 'S-VIG', 'Vigilância do canteiro', 'mês', 0) RETURNING id`, [obra]);
  await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, 1)', [servico, insumo]);
  servicoDeOutra = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'composicao', 'S-X', 'Serviço de outra obra', 'un', 100) RETURNING id`, [outraObra]);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const url = (sufixo = '') => `/api/eng/obras/${obra}/planilha-indireta${sufixo}`;

test('custo indireto: planilha com serviço da obra, total sem BDI e reflexo na formação do preço', { skip: semBanco }, async () => {
  const etapa = (await ctx.pedir('dono', 'POST', url(), { corpo: { nivel: 'etapa', paiId: null, descricao: 'Canteiro' } })).corpo.id as string;
  const semServico = await ctx.pedir('dono', 'POST', url(), { corpo: { nivel: 'etapa', paiId: null, descricao: 'Etapa com serviço', itemId: servico, quantidade: 1 } });
  assert.equal(semServico.status, 400, 'serviço só em Tarefa');
  const foraDaObra = await ctx.pedir('dono', 'POST', url(), { corpo: { nivel: 'tarefa', paiId: etapa, itemId: servicoDeOutra, quantidade: 1 } });
  assert.equal(foraDaObra.status, 400, 'serviço de outra obra não entra');
  const tarefa = await ctx.pedir('dono', 'POST', url(), { corpo: { nivel: 'tarefa', paiId: etapa, descricao: 'Vigia', itemId: servico, quantidade: 6 } });
  assert.equal(tarefa.status, 201, JSON.stringify(tarefa.corpo));

  const lista = (await ctx.pedir('dono', 'GET', url())).corpo;
  assert.equal(lista.precoTotal, 18000, '6 meses × R$ 3.000,00');
  const linhaTarefa = lista.linhas.find((l: { nivel: string }) => l.nivel === 'tarefa');
  assert.equal(linhaTarefa.servico.precoUnitario, 3000);
  assert.equal(lista.linhas.find((l: { id: string }) => l.id === etapa).precoTotal, 18000, 'a etapa soma o que está abaixo');

  // A planilha do custo direto não recebe essas linhas.
  assert.equal((await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/planilha`)).corpo.linhas.length, 0);

  // Entra na formação do preço: sem direto, só o indireto aparece; com 10% de administração, a base cresce.
  await ctx.pedir('dono', 'PUT', `/api/eng/obras/${obra}/composicao`, { corpo: { administracao: 10, imprevistos: 0, cdi: 0, lucro: 0, impostos: [] } });
  const comp = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/composicao`)).corpo;
  assert.equal(comp.indireto, 18000);
  assert.equal(comp.formacao.administracao, 1800);

  // O serviço em uso não pode ser tirado da obra.
  const tira = await ctx.pedir('dono', 'DELETE', `/api/eng/obras/${obra}/itens/${servico}`);
  assert.equal(tira.status, 409);
});

test('custo indireto: editar quantidade, mover, copiar e excluir mantêm a numeração', { skip: semBanco }, async () => {
  const antes = (await ctx.pedir('dono', 'GET', url())).corpo.linhas as { id: string; nivel: string; codigo: string; servico: { quantidade: number } | null }[];
  const tarefa = antes.find((l) => l.nivel === 'tarefa')!;
  assert.equal((await ctx.pedir('dono', 'PUT', url(`/${tarefa.id}`), { corpo: { quantidade: 12 } })).status, 200);
  assert.equal((await ctx.pedir('dono', 'GET', url())).corpo.precoTotal, 36000);

  const segunda = (await ctx.pedir('dono', 'POST', url(), { corpo: { nivel: 'etapa', paiId: null, descricao: 'Mobilização' } })).corpo.id as string;
  assert.equal((await ctx.pedir('dono', 'POST', url(`/${segunda}/mover`), { corpo: { direcao: 'cima' } })).status, 200);
  const movidas = (await ctx.pedir('dono', 'GET', url())).corpo.linhas as { id: string; codigo: string }[];
  assert.equal(movidas.find((l) => l.id === segunda)!.codigo, '1');

  const cola = await ctx.pedir('dono', 'POST', url('/colar'), { corpo: { ids: [tarefa.id], antesDeId: tarefa.id } });
  assert.equal(cola.status, 200, JSON.stringify(cola.corpo));
  assert.equal((await ctx.pedir('dono', 'GET', url())).corpo.precoTotal, 72000, 'a cópia leva o serviço e a quantidade');

  const lista = (await ctx.pedir('dono', 'GET', url())).corpo.linhas as { id: string; nivel: string; paiId: string | null }[];
  const canteiro = lista.find((l) => l.nivel === 'etapa' && l.id !== segunda)!;
  assert.equal((await ctx.pedir('dono', 'DELETE', url(`/${canteiro.id}`))).status, 409, 'etapa com linhas abaixo');
  const lote = await ctx.pedir('dono', 'POST', url('/excluir-lote'), { corpo: { ids: [canteiro.id] } });
  assert.equal(lote.status, 200);
  const depois = (await ctx.pedir('dono', 'GET', url())).corpo;
  assert.equal(depois.precoTotal, 0);
  assert.deepEqual(depois.linhas.map((l: { codigo: string }) => l.codigo), ['1']);
});
