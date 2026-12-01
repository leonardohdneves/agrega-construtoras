// Cadastro de unidades: nasce preenchido, não repete grafia, não exclui o que está em uso e muda a sigla nos itens.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let item: string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_unidades');
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-UD', nome: 'Obra' } })).corpo.obra.id as string;
  item = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'A1', 'Areia', 'M3', 100) RETURNING id`, [obra])).rows[0].id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const listar = async () => (await ctx.pedir('dono', 'GET', '/api/eng/unidades')).corpo.unidades as { id: string; sigla: string; apelidos: string[]; usos: number }[];
const corpo = (sigla: string, apelidos: string[] = []) => ({ sigla, nome: '', apelidos, ativo: true });

test('nasce com as unidades comuns; a grafia em uso vira apelido', { skip: semBanco }, async () => {
  const m3 = (await listar()).find((u) => u.sigla === 'm³')!;
  assert.ok(m3.apelidos.includes('m3'));
  assert.equal(m3.usos, 1);
});

test('não repete grafia, não exclui em uso e a sigla nova vai para o item', { skip: semBanco }, async () => {
  assert.equal((await ctx.pedir('dono', 'POST', '/api/eng/unidades', { corpo: corpo('m3') })).status, 409);
  const nova = await ctx.pedir('dono', 'POST', '/api/eng/unidades', { corpo: corpo('fardo') });
  assert.equal(nova.status, 201, JSON.stringify(nova.corpo));
  assert.equal((await ctx.pedir('dono', 'DELETE', `/api/eng/unidades/${nova.corpo.id}`)).status, 200);

  await ctx.banco.query(`UPDATE obra_itens SET unidade = 'm³' WHERE id = $1`, [item]);
  const m3 = (await listar()).find((u) => u.sigla === 'm³')!;
  assert.equal((await ctx.pedir('dono', 'DELETE', `/api/eng/unidades/${m3.id}`)).status, 409);
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/eng/unidades/${m3.id}`, { corpo: corpo('m3') })).status, 200);
  assert.equal((await ctx.banco.query('SELECT unidade FROM obra_itens WHERE id = $1', [item])).rows[0].unidade, 'm3');
});

test('outros perfis consultam, mas não cadastram', { skip: semBanco }, async () => {
  for (const perfil of ['comprador', 'financeiro', 'engenheiro_obra'] as const) {
    assert.equal((await ctx.pedir(perfil, 'GET', '/api/eng/unidades')).status, 200, perfil);
    assert.equal((await ctx.pedir(perfil, 'POST', '/api/eng/unidades', { corpo: corpo('x1') })).status, 403, perfil);
  }
});
