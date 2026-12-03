// Solicitação de serviço: o escopo define os itens. Empreitada (com material, global ou por preços unitários) pede os
// serviços (composições) da obra; os demais escopos pedem insumos da planilha da obra da classe correspondente
// (mão de obra, material, equipamento), sempre apropriados a um nó da EAP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra = '';
let planoConta = '';
let tarefa = '';
let insumo = '';
let pedreiro = '';
let comp = '';
const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_servico_insumo');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  planoConta = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra com insumo no serviço' } })).corpo.obra.id as string;
  tarefa = await um(`INSERT INTO eap_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Alvenaria') RETURNING id`, [obra]);
  insumo = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'I-1', 'Bloco', 'un', 200) RETURNING id`, [obra]);
  pedreiro = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos, grupo) VALUES ($1, 'insumo', 'M-1', 'Pedreiro', 'h', 3000, 'Mao_obra') RETURNING id`, [obra]);
  comp = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'composicao', 'S-1', 'Alvenaria de bloco', 'm2', 5000) RETURNING id`, [obra]);
  // Orçamento no nó da EAP: dentro do saldo a solicitação passa sem justificativa.
  // O serviço é orçado numa linha de Tarefa sob a etapa; os insumos saem da composição (1 por unidade).
  const linha = await um(`INSERT INTO eap_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1, $2, 'tarefa', '1.1', 'Alvenaria de vedação') RETURNING id`, [obra, tarefa]);
  await ctx.banco.query('INSERT INTO orcamento_itens (obra_id, eap_no_id, obra_item_id, quantidade) VALUES ($1, $2, $3, 1000)', [obra, linha, comp]);
  for (const ins of [insumo, pedreiro]) await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, 1)', [comp, ins]);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const corpo = (escopo: string, itens: unknown[], extra: Record<string, unknown> = {}) => ({ tipo: 'servico', obraId: obra, planoContaId: planoConta, escopo, itens, ...extra });
const criar = (c: unknown) => ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: c });

test('empreitada pede serviços e exige a modalidade; não aceita insumo', { skip: semBanco }, async () => {
  const semModalidade = await criar(corpo('empreitada', [{ obraItemId: comp, eapNoId: tarefa, quantidade: 10 }]));
  assert.equal(semModalidade.status, 400);
  assert.match(semModalidade.corpo.erro, /modalidade/);
  const r = await criar(corpo('empreitada', [{ obraItemId: comp, eapNoId: tarefa, quantidade: 10 }], { modalidade: 'unitarios' }));
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.solicitacao.escopo, 'empreitada');
  assert.equal(r.corpo.solicitacao.modalidade, 'unitarios');
  assert.equal(r.corpo.solicitacao.itens[0].natureza, 'servico', 'sem natureza, a empreitada entende serviço');
  assert.ok(r.corpo.solicitacao.itens.every((i: { necessidadeId: string | null }) => i.necessidadeId === null), 'não gera necessidade de compra');
  const comInsumo = await criar(corpo('empreitada', [{ natureza: 'insumo', obraItemId: insumo, eapNoId: tarefa, quantidade: 1 }], { modalidade: 'global' }));
  assert.equal(comInsumo.status, 400);
});

test('fora da empreitada, serviço é recusado e o item sem natureza é insumo', { skip: semBanco }, async () => {
  assert.equal((await criar(corpo('mo', [{ natureza: 'servico', obraItemId: comp, eapNoId: tarefa, quantidade: 1 }]))).status, 400);
  const r = await criar(corpo('mo', [{ obraItemId: pedreiro, eapNoId: tarefa, quantidade: 100 }]));
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.solicitacao.itens[0].natureza, 'insumo');
  assert.equal(r.corpo.solicitacao.modalidade, null, 'modalidade só existe na empreitada');
});

test('insumo de solicitação de serviço exige o nó da EAP', { skip: semBanco }, async () => {
  const r = await criar(corpo('mat', [{ natureza: 'insumo', obraItemId: insumo, quantidade: 5 }]));
  assert.equal(r.status, 400, JSON.stringify(r.corpo));
});

test('o escopo define a classe do insumo: mão de obra, material e locação de equipamento', { skip: semBanco }, async () => {
  const equip = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos, grupo) VALUES ($1, 'insumo', 'E-1', 'Betoneira (locação)', 'h', 3000, 'Equipamento') RETURNING id`, [obra]);
  await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, 1)', [comp, equip]);
  const pedir = (escopo: string, item: string) => criar(corpo(escopo, [{ natureza: 'insumo', obraItemId: item, eapNoId: tarefa, quantidade: 2 }]));
  // A classe sai do grupo do insumo; o que não tem grupo é material.
  const lista = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/itens?tipo=insumo`)).corpo.itens as { id: string; classe: string }[];
  assert.equal(lista.find((i) => i.id === equip)?.classe, 'equipamento');
  assert.equal(lista.find((i) => i.id === insumo)?.classe, 'material');
  assert.equal(lista.find((i) => i.id === pedreiro)?.classe, 'mao_obra');
  assert.equal((await pedir('mo', insumo)).status, 400, 'mão de obra não aceita material');
  assert.equal((await pedir('mat', equip)).status, 400, 'material não aceita equipamento');
  assert.equal((await pedir('eq', insumo)).status, 400, 'locação não aceita material');
  assert.equal((await pedir('mat', pedreiro)).status, 400, 'material não aceita mão de obra');
  assert.equal((await pedir('mat', insumo)).status, 201);
  assert.equal((await pedir('eq', equip)).status, 201);
  assert.equal((await pedir('mat_mo', pedreiro)).status, 201);
  assert.equal((await pedir('mo_eq', equip)).status, 201);
  assert.equal((await pedir('mat_mo_eq', insumo)).status, 201);
});

test('o grupo da empresa "Equipamentos e locação" também classifica o insumo como equipamento', { skip: semBanco }, async () => {
  const grupo = await um(`INSERT INTO insumo_grupos (empresa_id, nome) VALUES ($1, 'Equipamentos e locação') RETURNING id`, [ctx.empresas.a]);
  const andaime = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos, grupo_insumo_id) VALUES ($1, 'insumo', 'E-2', 'Andaime', 'dia', 500, $2) RETURNING id`, [obra, grupo]);
  await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, 1)', [comp, andaime]);
  const r = await criar(corpo('eq', [{ natureza: 'insumo', obraItemId: andaime, eapNoId: tarefa, quantidade: 1 }]));
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
});

