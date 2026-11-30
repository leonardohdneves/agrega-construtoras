// Leitura da despesa traz os itens; a EAP informa o nível de apropriação e as opções seguem esse nível.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lancamentoDaIa } from '../src/lib/ia-lancamento.ts';

test('itens lidos: descrição obrigatória; quantidade e valor inválidos viram vazio', () => {
  const r = lancamentoDaIa({ itens: [{ descricao: ' Cimento ', quantidade: 10, unidade: 'SC', valorTotal: 350.5 }, { quantidade: 1 }, { descricao: 'Areia', quantidade: -1 }] });
  assert.deepEqual(r.itens, [
    { descricao: 'Cimento', quantidade: 10, unidade: 'SC', valor: 350.5 },
    { descricao: 'Areia', quantidade: null, unidade: null, valor: null },
  ]);
});

test('opções da EAP: só o nível da obra, com o caminho completo', async () => {
  const { opcoesEap } = await import(new URL('../../web/src/componentes/eapOpcoes.ts', import.meta.url).href);
  const nos = [
    { id: 'e', codigo: '1', descricao: 'Estrutura', nivel: 'etapa', paiId: null },
    { id: 's', codigo: '1.1', descricao: 'Paredes', nivel: 'subetapa', paiId: 'e' },
    { id: 't', codigo: '1.1.1', descricao: 'Armação', nivel: 'tarefa', paiId: 's' },
  ];
  assert.deepEqual(opcoesEap(nos, 'etapa'), [{ id: 'e', rotulo: '1 Estrutura' }]);
  assert.deepEqual(opcoesEap(nos, 'subetapa'), [{ id: 's', rotulo: '1 Estrutura › 1.1 Paredes' }]);
  assert.deepEqual(opcoesEap(nos, 'tarefa'), [{ id: 't', rotulo: '1 Estrutura › 1.1 Paredes › 1.1.1 Armação' }]);
});
