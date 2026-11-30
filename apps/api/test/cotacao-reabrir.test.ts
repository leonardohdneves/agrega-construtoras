// Reabrir cotação concluída: só dono e gestor; cancela os pedidos gerados, se não houve recebimento nem nota.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let solicitacao: string;
let fornecedor: string;
let cotacao: string;

const pedidosDa = async () => (await ctx.banco.query('SELECT id, status FROM pedidos_compra WHERE cotacao_id = $1 ORDER BY numero', [cotacao])).rows as { id: string; status: string }[];
const reabrir = (perfil: 'dono' | 'gestor' | 'comprador') => ctx.pedir(perfil, 'POST', `/api/sup/cotacoes/${cotacao}/reabrir`);
// Preço, decisão e conclusão na cotação atual (gera os pedidos).
const decidirEConcluir = async () => {
  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  const r = await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${det.fornecedores[0].id}`, {
    corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos: [{ itemId: det.itens[0].id, precoUnitario: 10, unidade: null }] },
  });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/vencedores`, { corpo: { menorPreco: true } })).status, 200);
  const concluir = await ctx.pedir('dono', 'POST', `/api/sup/cotacoes/${cotacao}/concluir`);
  assert.equal(concluir.status, 200, JSON.stringify(concluir.corpo));
};
const novaCotacao = async () => {
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: solicitacao, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: [fornecedor] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  return c.corpo.cotacao?.id ?? c.corpo.id;
};

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_cotacao_reabrir');
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-RE', nome: 'Obra reabrir' } })).corpo.obra.id as string;
  await ctx.banco.query(`UPDATE obras SET nivel_apropriacao = 'obra' WHERE id = $1`, [obra]);
  const item = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'RE1', 'Cimento', 'sc', 3500) RETURNING id`, [obra])).rows[0].id;
  const sol = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', {
    corpo: { obraId: obra, data: '2026-11-02', necessidade: null, observacao: null, itens: [{ obraItemId: item, eapNoId: null, quantidade: 5, unidade: null, dataNecessaria: null, observacao: null }] },
  });
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  solicitacao = sol.corpo.solicitacao?.id ?? sol.corpo.id;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${solicitacao}/finalizar`)).status, 200);
  fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Fornecedor reabrir' } })).corpo.fornecedor.id as string;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('cotação aberta não pode ser reaberta', { skip: semBanco }, async () => {
  cotacao = await novaCotacao();
  assert.equal((await reabrir('dono')).status, 409);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/cotacoes/${cotacao}/cancelar`)).status, 200);
});

test('comprador é recusado; dono reabre a cotação concluída e os pedidos são cancelados', { skip: semBanco }, async () => {
  cotacao = await novaCotacao();
  await decidirEConcluir();
  assert.ok((await pedidosDa()).length > 0, 'a conclusão gerou pedidos');
  assert.equal((await reabrir('comprador')).status, 403);
  const r = await reabrir('dono');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.cotacao.status, 'aberta');
  assert.ok((await pedidosDa()).every((p) => p.status === 'cancelado'));
});

test('gestor reabre de novo, e a cotação pode ser concluída outra vez', { skip: semBanco }, async () => {
  await decidirEConcluir();
  const r = await reabrir('gestor');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.cotacao.status, 'aberta');
  await decidirEConcluir();
  assert.ok((await pedidosDa()).some((p) => p.status !== 'cancelado'), 'novos pedidos ativos');
});

test('pedido recebido ou com nota lançada impede a reabertura', { skip: semBanco }, async () => {
  const pedido = (await pedidosDa()).find((p) => p.status !== 'cancelado')!;
  await ctx.banco.query("UPDATE pedidos_compra SET status = 'recebido' WHERE id = $1", [pedido.id]);
  assert.equal((await reabrir('dono')).status, 409);
  await ctx.banco.query("UPDATE pedidos_compra SET status = 'aprovado' WHERE id = $1", [pedido.id]);

  await ctx.banco.query(
    `INSERT INTO notas_fiscais (empresa_id, data_emissao, competencia, pedido_id, status) VALUES ($1, '2026-11-05', '2026-11-01', $2, 'confirmada')`,
    [ctx.empresas.a, pedido.id],
  );
  const r = await reabrir('dono');
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /tem nota lançada/);
});
