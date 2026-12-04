// Solicitação de serviço com tarefa de custo indireto: o item aponta para a planilha de indiretos da obra (e não para a EAP),
// com saldo próprio, e o vínculo segue para a cotação e o contrato.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra = '';
let planoConta = '';
let servico = '';
let etapaEap = '';
let tarefaDireta = '';
let tarefaIndireta = '';
const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_servico_indireto');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  planoConta = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra com indireto' } })).corpo.obra.id as string;
  await ctx.banco.query('UPDATE obras SET bdi_percentual = 20 WHERE id = $1', [obra]);
  servico = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'composicao', 'S-ADM', 'Engenheiro de obra (mês)', 'mês', 800000) RETURNING id`, [obra]);
  // O custo do serviço sai dos insumos da composição: 1 hora de engenheiro (R$ 80,00) por unidade.
  const hora = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos, grupo) VALUES ($1, 'insumo', 'M-ENG', 'Engenheiro', 'h', 8000, 'Mao_obra') RETURNING id`, [obra]);
  await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, 1)', [servico, hora]);
  // Orçamento direto (EAP) com o mesmo serviço: o saldo do indireto não pode se misturar com o dele.
  etapaEap = await um(`INSERT INTO eap_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Fundação') RETURNING id`, [obra]);
  tarefaDireta = await um(`INSERT INTO eap_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1, $2, 'tarefa', '1.1', 'Estacas') RETURNING id`, [obra, etapaEap]);
  await ctx.banco.query('INSERT INTO orcamento_itens (obra_id, eap_no_id, obra_item_id, quantidade) VALUES ($1, $2, $3, 50)', [obra, tarefaDireta, servico]);
  // Planilha de indiretos: etapa "Administração local" e a tarefa com 12 meses do serviço.
  const etapaInd = await um(`INSERT INTO indireto_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Administração local') RETURNING id`, [obra]);
  tarefaIndireta = await um(`INSERT INTO indireto_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1, $2, 'tarefa', '1.1', 'Engenharia') RETURNING id`, [obra, etapaInd]);
  await ctx.banco.query('INSERT INTO indireto_itens (obra_id, no_id, obra_item_id, quantidade) VALUES ($1, $2, $3, 12)', [obra, tarefaIndireta, servico]);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const corpo = (itens: unknown[]) => ({ tipo: 'servico', obraId: obra, planoContaId: planoConta, escopo: 'tecnico', itens });
const criar = (itens: unknown[]) => ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: corpo(itens) });
const referencia = async (q: Record<string, string>) => (await ctx.pedir('comprador', 'GET', `/api/sup/referencia-orcamentaria?${new URLSearchParams({ obraId: obra, obraItemId: servico, ...q })}`)).corpo.referencia;

test('o saldo do indireto vem da planilha de indiretos, separado do orçamento direto', { skip: semBanco }, async () => {
  const ind = await referencia({ indiretoNoId: tarefaIndireta });
  assert.equal(ind.orcado.quantidade, 12);
  assert.equal(ind.saldo.quantidade, 12);
  assert.equal(ind.precoUnitario, 80, 'o indireto vale pelo custo, sem BDI');
  assert.equal(ind.orcado.valor, 960);
  const dir = await referencia({ eapNoId: tarefaDireta });
  assert.equal(dir.orcado.quantidade, 50, 'o direto segue com o seu orçamento');
  assert.equal(dir.precoUnitario, 96, 'o direto leva o BDI da obra (20%)');
});

test('item com tarefa de indireto é aceito, aparece com o código "Ind." e consome o saldo do indireto', { skip: semBanco }, async () => {
  const r = await criar([{ obraItemId: servico, indiretoNoId: tarefaIndireta, quantidade: 5 }]);
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const item = r.corpo.solicitacao.itens[0];
  assert.equal(item.indiretoNoId, tarefaIndireta);
  assert.equal(item.eapNoId, null);
  assert.equal(item.eapCodigo, 'Ind. 1.1');
  const ind = await referencia({ indiretoNoId: tarefaIndireta });
  assert.equal(ind.solicitado.quantidade, 5);
  assert.equal(ind.saldo.quantidade, 7);
  const dir = await referencia({ eapNoId: tarefaDireta });
  assert.equal(dir.solicitado.quantidade, 0, 'o direto não conta a solicitação do indireto');
});

