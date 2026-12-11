import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aparelhoBloqueadoAgora, JANELA_DESBLOQUEIO } from '../src/sessao.ts';

const agora = 1_800_000_000;

test('aparelho sem chave cadastrada nunca fica bloqueado', () => {
  assert.equal(aparelhoBloqueadoAgora(false, undefined, agora), false);
  assert.equal(aparelhoBloqueadoAgora(false, agora - 10 * JANELA_DESBLOQUEIO, agora), false);
});

test('aparelho cadastrado sem desbloqueio registrado fica bloqueado', () => {
  assert.equal(aparelhoBloqueadoAgora(true, undefined, agora), true);
});

test('desbloqueado há pouco tempo fica liberado; passada a janela, bloqueia', () => {
  assert.equal(aparelhoBloqueadoAgora(true, agora - 60, agora), false);
  assert.equal(aparelhoBloqueadoAgora(true, agora - JANELA_DESBLOQUEIO, agora), false);
  assert.equal(aparelhoBloqueadoAgora(true, agora - JANELA_DESBLOQUEIO - 1, agora), true);
});

test('janela de desbloqueio é de 30 minutos', () => {
  assert.equal(JANELA_DESBLOQUEIO, 30 * 60);
});