test('empreitada global gera contrato global com o total da cotação vencedora', { skip: semBanco }, async () => {
  const sol = await criar(corpo('empreitada', [{ obraItemId: comp, eapNoId: tarefa, quantidade: 10 }], { modalidade: 'global' }));
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  const id = sol.corpo.solicitacao.id as string;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${id}/finalizar`)).status, 200);
  const forn = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Empreiteira global', atuacao: ['mo'] } })).corpo.fornecedor.id as string;
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: id, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: [forn] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  const resp = await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${det.fornecedores[0].id}`, {
    corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos: [{ itemId: det.itens[0].id, precoUnitario: 55.5, unidade: null }] },
  });
  assert.equal(resp.status, 200, JSON.stringify(resp.corpo));
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/vencedores`, { corpo: { menorPreco: true } })).status, 200);
  const fim = await ctx.pedir('dono', 'POST', `/api/sup/cotacoes/${cotacao}/concluir`);
  assert.equal(fim.status, 200, JSON.stringify(fim.corpo));
  const k = (await ctx.banco.query('SELECT id, tipo, valor_global_centavos, escopo, modalidade_empreitada, objeto FROM contratos WHERE cotacao_id = $1', [cotacao])).rows[0];
  assert.equal(k.tipo, 'global');
  assert.equal(Number(k.valor_global_centavos), 55500);
  assert.equal(k.escopo, 'empreitada');
  assert.equal(k.modalidade_empreitada, 'global');
  assert.match(k.objeto, /^Alvenaria de bloco \(solicitação nº \d{4}\)$/);
  const det2 = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${k.id}`)).corpo.contrato;
  assert.equal(det2.escopo, 'empreitada');
  assert.equal(det2.modalidade, 'global');
});

test('referência orçamentária: quantidade acima do saldo no nó exige justificativa e fica marcada para o dono e o gestor', { skip: semBanco }, async () => {
  const ref = await ctx.pedir('comprador', 'GET', `/api/sup/referencia-orcamentaria?obraId=${obra}&obraItemId=${comp}&eapNoId=${tarefa}`);
  assert.equal(ref.status, 200, JSON.stringify(ref.corpo));
  assert.equal(ref.corpo.referencia.orcado.quantidade, 1000);
  assert.equal(ref.corpo.referencia.orcado.valor, 67000, 'custo da composição (bloco, pedreiro, betoneira e andaime = R$ 67,00) × 1000, com BDI zero');
  const semNo = await ctx.pedir('comprador', 'GET', `/api/sup/referencia-orcamentaria?obraId=${obra}&obraItemId=${pedreiro}&eapNoId=${tarefa}`);
  assert.equal(semNo.corpo.referencia.natureza, 'insumo');
  assert.equal(semNo.corpo.referencia.orcado.quantidade, 1000, 'insumo orçado no nó = serviço × coeficiente');
  assert.equal(semNo.corpo.referencia.orcado.valor, 30000, '1000 h a R$ 30,00');
  const sem = await criar(corpo('empreitada', [{ obraItemId: comp, eapNoId: tarefa, quantidade: 5000 }], { modalidade: 'unitarios' }));
  assert.equal(sem.status, 400, JSON.stringify(sem.corpo));
  assert.match(sem.corpo.erro, /justificativa/);
  const com = await criar(corpo('empreitada', [{ obraItemId: comp, eapNoId: tarefa, quantidade: 5000, justificativa: 'Área ampliada pelo projeto revisado' }], { modalidade: 'unitarios' }));
  assert.equal(com.status, 201, JSON.stringify(com.corpo));
  assert.equal(com.corpo.solicitacao.temExcesso, true);
  assert.equal(com.corpo.solicitacao.itens[0].acimaSaldo, true);
  assert.match(com.corpo.solicitacao.itens[0].justificativa, /projeto revisado/);
  const dentro = await criar(corpo('mo', [{ obraItemId: pedreiro, eapNoId: tarefa, quantidade: 10 }]));
  assert.equal(dentro.status, 201);
  assert.equal(dentro.corpo.solicitacao.temExcesso, false);
});

test('serviços técnicos: abre os serviços da obra, não pede modalidade e recusa insumo', { skip: semBanco }, async () => {
  const r = await criar(corpo('tecnico', [{ obraItemId: comp, eapNoId: tarefa, quantidade: 10, justificativa: 'Saldo do serviço já usado em outras solicitações' }]));
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.solicitacao.escopo, 'tecnico');
  assert.equal(r.corpo.solicitacao.modalidade, null);
  assert.equal(r.corpo.solicitacao.itens[0].natureza, 'servico');
  const insumoNoTecnico = await criar(corpo('tecnico', [{ natureza: 'insumo', obraItemId: insumo, eapNoId: tarefa, quantidade: 1 }]));
  assert.equal(insumoNoTecnico.status, 400);
});