test('passar do saldo do indireto exige justificativa; tarefa de outra obra e EAP junto são recusadas', { skip: semBanco }, async () => {
  const sem = await criar([{ obraItemId: servico, indiretoNoId: tarefaIndireta, quantidade: 20 }]);
  assert.equal(sem.status, 400);
  assert.match(sem.corpo.erro, /saldo orçado/);
  const com = await criar([{ obraItemId: servico, indiretoNoId: tarefaIndireta, quantidade: 20, justificativa: 'Contrato de consultoria ampliado' }]);
  assert.equal(com.status, 201, JSON.stringify(com.corpo));
  assert.equal(com.corpo.solicitacao.itens[0].acimaSaldo, true);
  const dois = await criar([{ obraItemId: servico, indiretoNoId: tarefaIndireta, eapNoId: tarefaDireta, quantidade: 1 }]);
  assert.equal(dois.status, 400, 'ou EAP ou indireto');
  const outraObra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Outra obra' } })).corpo.obra.id as string;
  const noAlheio = await um(`INSERT INTO indireto_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'tarefa', '9', 'Alheia') RETURNING id`, [outraObra]);
  assert.equal((await criar([{ obraItemId: servico, indiretoNoId: noAlheio, quantidade: 1 }])).status, 400);
});

test('serviço da tarefa de indireto entra em escopo de equipamento, com a referência na unidade e no preço da planilha de indiretos', { skip: semBanco }, async () => {
  const antes = await referencia({ indiretoNoId: tarefaIndireta });
  const eq = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: { tipo: 'servico', obraId: obra, planoContaId: planoConta, escopo: 'eq', itens: [{ natureza: 'servico', obraItemId: servico, indiretoNoId: tarefaIndireta, quantidade: 1, justificativa: 'Saldo já usado pelos testes anteriores' }] } });
  assert.equal(eq.status, 201, JSON.stringify(eq.corpo));
  assert.equal(eq.corpo.solicitacao.itens[0].indiretoNoId, tarefaIndireta);
  assert.equal(antes.natureza, 'servico');
  assert.equal(antes.precoUnitario, 80);
  // Sem tarefa de indireto, serviço continua só na empreitada e nos serviços técnicos.
  const direto = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: { tipo: 'servico', obraId: obra, planoContaId: planoConta, escopo: 'eq', itens: [{ natureza: 'servico', obraItemId: servico, eapNoId: tarefaDireta, quantidade: 1 }] } });
  assert.equal(direto.status, 400);
});

