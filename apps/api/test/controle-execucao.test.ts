// Controle de execução: sem material não inicia, sem aferição não conclui nem mede.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra = '';
let contratoId = '';
let item = '';
let osId = '';
let material = '';
let tarefa = '';
const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;
const campo = (acao: string) => `/api/eng/obras/${obra}/campo/os/${osId}/${acao}`;
const emCampo = async () => (await ctx.pedir('mestre_obra', 'GET', '/api/eng/campo/os')).corpo;
const medir = (quantidade: number, extra: Record<string, unknown> = {}, perfil: 'dono' | 'engenheiro_obra' = 'dono') =>
  ctx.pedir(perfil, 'POST', '/api/sup/medicoes', { corpo: { contratoId, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', itens: [{ contratoItemId: item, quantidade }], ...extra } });

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_controle_execucao');
  const e = ctx.empresas.a;
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  const plano = await um(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [e]);
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra' } })).corpo.obra.id as string;
  for (const perfil of ['mestre_obra', 'engenheiro_obra'])
    await ctx.banco.query('INSERT INTO obra_responsaveis (obra_id, usuario_id) SELECT $1, id FROM usuarios WHERE empresa_id = $2 AND perfil = $3', [obra, e, perfil]);
  const etapa = await um(`INSERT INTO eap_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Paredes') RETURNING id`, [obra]);
  tarefa = await um(`INSERT INTO eap_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1, $2, 'tarefa', '1.1', 'Alvenaria') RETURNING id`, [obra, etapa]);
  // Serviço orçado: 500 m2, cada m2 com 10 blocos de R$ 1,00 e 1 hora de pedreiro (que não conta como material).
  const comp = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade) VALUES ($1, 'composicao', 'C1', 'Alvenaria', 'm2') RETURNING id`, [obra]);
  material = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, grupo, preco_centavos) VALUES ($1, 'insumo', 'I1', 'Bloco', 'un', 'MATERIAL', 100) RETURNING id`, [obra]);
  const pedreiro = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, grupo, preco_centavos) VALUES ($1, 'insumo', 'I2', 'Pedreiro', 'H', 'MÃO DE OBRA', 3000) RETURNING id`, [obra]);
  for (const [insumo, coef] of [[material, 10], [pedreiro, 1]] as const) await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, $3)', [comp, insumo, coef]);
  await ctx.banco.query('INSERT INTO orcamento_itens (obra_id, eap_no_id, obra_item_id, quantidade) VALUES ($1, $2, $3, 500)', [obra, tarefa, comp]);

  const fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Alvenaria Norte' } })).corpo.fornecedor.id as string;
  const centro = await um('SELECT centro_custo_id AS id FROM obras WHERE id = $1', [obra]);
  contratoId = await um(
    `INSERT INTO contratos (empresa_id, numero, fornecedor_id, objeto, inicio, plano_conta_id, centro_custo_id, status, obra_id) VALUES ($1, 1, $2, 'Alvenaria', '2026-01-01', $3, $4, 'vigente', $5) RETURNING id`,
    [e, fornecedor, plano, centro, obra],
  );
  item = await um(`INSERT INTO contratos_itens (empresa_id, contrato_id, descricao, unidade, quantidade, preco_unitario_centavos, eap_no_id) VALUES ($1, $2, 'Alvenaria', 'm2', 500, 9000, $3) RETURNING id`, [e, contratoId, tarefa]);
  await ctx.pedir('dono', 'PUT', `/api/eng/obras/${obra}/canteiro/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: null, obra: true }] } });
  const frente = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/canteiro/centrais/obra/kanban`)).corpo.colunas[0].frentes[0].id;
  osId = (await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/canteiro/centrais/obra/frentes/${frente}/os`, { corpo: { contratoItemId: item, quantidade: 100 } })).corpo.os.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

/** Saída de estoque de blocos (direto no banco: a entrada por nota não é o assunto aqui). */
async function baixar(quantidade: number) {
  await ctx.banco.query(`INSERT INTO estoque_movimentos (empresa_id, obra_id, obra_item_id, eap_no_id, data, tipo, quantidade) VALUES ($1, $2, $3, $4, '2026-12-01', 'saida', $5)`, [ctx.empresas.a, obra, material, tarefa, quantidade]);
}

