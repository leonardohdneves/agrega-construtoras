// Preço cotado em outra unidade é convertido para a unidade do pedido. O insumo é orçado em Kg; as unidades de compra
// guardam quantos Kg cabem em cada uma (ex.: Barra = 20 Kg).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let cotacao: string;
let fornecedor: string; // id do fornecedor dentro da cotação
let itemAco: string; // orçado em Kg, com Barra = 20 Kg no cadastro da obra
let itemArame: string; // Barra = 20 Kg só na tabela de insumos da empresa (o cadastro da obra é removido depois)
let itemFio: string; // sem unidade de compra cadastrada

const resposta = (precos: { itemId: string; precoUnitario: number | null; unidade?: string | null }[]) =>
  ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${fornecedor}`, {
    corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos },
  });
const detalhe = async () => (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
const oferta = async (descricao: string) => {
  const c = await detalhe();
  const item = c.itens.find((i: { descricao: string }) => i.descricao === descricao);
  return item.ofertas.find((o: { cotacaoFornecedorId: string }) => o.cotacaoFornecedorId === fornecedor);
};
const itemDe = async (descricao: string) => ((await detalhe()).itens as { id: string; descricao: string }[]).find((i) => i.descricao === descricao)!.id;

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_cotacao_unidade');
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-UN', nome: 'Obra unidades' } })).corpo.obra.id as string;
  await ctx.banco.query(`UPDATE obras SET nivel_apropriacao = 'obra' WHERE id = $1`, [obra]);
  itemAco = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'AC16', 'Vergalhão 16,0 mm', 'kg', 300) RETURNING id`, [obra])).rows[0].id;
  await ctx.banco.query(`INSERT INTO obra_insumo_unidades (obra_item_id, unidade, fator) VALUES ($1, 'Barra', 20)`, [itemAco]);
  itemArame = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'AR1', 'Arame recozido', 'kg', 100) RETURNING id`, [obra])).rows[0].id;
  await ctx.banco.query(`INSERT INTO obra_insumo_unidades (obra_item_id, unidade, fator) VALUES ($1, 'Barra', 20)`, [itemArame]);
  itemFio = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'FS9', 'Fio sem cadastro', 'kg', 100) RETURNING id`, [obra])).rows[0].id;
  // Tabela de insumos da empresa com o mesmo código do arame (Barra = 20 Kg).
  const tabela = (await ctx.pedir('dono', 'POST', '/api/eng/tabelas', { corpo: { fonte: 'proprio', nome: 'Insumos da empresa', uf: null, mesReferencia: null, desonerado: false, csv: null } })).corpo.tabela.id as string;
  const cadastrado = await ctx.pedir('dono', 'POST', `/api/eng/tabelas/${tabela}/itens`, { corpo: { tipo: 'insumo', codigo: 'AR1', descricao: 'Arame recozido', unidade: 'kg', preco: 1, unidadesCompra: [{ unidade: 'Barra', fator: 20 }] } });
  assert.equal(cadastrado.status, 201, JSON.stringify(cadastrado.corpo));
  const sol = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', {
    corpo: {
      obraId: obra, data: '2026-11-02', necessidade: null, observacao: null,
      itens: [
        { obraItemId: itemAco, eapNoId: null, quantidade: 10, unidade: 'Barra', dataNecessaria: null, observacao: null },
        { obraItemId: itemArame, eapNoId: null, quantidade: 4, unidade: 'Barra', dataNecessaria: null, observacao: null },
        { obraItemId: itemFio, eapNoId: null, quantidade: 2, unidade: null, dataNecessaria: null, observacao: null },
      ],
    },
  });
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  // O arame fica só com o cadastro da tabela da empresa.
  await ctx.banco.query('DELETE FROM obra_insumo_unidades WHERE obra_item_id = $1', [itemArame]);
  const solicitacao = sol.corpo.solicitacao?.id ?? sol.corpo.id;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${solicitacao}/finalizar`)).status, 200);
  const forn = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Siderúrgica' } })).corpo.fornecedor.id as string;
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: solicitacao, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: [forn] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  fornecedor = (await detalhe()).fornecedores[0].id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('o detalhe da cotação traz os fatores em kg de cada item', { skip: semBanco }, async () => {
  const item = (await detalhe()).itens.find((i: { descricao: string }) => i.descricao === 'Vergalhão 16,0 mm');
  assert.equal(item.orcamentoKg, true);
  assert.equal(item.fatoresKg.barra, 20);
  assert.equal(item.fatoresKg.t, 1000);
});

test('tonelada vira barra: 5.000 R$/t com Barra = 20 Kg dá 100 R$/barra', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Vergalhão 16,0 mm'), precoUnitario: 5000, unidade: 't' }]);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const o = await oferta('Vergalhão 16,0 mm');
  assert.equal(o.precoUnitario, 100);
  assert.equal(o.unidadeCotada, 't');
  assert.equal(o.precoCotado, 5000);
});

test('kg vira barra: 2 R$/kg com Barra = 20 Kg dá 40 R$/barra', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Vergalhão 16,0 mm'), precoUnitario: 2, unidade: 'kg' }]);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal((await oferta('Vergalhão 16,0 mm')).precoUnitario, 40);
});

test('sem unidade informada, o preço segue na unidade do pedido', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Vergalhão 16,0 mm'), precoUnitario: 60, unidade: null }]);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const o = await oferta('Vergalhão 16,0 mm');
  assert.equal(o.precoUnitario, 60);
  assert.equal(o.unidadeCotada, null);
});

test('unidade sem cadastro de kg é recusada com a orientação', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Vergalhão 16,0 mm'), precoUnitario: 9, unidade: 'm' }]);
  assert.equal(r.status, 400);
  assert.match(r.corpo.erro, /Falta a unidade m no cadastro de "Vergalhão 16,0 mm"/);
});

test('sem o cadastro da obra, usa o Barra = 20 Kg da tabela de insumos da empresa', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Arame recozido'), precoUnitario: 5000, unidade: 't' }]);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal((await oferta('Arame recozido')).precoUnitario, 100);
});

test('cotado em t com pedido em kg: 5.000 R$/t dá 5 R$/kg', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Fio sem cadastro'), precoUnitario: 5000, unidade: 't' }]);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal((await oferta('Fio sem cadastro')).precoUnitario, 5);
});

test('unidade de compra sem cadastro é recusada com a orientação', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Fio sem cadastro'), precoUnitario: 5000, unidade: 'Caixa' }]);
  assert.equal(r.status, 400);
  assert.match(r.corpo.erro, /Falta a unidade Caixa no cadastro de "Fio sem cadastro"/);
  assert.match(r.corpo.erro, /Engenharia › Obra › Insumos › Editar/);
});
