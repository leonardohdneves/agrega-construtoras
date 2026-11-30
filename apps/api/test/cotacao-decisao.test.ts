// Decisão da cotação: menor preço entre os fornecedores escolhidos, ou todos os itens de um fornecedor.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let cotacao: string;
let itemA: string; // cabo: f1 = 10, f2 = 8, f3 = 12
let itemB: string; // fio: f1 = 5, f3 = 4 (f2 não cotou)
let f1: string;
let f2: string;
let f3: string;

const decidir = (corpo: Record<string, unknown>) => ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/vencedores`, { corpo });
const vencedores = async () => {
  const c = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  return Object.fromEntries(c.itens.map((i: { descricao: string; vencedorId: string | null }) => [i.descricao, i.vencedorId]));
};

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_cotacao_decisao');
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-COT', nome: 'Obra cotação' } })).corpo.obra.id as string;
  await ctx.banco.query(`UPDATE obras SET nivel_apropriacao = 'obra' WHERE id = $1`, [obra]);
  const a = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'C1', 'Cabo', 'm', 900) RETURNING id`, [obra])).rows[0].id;
  const b = (await ctx.banco.query(`INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, preco_centavos) VALUES ($1, 'insumo', 'F1', 'Fio', 'm', 500) RETURNING id`, [obra])).rows[0].id;
  itemA = a;
  itemB = b;
  const sol = await ctx.pedir('dono', 'POST', '/api/sup/solicitacoes', {
    corpo: { obraId: obra, data: '2026-11-02', necessidade: null, observacao: null, itens: [{ obraItemId: a, eapNoId: null, quantidade: 10, unidade: null, dataNecessaria: null, observacao: null }, { obraItemId: b, eapNoId: null, quantidade: 4, unidade: null, dataNecessaria: null, observacao: null }] },
  });
  assert.equal(sol.status, 201, JSON.stringify(sol.corpo));
  const solicitacao = sol.corpo.solicitacao?.id ?? sol.corpo.id;
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${solicitacao}/finalizar`)).status, 200);
  f1 = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Fornecedor 1' } })).corpo.fornecedor.id;
  f2 = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Fornecedor 2' } })).corpo.fornecedor.id;
  f3 = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Fornecedor 3' } })).corpo.fornecedor.id;
  const c = await ctx.pedir('dono', 'POST', '/api/sup/cotacoes', { corpo: { solicitacaoId: solicitacao, data: '2026-11-03', prazoResposta: null, observacao: null, fornecedorIds: [f1, f2, f3] } });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  cotacao = c.corpo.cotacao?.id ?? c.corpo.id;
  const det = (await ctx.pedir('dono', 'GET', `/api/sup/cotacoes/${cotacao}`)).corpo.cotacao;
  const cf = Object.fromEntries(det.fornecedores.map((x: { fornecedorId: string; id: string }) => [x.fornecedorId, x.id]));
  const resposta = async (fornecedor: string, precos: { itemId: string; precoUnitario: number | null }[]) => {
    const r = await ctx.pedir('dono', 'PUT', `/api/sup/cotacoes/${cotacao}/respostas/${cf[fornecedor]}`, {
      corpo: { condicaoPagamento: '30 dias', frete: 0, desconto: 0, validade: null, observacao: '', precos },
    });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
  };
  // A resposta usa os itens da cotação (ids próprios), não os da obra.
  const ci = Object.fromEntries(det.itens.map((i: { descricao: string; id: string }) => [i.descricao, i.id]));
  await resposta(f1, [{ itemId: ci.Cabo, precoUnitario: 10 }, { itemId: ci.Fio, precoUnitario: 5 }]);
  await resposta(f2, [{ itemId: ci.Cabo, precoUnitario: 8 }, { itemId: ci.Fio, precoUnitario: null }]);
  await resposta(f3, [{ itemId: ci.Cabo, precoUnitario: 12 }, { itemId: ci.Fio, precoUnitario: 4 }]);
  // As decisões usam o id do fornecedor dentro da cotação (o mesmo das ofertas), não o do cadastro.
  [f1, f2, f3] = [cf[f1], cf[f2], cf[f3]];
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('menor preço entre os escolhidos ignora os demais, com justificativa geral onde não é o mais barato', { skip: semBanco }, async () => {
  // Escolhidos: f1 e f2. Cabo: f2 (8). Fio: f1 (5), embora f3 tenha 4 — por isso precisa da justificativa geral.
  assert.equal((await decidir({ menorPreco: true, fornecedorIds: [f1, f2] })).status, 400, 'sem justificativa, o fio fora do menor geral é recusado');
  const r = await decidir({ menorPreco: true, fornecedorIds: [f1, f2], justificativa: 'Fornecedor 3 não entrega a tempo' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const v = await vencedores();
  assert.equal(v.Cabo, f2);
  assert.equal(v.Fio, f1);
});

test('todos os itens de um fornecedor, mesmo que não seja o mais barato', { skip: semBanco }, async () => {
  assert.equal((await decidir({ fornecedorId: f3 })).status, 400, 'o cabo do fornecedor 3 não é o menor: precisa de justificativa');
  const r = await decidir({ fornecedorId: f3, justificativa: 'Compra unificada com entrega única' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const v = await vencedores();
  assert.equal(v.Cabo, f3);
  assert.equal(v.Fio, f3);
});

test('fornecedor que não cotou um item deixa o item sem escolha', { skip: semBanco }, async () => {
  const r = await decidir({ fornecedorId: f2, justificativa: 'Só o cabo' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const v = await vencedores();
  assert.equal(v.Cabo, f2);
  assert.equal(v.Fio, null);
});

test('menor preço sem seleção continua valendo para todos os fornecedores', { skip: semBanco }, async () => {
  const r = await decidir({ menorPreco: true });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const v = await vencedores();
  assert.equal(v.Cabo, f2);
  assert.equal(v.Fio, f3);
});

test('fornecedor de outra cotação é recusado', { skip: semBanco }, async () => {
  const outro = '00000000-0000-4000-8000-000000000000';
  assert.equal((await decidir({ fornecedorId: outro })).status, 400);
  assert.equal((await decidir({ menorPreco: true, fornecedorIds: [outro] })).status, 400);
});