test('travas desligadas por padrão; só gestor ou dono liga', { skip: semBanco }, async () => {
  const o = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}`)).corpo.obra;
  assert.deepEqual([o.exigeMaterialInicio, o.materialMinimoPct, o.exigeAfericao, o.medeSoAferido], [false, 30, false, false]);
  assert.equal((await ctx.pedir('orcamentista', 'PUT', `/api/eng/obras/${obra}`, { corpo: { exigeAfericao: true } })).status, 403);
  const r = await ctx.pedir('gestor', 'PUT', `/api/eng/obras/${obra}`, { corpo: { exigeMaterialInicio: true, exigeAfericao: true, medeSoAferido: true } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
});

test('sem material não inicia; mestre não libera exceção; com 30% inicia', { skip: semBanco }, async () => {
  let [os] = (await emCampo()).os;
  assert.deepEqual([os.materialPct, os.semMaterial], [0, true]);
  const r = await ctx.pedir('mestre_obra', 'POST', campo('iniciar'), { corpo: {} });
  assert.equal(r.status, 409, JSON.stringify(r.corpo));
  assert.equal(r.corpo.codigo, 'sem_material');
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/eng/obras/${obra}/canteiro/centrais/obra/os/${osId}`, { corpo: { status: 'em_execucao' } })).status, 409);
  assert.equal((await ctx.pedir('mestre_obra', 'POST', campo('liberar-material'), { corpo: { justificativa: 'tenho pressa' } })).status, 403);
  // 100 m2 pedem 1.000 blocos; 30% são 300.
  await baixar(200);
  assert.equal((await ctx.pedir('mestre_obra', 'POST', campo('iniciar'), { corpo: {} })).status, 409);
  await baixar(100);
  [os] = (await emCampo()).os;
  assert.deepEqual([os.materialPct, os.semMaterial], [30, false]);
  const ok = await ctx.pedir('mestre_obra', 'POST', campo('iniciar'), { corpo: {} });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
});

test('conclusão e medição só pelo que foi aferido, em partes', { skip: semBanco }, async () => {
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/eng/obras/${obra}/canteiro/centrais/obra/os/${osId}`, { corpo: { status: 'concluida' } })).corpo.codigo, 'sem_afericao');
  assert.equal((await medir(10)).corpo.codigo, 'sem_afericao');

  assert.equal((await ctx.pedir('mestre_obra', 'POST', campo('devolver'), { corpo: { motivo: 'Prumo errado' } })).status, 200);
  assert.equal((await emCampo()).os[0].problema, 'Devolvida: Prumo errado');
  // O engenheiro de obra também afere.
  assert.equal((await ctx.pedir('engenheiro_obra', 'POST', campo('aferir'), { corpo: { quantidade: 40 } })).status, 200);
  assert.equal((await ctx.pedir('engenheiro_obra', 'GET', '/api/eng/campo/os')).corpo.os.length, 1);
  assert.equal((await ctx.pedir('mestre_obra', 'POST', campo('aferir'), { corpo: { quantidade: 30 } })).status, 400);
  assert.equal((await ctx.pedir('mestre_obra', 'POST', campo('aferir'), { corpo: { quantidade: 101 } })).status, 400);

  const aMedir = async () => (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${contratoId}/os-a-medir`)).corpo.os;
  assert.equal((await aMedir())[0].quantidade, 40);
  assert.equal((await medir(41)).status, 409);
  assert.equal((await medir(41, { justificativaSemAfericao: 'adiantamento' }, 'engenheiro_obra')).status, 403);
  const m = await medir(40, { osIds: [osId] });
  assert.equal(m.status, 201, JSON.stringify(m.corpo));
  assert.equal((await aMedir()).length, 0);

  assert.equal((await ctx.pedir('mestre_obra', 'POST', campo('aferir'), { corpo: { quantidade: 100 } })).status, 200);
  const os = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/canteiro/relatorio-os`)).corpo.os[0];
  assert.deepEqual([os.status, os.aferido, os.medido, os.aMedir], ['concluida', 100, 40, true]);
  assert.equal((await aMedir())[0].quantidade, 60);
  // Exceção do dono, com justificativa.
  const extra = await medir(70, { justificativaSemAfericao: 'Serviço extra conferido pela diretoria' });
  assert.equal(extra.status, 201, JSON.stringify(extra.corpo));
  assert.equal((await emCampo()).os.length, 0);
});

test('mestre continua sem alterar o resto da engenharia', { skip: semBanco }, async () => {
  assert.equal((await ctx.pedir('mestre_obra', 'PUT', `/api/eng/obras/${obra}/canteiro/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: null, obra: true }] } })).status, 403);
  assert.equal((await ctx.pedir('mestre_obra', 'PUT', `/api/eng/obras/${obra}`, { corpo: { nome: 'x y' } })).status, 403);
});

test('saída de material escolhe a OS aberta da etapa', { skip: semBanco }, async () => {
  await ctx.banco.query(`INSERT INTO obra_responsaveis (obra_id, usuario_id) SELECT $1, id FROM usuarios WHERE empresa_id = $2 AND perfil = 'almoxarife'`, [obra, ctx.empresas.a]);
  await ctx.banco.query(`UPDATE canteiro_os SET status = 'em_execucao' WHERE id = $1`, [osId]);
  const r = await ctx.pedir('almoxarife', 'GET', `/api/sup/obras/${obra}/os-abertas?eapNoId=${tarefa}`);
  assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.corpo)}`);
  assert.deepEqual(r.corpo.os.map((o: { id: string }) => o.id), [osId]);
  // Pela etapa de cima também aparece.
  const etapa = (await ctx.banco.query('SELECT pai_id FROM eap_nos WHERE id = $1', [tarefa])).rows[0].pai_id;
  assert.equal((await ctx.pedir('dono', 'GET', `/api/sup/obras/${obra}/os-abertas?eapNoId=${etapa}`)).corpo.os.length, 1);
});
