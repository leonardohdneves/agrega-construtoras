// Registro de atividades: quem fez, o responsável (pessoa designada) e a hora de cada ação, o relatório e o
// bloqueio de alterar ou apagar o registro. Os testes com banco pulam sem TEST_DATABASE_URL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';
import { itemDoRegistro, responsavelDoRegistro } from '../src/auditoria.ts';
import { descreverRota } from '../src/lib/registroAtividades.ts';
import { resumoAlteracoes } from '../src/lib/resumoAlteracoes.ts';

const ID = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

test('responsável: nome escrito, id de usuário ou de colaborador, nessa ordem', () => {
  assert.deepEqual(responsavelDoRegistro({ responsavel: 'Carlos' }), { nome: 'Carlos' });
  assert.deepEqual(responsavelDoRegistro({ responsavel_id: ID, responsavel: 'Carlos' }), { id: ID, tabela: 'usuarios' });
  assert.deepEqual(responsavelDoRegistro({ colaborador_id: ID }), { id: ID, tabela: 'motoristas' });
  assert.deepEqual(responsavelDoRegistro({ vendedorId: ID }), { id: ID, tabela: 'usuarios' });
  // O depois vale mais que o antes; sem designação, nada (a gravação usa quem fez).
  assert.deepEqual(responsavelDoRegistro({ responsavel: 'Novo' }, { responsavel: 'Antigo' }), { nome: 'Novo' });
  assert.equal(responsavelDoRegistro({ nome: 'Obra X' }), null);
  assert.equal(responsavelDoRegistro({ responsavel_id: 'não é id' }), null);
});

test('item: número, código ou nome do registro', () => {
  assert.equal(itemDoRegistro({ numero: 12, descricao: 'Cimento' }), 'nº 12 · Cimento');
  assert.equal(itemDoRegistro({ codigo: 'OB-01', nome: 'Residencial' }), 'OB-01 · Residencial');
  assert.equal(itemDoRegistro({ placa: 'ABC1D23' }), 'ABC1D23');
  assert.equal(itemDoRegistro({ valor: 3 }), null);
});

test('o que mudou: só os campos alterados, sem ids e datas internas', () => {
  assert.equal(resumoAlteracoes({ id: 1, status: 'rascunho', valor_centavos: 1000 }, { id: 1, status: 'aprovado', valor_centavos: 1000 }), 'Status: rascunho → aprovado');
  assert.match(resumoAlteracoes({ total_centavos: 1000 }, { total_centavos: 2500 }), /^Total: R\$\s?10,00 → R\$\s?25,00$/);
  assert.equal(resumoAlteracoes({ obra_id: ID }, { obra_id: '9f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' }), 'Obra: trocado');
  assert.equal(resumoAlteracoes(null, { nome: 'Pedro', ativo: true, empresa_id: ID }), 'Nome: Pedro; Ativo: sim');
  assert.equal(resumoAlteracoes(null, null), '');
});

test('linha genérica: ação, cadastro e id tirados da rota', () => {
  assert.deepEqual(descreverRota('POST', '/api/sup/pedidos/:id/aprovar', { id: 'x' }), { acao: 'aprovar', entidade: 'pedidos', entidadeId: 'x' });
  assert.deepEqual(descreverRota('POST', '/api/eng/obras', {}), { acao: 'criar', entidade: 'obras', entidadeId: '' });
  assert.deepEqual(descreverRota('PUT', '/api/eng/obras/:id', { id: 'o1' }), { acao: 'alterar', entidade: 'obras', entidadeId: 'o1' });
  assert.deepEqual(descreverRota('DELETE', '/api/eng/obras/:obraId/fotos/:id', { obraId: 'o1', id: 'f1' }), { acao: 'excluir', entidade: 'fotos', entidadeId: 'f1' });
  assert.deepEqual(descreverRota('POST', '/api/eng/obras/:id/saidas-material', { id: 'o1' }), { acao: 'criar', entidade: 'saidas_material', entidadeId: 'o1' });
});

let ctx: ContextoTeste;
before(async () => {
  if (!semBanco) ctx = await prepararAppTeste('teste_registro_atividades');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('uma ação grava quem fez e aparece no relatório', { skip: semBanco }, async () => {
  const criada = await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-REG', nome: 'Obra do registro' } });
  assert.ok(criada.status < 300, JSON.stringify(criada.corpo));
  const r = await ctx.pedir('dono', 'GET', '/api/rel/configuracoes/atividades?quem=dono%20A');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const linha = r.corpo.linhas.find((l: { cadastro: string }) => l.cadastro === 'obras');
  assert.ok(linha, JSON.stringify(r.corpo.linhas));
  assert.equal(linha.quem, 'dono A');
  assert.equal(linha.responsavel, 'dono A'); // ninguém designado: o responsável é quem fez
  assert.match(linha.item ?? '', /OB-REG/);
  assert.ok(r.corpo.opcoes.quem.includes('dono A'));
});

test('o relatório é só de dono e gestor, e cada empresa vê o seu', { skip: semBanco }, async () => {
  assert.equal((await ctx.pedir('financeiro', 'GET', '/api/rel/configuracoes/atividades')).status, 403);
  const b = await ctx.pedir('dono', 'GET', '/api/rel/configuracoes/atividades', { empresa: 'b' });
  assert.equal(b.status, 200);
  assert.ok(!JSON.stringify(b.corpo).includes('OB-REG'));
});

test('o registro não pode ser alterado nem apagado', { skip: semBanco }, async () => {
  await assert.rejects(ctx.banco.query('UPDATE auditoria SET usuario_nome = $1', ['outra pessoa']), /não pode ser alterado nem apagado/);
  await assert.rejects(ctx.banco.query('DELETE FROM auditoria'), /não pode ser alterado nem apagado/);
});
