// Desconto não é aplicado duas vezes: quando os itens já vêm com o desconto (somam o total da nota), a leitura não subtrai de novo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completarLeitura, notaVazia } from '../src/lib/nota-pdf.ts';

const item = (valor: number) => ({ codigo: null, descricao: 'VERGALHAO CA50 16 MM', ncm: null, cfop: null, unidade: 'BR', quantidade: 1, valor });

test('itens já líquidos do desconto: o desconto não é subtraído de novo', () => {
  const n = notaVazia();
  n.itens = [item(9100.58), item(3121.2), item(4678.22)];
  n.totais = { produtos: null, frete: 0, seguro: 0, desconto: 4567.2, outras: 0, ipi: 0, icmsSt: 0, total: 16900 };
  const r = completarLeitura(n);
  assert.equal(r.totais.desconto, 0);
  assert.equal(r.totais.produtos, 16900);
  assert.ok(r.avisos.some((a) => /já são o total da nota/.test(a)));
});

test('itens brutos: o desconto continua sendo subtraído uma vez', () => {
  const n = notaVazia();
  n.itens = [item(10000), item(11467.2)];
  n.totais = { produtos: null, frete: 0, seguro: 0, desconto: 4567.2, outras: 0, ipi: 0, icmsSt: 0, total: 16900 };
  const r = completarLeitura(n);
  assert.equal(r.totais.desconto, 4567.2);
  assert.equal(r.totais.produtos, 21467.2);
});
