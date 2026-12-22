// Curva S do Gerencial: rótulos do eixo curtos e margem que cabe o maior rótulo (valores acima de R$ 1 milhão
// eram cortados). Relatórios de campo: sem o recurso Centrais de produção, a página abre nas Medições físicas.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const eixo = await import(new URL('../../web/src/componentes/eixoGrafico.ts', import.meta.url).href);
const abas = await import(new URL('../../web/src/paginas/campoRelatoriosAbas.ts', import.meta.url).href);
const { formatarMoedaEixo, margemEsquerdaEixo, ancoraRotuloX } = eixo;
const { abasRelatoriosCampo, abaRelatoriosCampo } = abas;

test('eixo da Curva S usa valores curtos em reais', () => {
  assert.equal(formatarMoedaEixo(0), 'R$ 0');
  assert.equal(formatarMoedaEixo(850), 'R$ 850');
  assert.equal(formatarMoedaEixo(750_000), 'R$ 750 mil');
  assert.equal(formatarMoedaEixo(1_000_000), 'R$ 1 mi');
  assert.equal(formatarMoedaEixo(1_250_000), 'R$ 1,25 mi');
  assert.equal(formatarMoedaEixo(12_500_000), 'R$ 12,5 mi');
  assert.equal(formatarMoedaEixo(2_000_000_000), 'R$ 2 bi');
  assert.equal(formatarMoedaEixo(-500_000), '-R$ 500 mil');
});

test('margem do eixo cabe o maior rótulo e não fica abaixo da de antes', () => {
  assert.equal(margemEsquerdaEixo(['R$ 0', 'R$ 1 mi']), 74);
  // O rótulo completo de R$ 1 milhão (15 caracteres) não cabia nos 74 de antes.
  const completo = margemEsquerdaEixo(['R$ 1.000.000,00']);
  assert.ok(completo > 74 + 10, `margem ${completo}`);
  // Todos os rótulos de uma obra de R$ 25 milhões cabem com folga.
  const rotulos = [0, 0.25, 0.5, 0.75, 1].map((f) => formatarMoedaEixo(f * 30_000_000));
  const m = margemEsquerdaEixo(rotulos);
  for (const r of rotulos) assert.ok(r.length * 12 * 0.62 + 10 <= m, `${r} em ${m}`);
});

test('o último mês do eixo horizontal alinha pelo fim para não passar da borda', () => {
  assert.equal(ancoraRotuloX(6, 7), 'end');
  assert.equal(ancoraRotuloX(0, 7), 'middle');
  assert.equal(ancoraRotuloX(3, 7), 'middle');
  assert.equal(ancoraRotuloX(0, 1), 'middle');
});

test('relatórios de campo sem centrais de produção mostram só as medições físicas', () => {
  for (const recursos of [[], ['canteiro_horizontal'], null, undefined]) {
    assert.deepEqual(abasRelatoriosCampo(recursos).map((a: { id: string }) => a.id), ['medicoes']);
    assert.equal(abaRelatoriosCampo(null, recursos), 'medicoes');
    assert.equal(abaRelatoriosCampo('os', recursos), 'medicoes');
    assert.equal(abaRelatoriosCampo('analise', recursos), 'medicoes');
  }
});

test('relatórios de campo com centrais de produção mantêm as três abas e abrem nas OS', () => {
  const recursos = ['canteiro_horizontal', 'centrais'];
  assert.deepEqual(abasRelatoriosCampo(recursos).map((a: { id: string }) => a.id), ['os', 'analise', 'medicoes']);
  assert.equal(abaRelatoriosCampo(null, recursos), 'os');
  assert.equal(abaRelatoriosCampo('analise', recursos), 'analise');
  assert.equal(abaRelatoriosCampo('medicoes', recursos), 'medicoes');
  assert.equal(abaRelatoriosCampo('qualquer', recursos), 'os');
});
