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

test('o escopo define o que pode ser pedido: mão de obra só serviço, material só material, locação só equipamento', { skip: semBanco }, async () => {
  const equip = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos, grupo) VALUES ($1, 'insumo', 'E-1', 'Betoneira (locação)', 'h', 3000, 'Equipamento') RETURNING id`, [obra]);
  const pedir = (escopo: string, item: string) =>
    ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: { ...corpo([{ natureza: 'insumo', obraItemId: item, eapNoId: tarefa, quantidade: 2 }]), escopo } });
  // A classe sai do grupo do insumo; o que não tem grupo é material.
  const lista = (await ctx.pedir('dono', 'GET', `/api/eng/obras/${obra}/itens?tipo=insumo`)).corpo.itens as { id: string; classe: string }[];
  assert.equal(lista.find((i) => i.id === equip)?.classe, 'equipamento');
  assert.equal(lista.find((i) => i.id === insumo)?.classe, 'material');
  assert.equal((await pedir('mo', insumo)).status, 400, 'mão de obra não abre insumos');
  assert.equal((await pedir('mat', equip)).status, 400, 'material não aceita equipamento');
  assert.equal((await pedir('eq', insumo)).status, 400, 'locação não aceita material');
  assert.equal((await pedir('mat', insumo)).status, 201);
  assert.equal((await pedir('eq', equip)).status, 201);
  assert.equal((await pedir('mat_eq', equip)).status, 201);
  assert.equal((await pedir('mat_mo_eq', insumo)).status, 201);
});

test('o grupo da empresa "Equipamentos e locação" também classifica o insumo como equipamento', { skip: semBanco }, async () => {
  const grupo = await um(`INSERT INTO insumo_grupos (empresa_id, nome) VALUES ($1, 'Equipamentos e locação') RETURNING id`, [ctx.empresas.a]);
  const andaime = await um(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos, grupo_insumo_id) VALUES ($1, 'insumo', 'E-2', 'Andaime', 'dia', 500, $2) RETURNING id`, [obra, grupo]);
  const r = await ctx.pedir('comprador', 'POST', '/api/sup/solicitacoes', { corpo: { ...corpo([{ natureza: 'insumo', obraItemId: andaime, eapNoId: tarefa, quantidade: 1 }]), escopo: 'eq' } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
});
