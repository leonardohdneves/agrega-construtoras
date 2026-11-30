// Preço cotado em outra unidade (kg ou t) é convertido para a unidade do pedido pelo fator kg do insumo da obra.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let cotacao: string;
let fornecedor: string; // id do fornecedor dentro da cotação
let itemAco: string; // vergalhão em barra, com kg cadastrado: 1 kg = 0,05 barra (1 t = 50 barras)
let itemArame: string; // arame em barra: sem kg no insumo da obra, mas com kg na tabela de insumos da empresa (mesmo código)
let itemFio: string; // fio em barra: sem kg em nenhum cadastro

const resposta = (precos: { itemId: string; precoUnitario: number | null; unidade?: string | null }[]) =>
  ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${fornecedor}`, {
    corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos },
  });
const oferta = async (descricao: string) => {
  const c = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  const item = c.itens.find((i: { descricao: string }) => i.descricao === descricao);
  return item.ofertas.find((o: { cotacaoFornecedorId: string }) => o.cotacaoFornecedorId === fornecedor);
};

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_cotacao_unidade');
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-UN', nome: 'Obra unidades' } })).corpo.obra.id as string;
  await ctx.banco.query(`UPDATE obras SET nivel_apropriacao = 'obra' WHERE id = $1`, [obra]);
  itemAco = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'AC16', 'Vergalhão 16,0 mm', 'barra', 3000) RETURNING id`, [obra])).rows[0].id;
  await ctx.banco.query(`INSERT INTO obra_insumo_unidades (obra_item_id, unidade, fator) VALUES ($1, 'kg', 0.05)`, [itemAco]);
  itemArame = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'AR1', 'Arame recozido', 'barra', 1000) RETURNING id`, [obra])).rows[0].id;
  itemFio = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'FS9', 'Fio sem cadastro', 'barra', 1000) RETURNING id`, [obra])).rows[0].id;
  // Tabela de insumos da empresa: o arame tem o kg cadastrado aqui (mesmo código), não no insumo da obra.
  const tabela = (await ctx.pedir('dono', 'POST', '/api/eng/tabelas', { corpo: { fonte: 'proprio', nome: 'Insumos da empresa', uf: null, mesReferencia: null, desonerado: false, csv: null } })).corpo.tabela.id as string;
  const cadastrado = await ctx.pedir('dono', 'POST', `/api/eng/tabelas/${tabela}/itens`, { corpo: { tipo: 'insumo', codigo: 'AR1', descricao: 'Arame recozido', unidade: 'barra', preco: 10, unidadesCompra: [{ unidade: 'kg', fator: 0.05 }] } });
  assert.equal(cadastrado.status, 201, JSON.stringify(cadastrado.corpo));
  const sol = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', {
    corpo: {
      obraId: obra, data: '2026-11-02', necessidade: null, observacao: null,
      itens: [
        { obraItemId: itemAco, eapNoId: null, quantidade: 10, unidade: null, dataNecessaria: null, observacao: null },
        { obraItemId: itemArame, eapNoId: null, quantidade: 4, unidade: null, dataNecessaria: null, observacao: null },
        { obraItemId: itemFio, eapNoId: null, quantidade: 2, unidade: null, dataNecessaria: null, observacao: null },
      ],
    },
  });
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  const solicitacao = sol.corpo.solicitacao?.id ?? sol.corpo.id;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${solicitacao}/finalizar`)).status, 200);
  const forn = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Siderúrgica' } })).corpo.fornecedor.id as string;
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: solicitacao, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: [forn] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  fornecedor = det.fornecedores[0].id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const itemDe = async (descricao: string) => ((await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao.itens as { id: string; descricao: string }[]).find((i) => i.descricao === descricao)!.id;

test('tonelada vira barra pelo fator kg: 5.000 R$/t com 50 barras por t dá 100 R$/barra', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Vergalhão 16,0 mm'), precoUnitario: 5000, unidade: 't' }]);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const o = await oferta('Vergalhão 16,0 mm');
  assert.equal(o.precoUnitario, 100);
  assert.equal(o.unidadeCotada, 't');
  assert.equal(o.precoCotado, 5000);
});

test('kg vira barra: 2 R$/kg com 0,05 barra por kg dá 40 R$/barra', { skip: semBanco }, async () => {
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

test('unidade sem conversão é recusada', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Vergalhão 16,0 mm'), precoUnitario: 9, unidade: 'm' }]);
  assert.equal(r.status, 400);
  assert.match(r.corpo.erro, /não há conversão de "m"/);
});

test('sem kg no insumo da obra, usa o kg do insumo de mesmo código nas tabelas da empresa', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Arame recozido'), precoUnitario: 5000, unidade: 't' }]);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal((await oferta('Arame recozido')).precoUnitario, 100);
});

test('insumo sem kg em nenhum cadastro é recusado com a orientação', { skip: semBanco }, async () => {
  const r = await resposta([{ itemId: await itemDe('Fio sem cadastro'), precoUnitario: 5000, unidade: 't' }]);
  assert.equal(r.status, 400);
  assert.match(r.corpo.erro, /Falta a unidade kg para "Fio sem cadastro"/);
  assert.match(r.corpo.erro, /Engenharia › Obra › Insumos › Editar/);
});
