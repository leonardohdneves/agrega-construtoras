// Sugestão de itens da nota para o pedido: unidades de massa se convertem; as demais seguem iguais.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sugerirVinculos } from '../src/rotas/notas.ts';

const ped = (unidade: string, quantidade = 2, descricao = 'AÇO CA-50 12,5 MM VERGALHÃO') => [{ id: 'p1', descricao, unidade, quantidade, recebido: 0 }];
const nota = (unidade: string, quantidade = 1952, descricao = 'VERGALHAO CA50 12.5MM') => [{ id: 'n1', descricao, unidade, quantidade }];

test('pedido em tonelada e nota em kg: casa e converte a quantidade', () => {
  assert.deepEqual(sugerirVinculos(nota('KG'), ped('T')), [{ notaItemId: 'n1', pedidoItemId: 'p1', quantidade: 1.952 }]);
});
test('pedido em kg e nota em tonelada: converte no outro sentido', () => {
  assert.deepEqual(sugerirVinculos(nota('TON', 1.5), ped('kg', 5000)), [{ notaItemId: 'n1', pedidoItemId: 'p1', quantidade: 1500 }]);
});
test('mesma unidade com outra grafia continua casando sem conversão', () => {
  assert.deepEqual(sugerirVinculos(nota('TON', 2), ped('T')), [{ notaItemId: 'n1', pedidoItemId: 'p1', quantidade: 2 }]);
});
test('a quantidade sugerida não passa do saldo do pedido', () => {
  assert.equal(sugerirVinculos(nota('KG', 5000), ped('T', 2))[0].quantidade, 2);
});
test('massa não casa com unidade que não é de massa, nem bitola diferente', () => {
  assert.deepEqual(sugerirVinculos(nota('M3'), ped('T')), []);
  assert.deepEqual(sugerirVinculos(nota('KG', 1000, 'VERGALHAO CA50 8.0MM'), ped('T')), []);
});
