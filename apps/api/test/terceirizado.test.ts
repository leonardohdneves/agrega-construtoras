// Perfil terceirizado: só enxerga as OS dos contratos dele e nada mais do sistema.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra = '';
let contratoId = '';
let osId = '';
const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;
const canteiro = () => `/api/eng/obras/${obra}/canteiro`;
const minhas = async () => (await ctx.pedir('terceirizado', 'GET', '/api/terceiro/os')).corpo.os;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_terceirizado');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  const plano = await um(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a]);
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra' } })).corpo.obra.id as string;
  const tarefa = await um(`INSERT INTO eap_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Alvenaria') RETURNING id`, [obra]);
  const fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Alvenaria Norte' } })).corpo.fornecedor.id as string;
  contratoId = await um(
    `INSERT INTO contratos (empresa_id, numero, fornecedor_id, objeto, inicio, plano_conta_id, status, obra_id) VALUES ($1, 1, $2, 'Alvenaria', '2026-01-01', $3, 'vigente', $4) RETURNING id`,
    [ctx.empresas.a, fornecedor, plano, obra],
  );
  const item = await um(`INSERT INTO contratos_itens (empresa_id, contrato_id, descricao, unidade, quantidade, preco_unitario_centavos, eap_no_id) VALUES ($1, $2, 'Alvenaria', 'm2', 500, 9000, $3) RETURNING id`, [ctx.empresas.a, contratoId, tarefa]);
  await ctx.pedir('dono', 'PUT', `${canteiro()}/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: null, obra: true }] } });
  const frente = (await ctx.pedir('dono', 'GET', `${canteiro()}/centrais/obra/kanban`)).corpo.colunas[0].frentes[0].id;
  osId = (await ctx.pedir('dono', 'POST', `${canteiro()}/centrais/obra/frentes/${frente}/os`, { corpo: { contratoItemId: item, quantidade: 100 } })).corpo.os.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('terceirizado não entra em nenhuma outra área', { skip: semBanco }, async () => {
  for (const url of ['/api/empresa', '/api/eng/obras', '/api/sup/contratos', '/api/usuarios', '/api/mural/painel', '/api/fin/resumo', `${canteiro()}/relatorio-os`, '/api/eng/canteiro/panorama'])
    assert.equal((await ctx.pedir('terceirizado', 'GET', url)).status, 403, url);
  assert.equal((await ctx.pedir('terceirizado', 'GET', '/api/auth/eu')).status, 200);
  assert.equal((await ctx.pedir('dono', 'GET', '/api/terceiro/os')).status, 403);
});

test('vê a OS só depois de ligado ao contrato, sem preços, e a engenharia acompanha o retorno', { skip: semBanco }, async () => {
  assert.equal((await minhas()).length, 0);
  assert.equal((await ctx.pedir('terceirizado', 'POST', `/api/terceiro/os/${osId}/iniciar`)).status, 404);
  const usuario = await um(`SELECT id FROM usuarios WHERE empresa_id = $1 AND perfil = 'terceirizado'`, [ctx.empresas.a]);
  const r = await ctx.pedir('dono', 'PATCH', `/api/usuarios/${usuario}`, { corpo: { contratoIds: [contratoId], administrador: true } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.usuario.administrador, false);

  const [os] = await minhas();
  assert.deepEqual([os.id, os.nova, os.quantidade, os.unidade], [osId, true, 100, 'm2']);
  assert.doesNotMatch(JSON.stringify(os), /preco|valor|saldo|9000/i);
  assert.equal((await minhas())[0].nova, false);

  assert.equal((await ctx.pedir('terceirizado', 'POST', `/api/terceiro/os/${osId}/problema`, { corpo: { texto: 'Falta bloco na obra' } })).status, 200);
  assert.equal((await ctx.pedir('dono', 'GET', `${canteiro()}/relatorio-os`)).corpo.os[0].problema, 'Falta bloco na obra');
  assert.equal((await ctx.pedir('terceirizado', 'POST', `/api/terceiro/os/${osId}/iniciar`)).status, 200);
  assert.equal((await ctx.pedir('terceirizado', 'POST', `/api/terceiro/os/${osId}/concluir`, { corpo: {} })).status, 200);

  const painel = (await ctx.pedir('dono', 'GET', '/api/eng/canteiro/panorama')).corpo;
  assert.deepEqual([painel.os[0].status, painel.os[0].conclusaoInformada, painel.os[0].problema], ['em_execucao', true, null]);
});
