import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarResumoObra } from '../src/lib/resumo-obra.ts';

// Duas etapas de R$ 1.000,00 (100000 centavos) cada, folhas e etapas no mesmo nível.
const nosEap = [
  { id: 'e1', paiId: null, codigo: '1', nivel: 'etapa', descricao: 'Fundações' },
  { id: 'e2', paiId: null, codigo: '2', nivel: 'etapa', descricao: 'Estrutura' },
];
const base = {
  nosEap,
  custos: new Map([['e1', 100000], ['e2', 100000]]),
  planejado: [
    { eapNoId: 'e1', inicio: '2027-02-01', fim: '2027-03-31', custo: 100000 },
    { eapNoId: 'e2', inicio: '2027-04-01', fim: '2027-05-31', custo: 100000 },
  ],
  medicoes: [{ data: '2027-03-31', itens: new Map([['e1', 100], ['e2', 20]]) }],
  despesas: [{ data: '2027-03-15', valor: 110000 }],
  custoTotal: 200000,
};
const obra = { id: 'o1', nome: 'Ipê', cidade: 'Palmas', uf: 'TO' };

test('resumo: avanço, etapas, índices e projeção de custo', () => {
  const r = montarResumoObra(obra, base, '2027-04-10');
  assert.equal(r.avancoFisico, 60); // (100000 + 20000) / 200000
  assert.equal(r.inicio, '2027-02-01');
  assert.equal(r.terminoPrevisto, '2027-05-31');
  assert.deepEqual(r.etapas.map((e) => [e.nome, e.real]), [['Fundações', 100], ['Estrutura', 20]]);
  assert.equal(r.cpi, 1.09); // 120000 / 110000
  assert.equal(r.custoOrcado, 2000);
  assert.equal(r.custoGasto, 1100);
  assert.equal(r.custoProjetado, Math.round((2000 / (120000 / 110000)) * 100) / 100);
  assert.ok(r.curva.length >= 4 && r.curva.every((p) => p.previsto >= 0 && p.previsto <= 100));
  assert.deepEqual(r.fotos, []);
});

test('resumo: obra sem planejamento nem medição não quebra', () => {
  const r = montarResumoObra(obra, { ...base, planejado: [], medicoes: [], despesas: [], custoTotal: 0, custos: new Map() }, '2027-04-10');
  assert.equal(r.avancoFisico, 0);
  assert.equal(r.spi, null);
  assert.equal(r.cpi, null);
  assert.deepEqual(r.curva, []);
  assert.equal(r.inicio, '');
});

test('resumo: não expõe campos sensíveis', () => {
  const r = montarResumoObra(obra, base, '2027-04-10');
  assert.deepEqual(Object.keys(r).sort(), ['avancoFisico', 'cpi', 'curva', 'custoGasto', 'custoOrcado', 'custoProjetado', 'etapas', 'fotos', 'geradoEm', 'inicio', 'obra', 'previstoAteHoje', 'spi', 'terminoPrevisto']);
});
