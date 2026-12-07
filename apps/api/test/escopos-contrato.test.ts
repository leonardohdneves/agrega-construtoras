// Escopo do contrato: quem traz o material, quem pode executar OS e o saldo do insumo já contratado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra = '';
let plano = '';
let etapa = '';
let tarefa = '';
let bloco = '';
let comp = '';
const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_escopos_contrato');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  plano = await um(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a]);
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra' } })).corpo.obra.id as string;
  etapa = await um(`INSERT INTO eap_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Paredes') RETURNING id`, [obra]);
  tarefa = await um(`INSERT INTO eap_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1, $2, 'tarefa', '1.1', 'Alvenaria') RETURNING id`, [obra, etapa]);
  comp = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade) VALUES ($1, 'composicao', 'C1', 'Alvenaria', 'm2') RETURNING id`, [obra]);
  bloco = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, grupo, preco_centavos) VALUES ($1, 'insumo', 'I1', 'Bloco', 'un', 'MATERIAL', 100) RETURNING id`, [obra]);
  await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, 10)', [comp, bloco]);
  await ctx.banco.query('INSERT INTO orcamento_itens (obra_id, eap_no_id, obra_item_id, quantidade) VALUES ($1, $2, $3, 100)', [obra, tarefa, comp]);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

/** Solicitação → cotação → contrato; devolve o contrato gerado, já vigente. */
async function contratar(escopo: string, obraItemId: string, quantidade: number, extra: Record<string, unknown> = {}) {
  const sol = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', { corpo: { tipo: 'servico', obraId: obra, planoContaId: plano, escopo, itens: [{ obraItemId, eapNoId: etapa, quantidade, justificativa: 'Quantidade conferida na obra' }], ...extra } });
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  const id = sol.corpo.solicitacao.id as string;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${id}/finalizar`)).status, 200);
  const forn = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: `Fornecedor ${escopo}`, atuacao: ['mat', 'mo'] } })).corpo.fornecedor.id as string;
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: id, data: '2026-12-01', prazoResposta: null, observacao: null, fornecedorIds: [forn] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${det.fornecedores[0].id}`, { corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos: [{ itemId: det.itens[0].id, precoUnitario: 2, unidade: null }] } });
  await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/vencedores`, { corpo: { menorPreco: true } });
  const fim = await ctx.pedir('dono', 'POST', `/api/sup/cotacoes/${cotacao}/concluir`);
  assert.equal(fim.status, 200, JSON.stringify(fim.corpo));
  const k = (await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE cotacao_id = $1 RETURNING id, material_do_prestador", [cotacao])).rows[0];
  // A cotação não apropria no nó de tarefa: o item do contrato fica na etapa, acima do serviço.
  return k as { id: string; material_do_prestador: boolean };
}

test('insumo já contratado não volta para o saldo; contrato de material não executa OS', { skip: semBanco }, async () => {
  const saldo = async () => (await ctx.pedir('dono', 'GET', `/api/sup/referencia-orcamentaria?obraId=${obra}&obraItemId=${bloco}&eapNoId=${etapa}`)).corpo.referencia;
  assert.equal((await saldo()).saldo.quantidade, 1000);
  const mat = await contratar('mat', bloco, 600);
  assert.equal(mat.material_do_prestador, false, 'o material comprado entra no estoque: a trava continua valendo');
  const depois = await saldo();
  assert.deepEqual([depois.contratado.quantidade, depois.solicitado.quantidade, depois.saldo.quantidade], [600, 0, 400]);
  const demais = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', { corpo: { tipo: 'servico', obraId: obra, planoContaId: plano, escopo: 'mat', itens: [{ obraItemId: bloco, eapNoId: etapa, quantidade: 600 }] } });
  assert.equal(demais.status, 400, 'passar do saldo agora pede justificativa');

  const emp = await contratar('empreitada', comp, 100, { modalidade: 'unitarios' });
  assert.equal(emp.material_do_prestador, true);

  await ctx.pedir('dono', 'PUT', `/api/eng/obras/${obra}`, { corpo: { exigeMaterialInicio: true } });
  await ctx.pedir('dono', 'PUT', `/api/eng/obras/${obra}/canteiro/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: null, obra: true }] } });
  const frente = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/canteiro/centrais/obra/kanban`)).corpo.colunas[0].frentes[0].id;
  const base = `/api/eng/obras/${obra}/canteiro/centrais/obra`;
  const lista = (await ctx.pedir('dono', 'GET', `${base}/frentes/${frente}/contratos`)).corpo.contratos as { contratoItemId: string; fornecedor: string }[];
  assert.deepEqual(lista.map((x) => x.fornecedor), ['Fornecedor empreitada']);

  // Empreitada traz o material: a OS inicia sem baixa no estoque.
  const os = await ctx.pedir('dono', 'POST', `${base}/frentes/${frente}/os`, { corpo: { contratoItemId: lista[0].contratoItemId, quantidade: 10 } });
  assert.equal(os.status, 201, JSON.stringify(os.corpo));
  const ini = await ctx.pedir('dono', 'PATCH', `${base}/os/${os.corpo.os.id}`, { corpo: { status: 'em_execucao' } });
  assert.equal(ini.status, 200, JSON.stringify(ini.corpo));
});

test('OS em unidade diferente do serviço pede o material do serviço todo', { skip: semBanco }, async () => {
  await ctx.banco.query("UPDATE contratos SET material_do_prestador = false WHERE obra_id = $1", [obra]);
  await ctx.banco.query("UPDATE contratos_itens SET unidade = 'h' WHERE empresa_id = $1 AND obra_item_id = $2", [ctx.empresas.a, comp]);
  await ctx.banco.query(`INSERT INTO estoque_movimentos (empresa_id, obra_id, obra_item_id, eap_no_id, data, tipo, quantidade) VALUES ($1, $2, $3, $4, '2026-12-01', 'saida', 500)`, [ctx.empresas.a, obra, bloco, tarefa]);
  const os = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/canteiro/centrais/obra/kanban`)).corpo.colunas.flatMap((c: { frentes: { os: { materialPct: number }[] }[] }) => c.frentes.flatMap((f) => f.os));
  assert.equal(os[0].materialPct, 50);
});
