// Canteiro: quadro Obra junto com a central, destino definido no planejamento, avisos de fluxo,
// OS de terceirizado presa ao contrato e medição preenchida pelas OS concluídas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { analisarCanteiro } from '../src/lib/analise-canteiro.ts';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

test('análise: sobrecarga da central, preparo atrasado e choque no transporte vertical', () => {
  const t = (n: number) => ({ atividade: n, descricao: `T${n}`, inicio: '2026-12-10', fim: '2026-12-20', predecessora: null, central: 'armacao', naObra: true });
  const avisos = analisarCanteiro({
    hoje: '2026-12-07',
    vertical: true,
    tarefas: [t(1), t(2), t(3), t(4)],
    os: [
      { codigo: 'OS-0001', atividade: 1, descricao: 'T1', destino: 'armacao', status: 'liberada', prazo: null },
      { codigo: 'OS-0002', atividade: 1, descricao: 'T1', destino: 'obra', status: 'em_execucao', prazo: null },
    ],
    ciclo: [],
    agenda: [
      { equipamento: 'grua', data: '2026-12-09', inicio: '08:00', fim: '10:00', pavimento: '1º' },
      { equipamento: 'grua', data: '2026-12-09', inicio: '09:00', fim: '11:00', pavimento: '2º' },
    ],
  });
  const titulos = avisos.map((a) => a.titulo).join(' | ');
  assert.match(titulos, /Armação com 4 atividades/);
  assert.match(titulos, /OS-0002 em campo antes/);
  assert.match(titulos, /Conflito de horário no grua/);
});

