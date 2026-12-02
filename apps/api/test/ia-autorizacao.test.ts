import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { autorizacaoDaIa, lerNotaServicoComIa } from '../src/lib/ia-autorizacao.ts';

const original = globalThis.fetch;
const oldKey = process.env.ANTHROPIC_API_KEY;
afterEach(() => {
  globalThis.fetch = original;
  if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = oldKey;
});

test('nota de serviço: limpa os campos e diferencia retenção zero de retenção ausente', () => {
  const r = autorizacaoDaIa({
    documento: '  NFS-e 1234 ',
    vencimento: '2026-12-17',
    formaPagamento: 'pix',
    valorBruto: '15.780,00',
    iss: 315.6,
    inss: 0,
    ir: null,
    pcc: 'abc',
    observacao: 'Banco 001, ag. 1234, c/c 5678-9',
    duvidas: ['Vencimento'],
  });
  assert.equal(r.documento, 'NFS-e 1234');
  assert.equal(r.vencimento, '2026-12-17');
  assert.equal(r.formaPagamento, 'pix');
  assert.equal(r.valorBruto, 15780);
  assert.equal(r.iss, 315.6);
  assert.equal(r.inss, 0, 'a nota diz que não reteve');
  assert.equal(r.ir, null, 'a nota não informa');
  assert.equal(r.pcc, null, 'valor inválido não entra');
  assert.deepEqual(r.duvidas, ['Vencimento']);
});

test('nota de serviço: forma de pagamento fora da lista e data inválida viram vazio', () => {
  const r = autorizacaoDaIa({ formaPagamento: 'permuta', vencimento: '17/12/2026', documento: '   ' });
  assert.equal(r.formaPagamento, null);
  assert.equal(r.vencimento, null);
  assert.equal(r.documento, null);
});

test('nota de serviço: lê pela ferramenta da API e devolve os dados limpos', async () => {
  process.env.ANTHROPIC_API_KEY = 'chave-teste';
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'registrar_nota_servico', input: { documento: 'NFS-e 99', iss: 10, valorBruto: 500 } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  const r = await lerNotaServicoComIa(Buffer.from('%PDF-1.4 teste'), 'application/pdf');
  assert.equal(r.documento, 'NFS-e 99');
  assert.equal(r.iss, 10);
  assert.equal(r.inss, null);
});
