// Alçada de aprovação: o gestor aprova qualquer valor, como o dono; os demais seguem o limite do administrador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { podeAprovar, textoRegras } from '../src/lib/aprovacao.ts';

const semLimite = { adminAte: null, dispensaAte: null };
const comLimite = { adminAte: 100_000, dispensaAte: null };

test('dono e gestor aprovam qualquer valor, mesmo sem limite de administrador', () => {
  for (const perfil of ['dono', 'gestor']) {
    assert.equal(podeAprovar({ perfil, administrador: false }, 999_999_999, semLimite), true, perfil);
    assert.equal(podeAprovar({ perfil, administrador: false }, 999_999_999, comLimite), true, perfil);
  }
});

test('demais perfis seguem o limite do administrador', () => {
  assert.equal(podeAprovar({ perfil: 'comprador', administrador: false }, 1_000, comLimite), false);
  assert.equal(podeAprovar({ perfil: 'comprador', administrador: true }, 1_000, comLimite), true);
  assert.equal(podeAprovar({ perfil: 'comprador', administrador: true }, 200_000, comLimite), false);
  assert.equal(podeAprovar({ perfil: 'comprador', administrador: true }, 1_000, semLimite), false);
});

test('texto das regras menciona o gestor', () => {
  assert.match(textoRegras(semLimite), /dono e o gestor/);
  assert.match(textoRegras(comLimite), /só o dono e o gestor/);
});
