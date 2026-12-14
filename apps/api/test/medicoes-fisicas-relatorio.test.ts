// Relatório de medições físicas (GET /api/eng/obras/:id/acompanhamento/relatorio). Rode com `npm run test:banco -w apps/api`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
before(async () => {
  if (!semBanco) ctx = await prepararAppTeste('teste_medicoes_relatorio');
});
after(async () => {
  if (ctx) await ctx.fechar();
});
const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;

test('medições físicas: % anterior, da medição e acumulado, custo direto e avanço da obra', { skip: semBanco }, async () => {
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'MF1', nome: 'Obra MF' } })).corpo.obra.id as string;
  const etapa = await um(`INSERT INTO eap_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Estrutura') RETURNING id`, [obra]);
  const tarefa = async (codigo: string, descricao: string, preco: number) => {
    const no = await ctx.banco.query(`INSERT INTO eap_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1, $2, 'tarefa', $3, $4) RETURNING id`, [obra, etapa, codigo, descricao]);
    const comp = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'composicao', $2, $3, 'm2', 0) RETURNING id`, [obra, `S-${codigo}`, descricao]);
    const insumo = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', $2, $3, 'un', $4) RETURNING id`, [obra, `I-${codigo}`, `Insumo ${descricao}`, preco]);
    await ctx.banco.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1, $2, 1)', [comp, insumo]);
    await ctx.banco.query('INSERT INTO orcamento_itens (obra_id, eap_no_id, obra_item_id, quantidade, ordem) VALUES ($1, $2, $3, 100, 1)', [obra, no.rows[0].id, comp]);
    return no.rows[0].id as string;
  };
  const a = await tarefa('1.1', 'Forma', 1000); // custo 100.000 centavos
  const b = await tarefa('1.2', 'Concreto', 3000); // custo 300.000 centavos
  const medir = (data: string, itens: object[]) => ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/acompanhamento/medicoes`, { corpo: { data, descricao: `Medição ${data}`, itens } });
  assert.equal((await medir('2026-11-10', [{ eapNoId: a, percentual: 40 }, { eapNoId: b, quantidade: 10 }])).status, 201);
  assert.equal((await medir('2026-12-10', [{ eapNoId: a, percentual: 100 }])).status, 201);

  const r = await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/acompanhamento/relatorio`);
  assert.equal(r.status, 200);
  const [m1, m2] = r.corpo.medicoes;
  assert.equal(m1.linhas.length, 2);
  const f1 = m1.linhas.find((l: { codigo: string }) => l.codigo === '1.1');
  assert.deepEqual([f1.percentualAnterior, f1.percentualMedicao, f1.percentualAcumulado], [0, 40, 40]);
  assert.equal(f1.etapa.codigo, '1');
  assert.equal(f1.custoDireto, 400); // 40% de R$ 1.000
  assert.equal(m1.avancoFisico, 17.5); // (400 + 300) / 4.000
  const f2 = m2.linhas[0];
  assert.deepEqual([f2.percentualAnterior, f2.percentualMedicao, f2.percentualAcumulado], [40, 60, 100]);
  assert.equal(f2.custoDireto, 600);
  assert.equal(m2.avancoAnterior, 17.5);
  assert.equal(r.corpo.avancoFisico, 32.5); // (1.000 + 300) / 4.000
  assert.equal(r.corpo.dataUltimaMedicao, '2026-12-10');
});

test('medições físicas: engenheiro só lê o relatório das obras atribuídas a ele', { skip: semBanco }, async () => {
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'MF2', nome: 'Obra sem engenheiro' } })).corpo.obra.id as string;
  const r = await ctx.pedir('engenheiro_obra', 'GET', `/api/eng/obras/${obra}/acompanhamento/relatorio`);
  assert.equal(r.status, 404);
});
