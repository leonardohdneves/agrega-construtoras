// Solicitação de serviço com fornecimento de insumo: o item pode ser um serviço (composição) ou um insumo da planilha da obra,
// apropriado a um nó da EAP; entra no contrato como os serviços.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra = '';
let planoConta = '';
let tarefa = '';
let insumo = '';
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
  comp = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'composicao', 'S-1', 'Alvenaria de bloco', 'm2', 5000) RETURNING id`, [obra]);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const corpo = (itens: unknown[]) => ({ tipo: 'servico', obraId: obra, planoContaId: planoConta, escopo: 'mat_mo', itens });

test('solicitação de serviço aceita serviço e insumo na mesma lista', { skip: semBanco }, async () => {
  const r = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', {
    corpo: corpo([
      { natureza: 'servico', obraItemId: comp, eapNoId: tarefa, quantidade: 10 },
      { natureza: 'insumo', obraItemId: insumo, eapNoId: tarefa, quantidade: 500 },
    ]),
  });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const itens = r.corpo.solicitacao.itens as { natureza: string; descricao: string; necessidadeId: string | null }[];
  assert.deepEqual(itens.map((i) => i.natureza).sort(), ['insumo', 'servico']);
  assert.ok(itens.every((i) => i.necessidadeId === null), 'não gera necessidade de compra');
});

test('item sem natureza continua sendo serviço; insumo no lugar de serviço é recusado', { skip: semBanco }, async () => {
  const antigo = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: corpo([{ obraItemId: comp, eapNoId: tarefa, quantidade: 1 }]) });
  assert.equal(antigo.status, 201, JSON.stringify(antigo.corpo));
  assert.equal(antigo.corpo.solicitacao.itens[0].natureza, 'servico');
  const errado = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: corpo([{ natureza: 'servico', obraItemId: insumo, eapNoId: tarefa, quantidade: 1 }]) });
  assert.equal(errado.status, 400);
  const errado2 = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: corpo([{ natureza: 'insumo', obraItemId: comp, eapNoId: tarefa, quantidade: 1 }]) });
  assert.equal(errado2.status, 400);
});

test('insumo de solicitação de serviço exige o nó da EAP', { skip: semBanco }, async () => {
  const r = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: corpo([{ natureza: 'insumo', obraItemId: insumo, quantidade: 5 }]) });
  assert.equal(r.status, 400, JSON.stringify(r.corpo));
});
