// Aplicar em lote na nota: categoria, centro de custo e, para todos os itens, obra e estoque de recebimento.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let nota: string;
let obra: string;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_nota_apropriar');
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-NA', nome: 'Obra nota' } })).corpo.obra.id as string;
  nota = (await ctx.banco.query(`INSERT INTO notas_fiscais (empresa_id, data_emissao, competencia, status, origem) VALUES ($1, '2026-11-11', '2026-11-01', 'rascunho', 'manual') RETURNING id`, [ctx.empresas.a])).rows[0].id;
  for (const n of [1, 2]) {
    await ctx.banco.query(
      `INSERT INTO notas_itens (empresa_id, nota_id, numero_item, descricao, quantidade, valor_produto_centavos, valor_custo_centavos) VALUES ($1, $2, $3, 'Vergalhão', 1, 100, 100)`,
      [ctx.empresas.a, nota, n],
    );
  }
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const itens = async () => (await ctx.banco.query('SELECT obra_id, obra_estoque_id FROM notas_itens WHERE nota_id = $1 ORDER BY numero_item', [nota])).rows;

test('obra aplicada em todos os itens, sem precisar de categoria', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'POST', `/api/fin/notas/${nota}/apropriar`, { corpo: { planoContaId: null, centroCustoId: null, obraId: obra, obraEstoqueId: null } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.ok((await itens()).every((i) => i.obra_id === obra && i.obra_estoque_id === null));
});

test('sem nada escolhido é recusado', { skip: semBanco }, async () => {
  const r = await ctx.pedir('dono', 'POST', `/api/fin/notas/${nota}/apropriar`, { corpo: {} });
  assert.equal(r.status, 400);
});