let ctx: ContextoTeste;
let obra = '';
let tarefa = '';
let contratoId = '';
let itemId = '';
const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;
const canteiro = () => `/api/eng/obras/${obra}/canteiro`;
const cards = async (tipo: string) => (await ctx.pedir('dono', 'GET', `${canteiro()}/centrais/${tipo}/kanban`)).corpo.colunas.flatMap((c: { frentes: unknown[] }) => c.frentes) as { id: string; os: any }[];

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_canteiro_terceiros');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  const plano = await um(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a]);
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra com terceiros' } })).corpo.obra.id as string;
  const etapa = await um(`INSERT INTO eap_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Estrutura') RETURNING id`, [obra]);
  tarefa = await um(`INSERT INTO eap_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1, $2, 'tarefa', '1.1', 'Armação de pilares') RETURNING id`, [obra, etapa]);
  const fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Ferragens Lima Ltda' } })).corpo.fornecedor.id as string;
  contratoId = await um(
    `INSERT INTO contratos (empresa_id, numero, fornecedor_id, objeto, inicio, plano_conta_id, status, obra_id) VALUES ($1, 90, $2, 'Montagem de armação', '2026-12-01', $3, 'vigente', $4) RETURNING id`,
    [ctx.empresas.a, fornecedor, plano, obra],
  );
  itemId = await um(`INSERT INTO contratos_itens (empresa_id, contrato_id, descricao, unidade, quantidade, preco_unitario_centavos, eap_no_id) VALUES ($1, $2, 'Montagem', 'kg', 1000, 300, $3) RETURNING id`, [ctx.empresas.a, contratoId, etapa]);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('o destino definido no planejamento cria o cartão na central e na Obra', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'PUT', `${canteiro()}/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: 'armacao', obra: true }] } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal((await cards('armacao')).length, 1);
  assert.equal((await cards('obra')).length, 1);
  // Trocar de central mantém o cartão da Obra e não duplica.
  await ctx.pedir('dono', 'PUT', `${canteiro()}/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: 'carpintaria', obra: true }] } });
  assert.equal((await cards('armacao')).length, 0);
  assert.equal((await cards('carpintaria')).length, 1);
  assert.equal((await cards('obra')).length, 1);
  const eap = (await ctx.pedir('dono', 'GET', `${canteiro()}/os-eap`)).corpo.nos.find((n: { id: string }) => n.id === tarefa);
  assert.deepEqual(eap.frentes.map((f: { central: string }) => f.central), ['carpintaria', 'obra']);
  assert.equal((await ctx.pedir('mestre_obra', 'PUT', `${canteiro()}/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: null, obra: false }] } })).status, 403);
});

test('atividade lançada na etapa vale para os serviços abaixo dela', { skip: semBanco }, async () => {
  const etapa = await um(`SELECT pai_id AS id FROM eap_nos WHERE id = $1`, [tarefa]);
  const a = await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/atividades`, { corpo: { eapNoId: etapa, descricaoResumida: 'Estrutura', inicio: '2030-01-07', duracaoDias: 10 } });
  if (a.status >= 300) await ctx.banco.query(`INSERT INTO obra_atividades (obra_id, numero, eap_no_id, descricao, descricao_resumida, inicio, duracao_dias) VALUES ($1, 1, $2, 'Estrutura', 'Estrutura', '2030-01-07', 10)`, [obra, etapa]);
  await ctx.pedir('dono', 'PUT', `${canteiro()}/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: null, obra: false }] } });
  const semDestino = (await ctx.pedir('dono', 'GET', `${canteiro()}/analise`)).corpo.avisos;
  assert.match(semDestino[0]?.titulo ?? '', /1 atividade\(s\) sem destino/);
  await ctx.pedir('dono', 'PUT', `${canteiro()}/destinos`, { corpo: { destinos: [{ eapNoId: tarefa, central: 'carpintaria', obra: true }] } });
  assert.equal((await ctx.pedir('dono', 'GET', `${canteiro()}/analise`)).corpo.avisos.length, 0);
});

test('OS de terceirizado respeita o contrato e o saldo, e vai para a medição', { skip: semBanco }, async () => {
  const [frente] = await cards('obra');
  const base = `${canteiro()}/centrais/obra`;
  const contratos = (await ctx.pedir('dono', 'GET', `${base}/frentes/${frente.id}/contratos`)).corpo.contratos;
  assert.deepEqual([contratos.length, contratos[0].saldo, contratos[0].fornecedor], [1, 1000, 'Ferragens Lima Ltda']);

  const alheio = await ctx.pedir('dono', 'POST', `${base}/frentes/${frente.id}/os`, { corpo: { contratoItemId: '00000000-0000-0000-0000-000000000000', quantidade: 1 } });
  assert.equal(alheio.status, 400);
  const excesso = await ctx.pedir('dono', 'POST', `${base}/frentes/${frente.id}/os`, { corpo: { contratoItemId: itemId, quantidade: 1200 } });
  assert.equal(excesso.status, 400);
  assert.match(excesso.corpo.erro, /saldo do contrato/);
  const ok = await ctx.pedir('dono', 'POST', `${base}/frentes/${frente.id}/os`, { corpo: { contratoItemId: itemId, quantidade: 400 } });
  assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
  const os = ok.corpo.os.id as string;
  await ctx.pedir('dono', 'PATCH', `${base}/os/${os}`, { corpo: { status: 'em_execucao', confirmarPredecessoras: true } });
  await ctx.pedir('dono', 'PATCH', `${base}/os/${os}`, { corpo: { status: 'concluida' } });

  const rel = (await ctx.pedir('dono', 'GET', `${canteiro()}/relatorio-os`)).corpo.os[0];
  assert.deepEqual([rel.executor, rel.unidade, rel.terceirizado, rel.aMedir, rel.contratoNumero], ['Ferragens Lima Ltda', 'kg', true, true, 90]);

  const pendentes = (await ctx.pedir('dono', 'GET', `/api/sup/contratos/${contratoId}/os-a-medir`)).corpo.os;
  assert.equal(pendentes[0].quantidade, 400);
  const medicao = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', {
    corpo: { contratoId, periodoInicio: '2026-12-01', periodoFim: '2026-12-07', observacao: null, itens: [{ contratoItemId: itemId, quantidade: 400 }], osIds: [os] },
  });
  assert.equal(medicao.status, 201, JSON.stringify(medicao.corpo));
  assert.equal((await ctx.pedir('dono', 'GET', `/api/sup/contratos/${contratoId}/os-a-medir`)).corpo.os.length, 0);
});

test('avisos respondem e, sem chave de IA, a sugestão avisa que não está configurada', { skip: semBanco }, async () => {
  const a = await ctx.pedir('dono', 'GET', `${canteiro()}/analise`);
  assert.equal(a.status, 200, JSON.stringify(a.corpo));
  assert.ok(Array.isArray(a.corpo.avisos));
  if (!a.corpo.ia) assert.equal((await ctx.pedir('dono', 'POST', `${canteiro()}/destinos/sugerir-ia`)).status, 503);
});
