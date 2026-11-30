// Nota com itens impressos já com desconto: o desconto entra uma vez só. Valores em centavos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completarLeitura, notaVazia } from '../src/lib/nota-pdf.ts';

const item = (valor: number) => ({ codigo: null, descricao: 'VERGALHAO CA50', ncm: null, cfop: null, unidade: 'BR', quantidade: 1, valor });
const nota = (valores: number[], produtos: number | null) => {
  const n = notaVazia();
  n.itens = valores.map(item);
  n.totais = { produtos, frete: 0, seguro: 0, desconto: 456720, outras: 0, ipi: 0, icmsSt: 0, total: 1690000 };
  return completarLeitura(n);
};
const soma = (v: { valor: number }[]) => v.reduce((s, i) => s + i.valor, 0);

test('itens líquidos com o bruto na nota: voltam ao bruto e o desconto fica uma vez', () => {
  const r = nota([910058, 534226, 245716], 2146720);
  assert.deepEqual(r.itens.map((i) => i.valor), [1156000, 678600, 312120]);
  assert.equal(r.totais.produtos, 2146720);
  assert.equal(r.totais.desconto, 456720);
  assert.equal(soma(r.itens) - r.totais.desconto, 1690000);
});

test('itens líquidos sem o bruto na nota: o desconto não é subtraído de novo', () => {
  const r = nota([910058, 534226, 245716], null);
  assert.equal(r.totais.desconto, 0);
  assert.equal(r.totais.produtos, 1690000);
});

test('itens brutos: o desconto continua sendo subtraído uma vez', () => {
  const r = nota([1156000, 678600, 312120], 2146720);
  assert.deepEqual(r.itens.map((i) => i.valor), [1156000, 678600, 312120]);
  assert.equal(r.totais.desconto, 456720);
});
