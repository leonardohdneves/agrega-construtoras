// Entrada da nota no estoque da obra: "BR" é barra; quantidade do pedido; o que não entra é avisado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { avisosEstoqueObra, registrarEntradasObra } from '../src/lib/estoque.ts';
import { fatorParaBase } from '../src/lib/unidades-insumo.ts';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let nota: string;

test('grafias de unidade e conversão', () => {
  const cad = [{ unidade: 'Barra', fator: 18.94 }];
  assert.equal(fatorParaBase('BR', 'Kg', cad), 18.94);
  assert.equal(fatorParaBase('KG', 'Kg', cad), 1);
  assert.equal(fatorParaBase('TON', 'kg', []), 1000);
  assert.equal(fatorParaBase('CX', 'Kg', cad), null);
});

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_nota_estoque');
  const um = async (sql: string, p: unknown[]) => (await ctx.banco.query(sql, p)).rows[0].id as string;
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-ES', nome: 'Obra estoque' } })).corpo.obra.id as string;
  const etapa = await um(`INSERT INTO eap_nos (obra_id, nivel, codigo, descricao) VALUES ($1, 'etapa', '1', 'Estrutura') RETURNING id`, [obra]);
  const insumo = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'AC16', 'Aço 16', 'Kg', 100) RETURNING id`, [obra]);
  await ctx.banco.query(`INSERT INTO obra_insumo_unidades (obra_item_id, unidade, fator) VALUES ($1, 'Barra', 18.94)`, [insumo]);
  nota = await um(`INSERT INTO notas_fiscais (empresa_id, data_emissao, competencia, status, origem) VALUES ($1, '2026-11-11', '2026-11-01', 'rascunho', 'manual') RETURNING id`, [ctx.empresas.a]);
  const item = (n: number, unidade: string, eap: string | null) =>
    ctx.banco.query(
      `INSERT INTO notas_itens (empresa_id, nota_id, numero_item, descricao, unidade, quantidade, valor_produto_centavos, valor_custo_centavos, obra_id, obra_item_id, eap_no_id)
       VALUES ($1, $2, $3, 'Vergalhão', $4, 80, 1000, 1000, $5, $6, $7)`,
      [ctx.empresas.a, nota, n, unidade, obra, insumo, eap],
    );
  await item(1, 'BR', etapa);
  await item(2, 'CX', etapa);
  await item(3, 'BR', null);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('barra entra convertida em kg; sem conversão e sem etapa ficam de fora, com aviso', { skip: semBanco }, async () => {
  const avisos = await avisosEstoqueObra(ctx.banco, nota);
  assert.equal(avisos.length, 2, avisos.join('\n'));
  assert.match(avisos[0], /Item 2.*não há conversão de "CX"/);
  assert.match(avisos[1], /Item 3.*falta a etapa da EAP/);
  assert.equal(await registrarEntradasObra(ctx.banco, ctx.empresas.a, nota, null), 1);
  const m = (await ctx.banco.query('SELECT quantidade FROM estoque_movimentos WHERE obra_id IS NOT NULL')).rows;
  assert.equal(Number(m[0].quantidade), 1515.2);
});