test('o vínculo segue para a cotação e para o contrato gerado',{ skip: semBanco }, async () => {
  const sol = await criar([{ obraItemId: servico, indiretoNoId: tarefaIndireta, quantidade: 3, justificativa: 'Reforço da equipe técnica' }]);
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  const id = sol.corpo.solicitacao.id as string;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${id}/finalizar`)).status, 200);
  const f = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Consultoria Técnica Ltda' } })).corpo.fornecedor.id as string;
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: id, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: [f] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  assert.equal(det.itens[0].indiretoNoId, tarefaIndireta);
  assert.equal(det.itens[0].eapCodigo, 'Ind. 1.1');
  // Quadro de referência: a cotação traz o orçado e o saldo da tarefa do indireto, sem contar a própria solicitação.
  const ref = det.itens[0].referencia;
  assert.equal(ref.natureza, 'servico');
  assert.equal(ref.orcado.quantidade, 12);
  assert.equal(ref.precoUnitario, 80);
  assert.equal(ref.solicitado.quantidade, 5 + 20 + 1, 'só as outras solicitações; a desta cotação (3) fica de fora');
  const cf =det.fornecedores[0].id as string;
  const resp = await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${cf}`, { corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos: [{ itemId: det.itens[0].id, precoUnitario: 7500 }] } });
  assert.equal(resp.status, 200, JSON.stringify(resp.corpo));
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/vencedores`, { corpo: { menorPreco: true } })).status, 200);
  const fim = await ctx.pedir('dono', 'POST', `/api/sup/cotacoes/${cotacao}/concluir`);
  assert.equal(fim.status, 200, JSON.stringify(fim.corpo));
  const ci = (await ctx.banco.query('SELECT eap_no_id, indireto_no_id FROM contratos_itens ci JOIN contratos k ON k.id = ci.contrato_id WHERE k.solicitacao_id = $1', [id])).rows;
  assert.deepEqual(ci, [{ eap_no_id: null, indireto_no_id: tarefaIndireta }]);
  // O detalhe do contrato expõe o vínculo (usado pelo MCP).
  const contratoId = (await ctx.banco.query('SELECT id FROM contratos WHERE solicitacao_id = $1', [id])).rows[0].id as string;
  const detalhe = await ctx.pedir('dono', 'GET', `/api/sup/contratos/${contratoId}`);
  assert.equal(detalhe.status, 200, JSON.stringify(detalhe.corpo));
  assert.equal(detalhe.corpo.contrato.itens[0].indiretoNoId, tarefaIndireta);
  assert.equal(detalhe.corpo.contrato.itens[0].eapNoId, null);
  // Contratado agora aparece na referência do indireto, e não na do direto.
  const ind = await referencia({ indiretoNoId: tarefaIndireta });
  assert.equal(ind.contratado.quantidade, 3);
  assert.equal((await referencia({ eapNoId: tarefaDireta })).contratado.quantidade, 0);
});

test('relatório de orçado × realizado do indireto soma orçado, contratado e medido por tarefa e etapa', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/relatorio-indireto`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const linhas = r.corpo.linhas as { codigo: string; orcado: number; contratado: number; medido: number; saldo: number; acimaOrcado: boolean }[];
  const tarefa = linhas.find((l) => l.codigo === '1.1')!;
  assert.equal(tarefa.orcado, 960, '12 meses × R$ 80,00, sem BDI');
  assert.equal(tarefa.contratado, 22500, '3 meses × R$ 7.500,00 contratados pela cotação');
  assert.equal(tarefa.medido, 0, 'nada medido ainda');
  assert.equal(tarefa.saldo, -21540, 'contratado acima do orçado deixa o saldo negativo');
  assert.equal(tarefa.acimaOrcado, true);
  const etapa = linhas.find((l) => l.codigo === '1')!;
  assert.equal(etapa.orcado, 960, 'a etapa soma as tarefas abaixo dela');
  assert.equal(etapa.contratado, 22500);
  assert.deepEqual({ ...r.corpo.totais }, { orcado: 960, contratado: 22500, medido: 0, saldo: -21540, aMedir: 22500, percentualContratado: 2343.75, percentualMedido: 0 });
  // Outra empresa não enxerga a obra.
  const alheio = await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/relatorio-indireto`, { empresa: 'b' });
  assert.equal(alheio.status, 404);
});

test('a planilha do orçamento direto totaliza custo direto, BDI e preço de venda', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/planilha`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.custoDireto, 4000, '50 × R$ 80,00');
  assert.equal(r.corpo.bdiPercentual, 20);
  assert.equal(r.corpo.bdiValor, 800);
  assert.equal(r.corpo.precoTotal, 4800);
});

test('tarefa de indireto já usada não pode ser excluída da planilha', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'DELETE', `/api/eng/obras/${obra}/planilha-indireta/${tarefaIndireta}`);
  assert.equal(r.status, 409, JSON.stringify(r.corpo));
});
