// Pareamento nota × pedido: mesma bitola escrita de jeitos diferentes (mm e polegada) e mesmo material.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bitolaMm, sugerirPares } from '../src/rotas/suprimentos.ts';

test('bitola em mm e em polegada', () => {
  assert.equal(bitolaMm('VERGALHAO CA50 16 MM 5/8 12M'), 16);
  assert.equal(bitolaMm('ACO CA-50, 16,0 MM, VERGALHAO'), 16);
  assert.equal(bitolaMm('VERGALHAO CA50 8 MM 5/16 12M'), 8);
  assert.equal(bitolaMm('VERGALHAO CA50 12.5 MM 1/2 12M'), 12.5);
  assert.equal(bitolaMm('ACO CA-50, 12,5 MM, VERGALHAO'), 12.5);
  assert.equal(bitolaMm('CIMENTO CP II'), null);
  assert.equal(bitolaMm('VERGALHAO 3/8'), 9.5);
});

test('nota em mm e polegada casa com o pedido pela bitola e pelo material', () => {
  const pedido = [
    { id: 'p8', descricao: 'ACO CA-50, 8,0 MM, VERGALHAO', insumo_id: null, unidade: 'Barra' },
    { id: 'p16', descricao: 'ACO CA-50, 16,0 MM, VERGALHAO', insumo_id: null, unidade: 'Barra' },
    { id: 'p125', descricao: 'ACO CA-50, 12,5 MM, VERGALHAO', insumo_id: null, unidade: 'Barra' },
  ];
  const nota = [
    { id: 'n16', descricao: 'VERGALHAO CA50 16 MM 5/8 12M', insumo_id: null, quantidade: 80, fator: null, unidade: 'BR' },
    { id: 'n8', descricao: 'VERGALHAO CA50 8 MM 5/16 12M', insumo_id: null, quantidade: 180, fator: null, unidade: 'BR' },
    { id: 'n125', descricao: 'VERGALHAO CA50 12.5 MM 1/2 12M', insumo_id: null, quantidade: 36, fator: null, unidade: 'BR' },
  ];
  const r = sugerirPares(nota, pedido);
  assert.deepEqual(r.map((x) => x.pedidoItemId), ['p16', 'p8', 'p125']);
});

test('material diferente com a mesma bitola não casa', () => {
  const pedido = [{ id: 'p', descricao: 'TELA SOLDADA 16 MM', insumo_id: null, unidade: 'm2' }];
  const nota = [{ id: 'n', descricao: 'VERGALHAO CA50 16 MM 5/8', insumo_id: null, quantidade: 1, fator: null, unidade: 'BR' }];
  assert.equal(sugerirPares(nota, pedido)[0].pedidoItemId, null);
});
