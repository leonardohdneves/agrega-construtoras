// Interpretação da leitura de proposta: desconto por item, unidade impressa e desconto geral.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpretarRespostaLida, type ItemCotacaoLeitura } from '../src/lib/ia-cotacao.ts';

const itens: ItemCotacaoLeitura[] = [
  { id: '11111111-1111-4111-8111-111111111111', codigo: '1', descricao: 'Vergalhão 12,5', unidade: 'Barra', quantidade: 36 },
  { id: '22222222-2222-4222-8222-222222222222', codigo: '2', descricao: 'Vergalhão 16', unidade: 'Barra', quantidade: 80 },
];

test('mantém o preço impresso, o desconto por item e a unidade impressa', () => {
  const r = interpretarRespostaLida({ precos: [{ itemId: itens[0].id, precoUnitario: 5505.24, descontoPercentual: 5, unidade: 'TO' }] }, itens);
  assert.deepEqual(r.precos, [{ itemId: itens[0].id, precoUnitario: 5505.24, descontoPercentual: 5, unidade: 'TO' }]);
  assert.equal(r.descontoTotal, null);
});

test('desconto fora de 0 a 100 vira sem desconto, com dúvida registrada', () => {
  const r = interpretarRespostaLida({ precos: [{ itemId: itens[0].id, precoUnitario: 10, descontoPercentual: 150 }] }, itens);
  assert.equal(r.precos[0].descontoPercentual, null);
  assert.ok(r.duvidas.some((d) => /Desconto inválido/.test(d)));
});

test('desconto geral em reais e demais dados da proposta', () => {
  const r = interpretarRespostaLida(
    { precos: [], descontoTotal: 250, prazoEntregaDias: 20, condicaoPagamento: 'Venda Prazo 28/35/42', frete: 0, validade: '2026-11-15', observacao: 'Mínimo 1 t' },
    itens,
  );
  assert.equal(r.descontoTotal, 250);
  assert.equal(r.prazoEntregaDias, 20);
  assert.equal(r.condicaoPagamento, 'Venda Prazo 28/35/42');
  assert.equal(r.frete, 0);
  assert.equal(r.validade, '2026-11-15');
  assert.equal(r.observacao, 'Mínimo 1 t');
});

test('item repetido ou sem id válido é descartado; item sem preço vai para as dúvidas', () => {
  const r = interpretarRespostaLida(
    { precos: [{ itemId: itens[0].id, precoUnitario: 1 }, { itemId: itens[0].id, precoUnitario: 2 }, { itemId: 'x', precoUnitario: 3 }] },
    itens,
  );
  assert.equal(r.precos.length, 1);
  assert.ok(r.duvidas.some((d) => /Sem preço na proposta: Vergalhão 16/.test(d)));
});
