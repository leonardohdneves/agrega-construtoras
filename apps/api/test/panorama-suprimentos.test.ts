// Painel do gestor, aba Suprimentos: a etapa, o valor e o destino de cada solicitação acompanham o andamento da compra.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let id = '';
const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_panorama_sup');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  const planoConta = await um(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a]);
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra do panorama' } })).corpo.obra.id as string;
  const servico = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade) VALUES ($1, 'composicao', 'S-1', 'Consultoria técnica', 'mês') RETURNING id`, [obra]);
  const hora = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos, grupo) VALUES ($1, 'insumo', 'M-1', 'Engenheiro', 'h', 8000, 'Mao_obra') RETURNING id`, [obra]);
  await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, 1)', [servico, hora]);
  const no = await um(`INSERT INTO indireto_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'tarefa', '1', 'Engenharia') RETURNING id`, [obra]);
  await ctx.banco.query('INSERT INTO indireto_itens (obra_id, no_id, obra_item_id, quantidade) VALUES ($1, $2, $3, 12)', [obra, no, servico]);
  const r = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', { corpo: { tipo: 'servico', obraId: obra, planoContaId: planoConta, escopo: 'tecnico', necessidade: '2020-01-10', itens: [{ obraItemId: servico, indiretoNoId: no, quantidade: 3 }] } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  id = r.corpo.solicitacao.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const linha = async () => {
  const r = await ctx.pedir('gestor', 'GET', '/api/sup/panorama');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  return r.corpo.solicitacoes.find((s: { id: string }) => s.id === id);
};

test('acompanha a solicitação: preenchimento, cotação e contrato', { skip: semBanco }, async () => {
  let l = await linha();
  assert.equal(l.grupo, 'sem_cotacao');
  assert.equal(l.situacao, 'Em preenchimento');
  assert.equal(l.tipo, 'servico');
  assert.deepEqual([l.valor, l.valorTipo], [240, 'estimado']);
  assert.ok(l.diasPrazo < 0, 'prazo vencido');
  assert.equal(l.destino, `/sup/solicitacoes-servico/${id}`);

  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${id}/finalizar`)).status, 200);
  assert.equal((await linha()).situacao, 'Sem cotação');

  const f = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Consultoria Ltda' } })).corpo.fornecedor.id as string;
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: id, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: [f] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  l = await linha();
  assert.deepEqual([l.grupo, l.detalhe, l.destino], ['em_cotacao', '0 de 1 fornecedor respondeu', `/sup/cotacoes/${cotacao}`]);

  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${det.fornecedores[0].id}`, { corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos: [{ itemId: det.itens[0].id, precoUnitario: 100 }] } });
  l = await linha();
  assert.deepEqual([l.valor, l.valorTipo], [300, 'menor preço']);

  await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/vencedores`, { corpo: { menorPreco: true } });
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/cotacoes/${cotacao}/concluir`)).status, 200);
  l = await linha();
  assert.deepEqual([l.valor, l.valorTipo], [300, 'contrato']);
  assert.match(l.destino, /^\/sup\/contratos\//);

  await ctx.banco.query(`UPDATE contratos SET status = 'aguardando_aprovacao' WHERE solicitacao_id = $1`, [id]);
  assert.equal((await linha()).grupo, 'para_aprovar');
  await ctx.banco.query(`UPDATE contratos SET status = 'vigente' WHERE solicitacao_id = $1`, [id]);
  assert.equal((await linha()).situacao, 'Em execução');
  await ctx.banco.query(`UPDATE contratos SET status = 'encerrado' WHERE solicitacao_id = $1`, [id]);
  l = await linha();
  assert.deepEqual([l.grupo, l.etapa, l.diasPrazo], ['concluida', 5, null]);
});

test('só dono e gestor; outra empresa não vê', { skip: semBanco }, async () => {
  assert.equal((await ctx.pedir('comprador', 'GET', '/api/sup/panorama')).status, 403);
  const b = await ctx.pedir('dono', 'GET', '/api/sup/panorama', { empresa: 'b' });
  assert.equal(b.corpo.solicitacoes.length, 0);
});
