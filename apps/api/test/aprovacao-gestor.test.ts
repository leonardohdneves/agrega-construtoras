// Alçada de aprovação: o gestor aprova qualquer valor, como o dono; os demais seguem o limite do administrador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehAutorDoDocumento, podeAprovar, podeAprovarDocumento, textoRegras } from '../src/lib/aprovacao.ts';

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

test('quem lançou ou enviou não aprova o próprio documento, exceto o dono', () => {
  const doc = { criado_por_id: 'u1', enviado_aprovacao_por_id: 'u2' };
  for (const id of ['u1', 'u2']) {
    assert.equal(ehAutorDoDocumento({ id, perfil: 'gestor' }, doc), true, id);
    assert.equal(podeAprovarDocumento({ id, perfil: 'gestor', administrador: true }, 1_000, semLimite, doc), false, id);
    assert.equal(podeAprovarDocumento({ id, perfil: 'dono', administrador: true }, 1_000, semLimite, doc), true, id);
  }
  assert.equal(podeAprovarDocumento({ id: 'u3', perfil: 'gestor', administrador: true }, 1_000, semLimite, doc), true);
  assert.equal(podeAprovarDocumento({ id: 'u3', perfil: 'comprador', administrador: true }, 200_000, comLimite, doc), false, 'fora da alçada');
});

test('acesso somente leitura não aprova nem recebe ações, mesmo sendo gestor', async () => {
  const { semAcoesParaLeitor } = await import('../src/lib/aprovacao.ts');
  assert.equal(podeAprovar({ perfil: 'gestor', administrador: false, somenteLeitura: true }, 1_000, semLimite), false);
  assert.equal(podeAprovar({ perfil: 'comprador', administrador: true, somenteLeitura: true }, 1_000, comLimite), false);
  assert.equal(podeAprovarDocumento({ id: 'u9', perfil: 'gestor', administrador: false, somenteLeitura: true }, 1_000, semLimite, {}), false);
  assert.equal(podeAprovar({ perfil: 'gestor', administrador: false, somenteLeitura: false }, 1_000, semLimite), true);
  assert.deepEqual(semAcoesParaLeitor({ somenteLeitura: true }, { aprovar: true, editar: true, cancelar: false }), { aprovar: false, editar: false, cancelar: false });
  assert.deepEqual(semAcoesParaLeitor({ somenteLeitura: false }, { aprovar: true, editar: false }), { aprovar: true, editar: false });
});
