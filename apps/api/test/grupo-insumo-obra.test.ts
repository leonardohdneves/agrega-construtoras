// Grupo do cadastro nos insumos da obra: na cópia da tabela de referência e na edição do insumo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra: string;
let tabela: string;
let insumo: string;
let grupo: string;
let outroGrupo: string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_grupo_insumo_obra');
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-GI', nome: 'Obra grupos' } })).corpo.obra.id as string;
  tabela = (await ctx.pedir('dono', 'POST', '/api/eng/tabelas', { corpo: { fonte: 'proprio', nome: 'Própria grupos', uf: null, mesReferencia: null, desonerado: false, csv: null } })).corpo.tabela.id as string;
  insumo = (await ctx.pedir('dono', 'POST', `/api/eng/tabelas/${tabela}/itens`, { corpo: { tipo: 'insumo', descricao: 'Cabo flexível 35 mm²', unidade: 'm', preco: 9 } })).corpo.id as string;
  grupo = (await ctx.pedir('dono', 'POST', '/api/eng/insumo-grupos', { corpo: { nome: 'Elétrica' } })).corpo.id as string;
  outroGrupo = (await ctx.pedir('dono', 'POST', '/api/eng/insumo-grupos', { corpo: { nome: 'Hidráulica' } })).corpo.id as string;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const itemDaObra = async () => (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/itens`)).corpo.itens.find((i: { descricao: string }) => i.descricao === 'Cabo flexível 35 mm²');

test('cópia da tabela leva o grupo do cadastro para o insumo da obra', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/importar`, { corpo: { tabelaId: tabela, insumoIds: [insumo], composicaoIds: [], grupoInsumoId: grupo } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.importados.insumos, 1);
  const item = await itemDaObra();
  assert.equal(item.grupoInsumoId, grupo);
});

test('edição troca e remove o grupo sem marcar o preço como editado', { skip: semBanco }, async () => {
  const item = await itemDaObra();
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/eng/obras/${obra}/itens/${item.id}`, { corpo: { grupoInsumoId: outroGrupo } })).status, 200);
  let atual = await itemDaObra();
  assert.equal(atual.grupoInsumoId, outroGrupo);
  assert.equal(atual.editado, false);

  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/eng/obras/${obra}/itens/${item.id}`, { corpo: { grupoInsumoId: null } })).status, 200);
  atual = await itemDaObra();
  assert.equal(atual.grupoInsumoId, null);
});

test('grupo de outra empresa ou inexistente é recusado', { skip: semBanco }, async () => {
  const item = await itemDaObra();
  const inexistente = '00000000-0000-4000-8000-000000000000';
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/eng/obras/${obra}/itens/${item.id}`, { corpo: { grupoInsumoId: inexistente } })).status, 400);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/importar`, { corpo: { tabelaId: tabela, insumoIds: [], composicaoIds: [], grupoInsumoId: inexistente } })).status, 400);
  const criado = await ctx.pedir('dono', 'POST', '/api/eng/insumo-grupos', { corpo: { nome: 'Outra empresa' }, empresa: 'b' });
  assert.equal(criado.status, 201, JSON.stringify(criado.corpo));
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/eng/obras/${obra}/itens/${item.id}`, { corpo: { grupoInsumoId: criado.corpo.id } })).status, 400);
});
