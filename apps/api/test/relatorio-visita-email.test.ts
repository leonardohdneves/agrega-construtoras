import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configEmail } from '../src/lib/email.ts';
import { assuntoPadrao, emailRelatorioVisita } from '../src/lib/relatorio-visita-email.ts';
import { urlParaLog } from '../src/lib/endurecimento.ts';

const cfg = configEmail({ RESEND_API_KEY: 'k', EMAIL_FROM: 'Agrega <avisos@agregaerp.com.br>' });
const dados = {
  empresa: 'Construtora Mendes', obra: 'Residencial Aurora', visitaNumero: 7, data: '2026-12-14', responsavel: 'Eng. Carla',
  assinaturas: 'Responsável e dono da obra', resumo: 'Concretagem acompanhada.\nCorrigir cobrimento.', mensagem: 'Olá, Marcos.', url: 'https://app.agregaerp.com.br/relatorio/TOKEN', validadeDias: 90, responderPara: 'carla@construtora.com.br',
};

test('e-mail do relatório: remetente, responder para, link e conteúdo escapado', () => {
  const e = emailRelatorioVisita({ ...dados, obra: 'Aurora <script>' }, ['marcos@cliente.com.br'], assuntoPadrao('Aurora', 7, '2026-12-14'), cfg);
  assert.equal(e.assunto, 'Relatório de visita nº 7 · Aurora · 14/12/2026');
  assert.equal(e.nomeRemetente, 'Construtora Mendes');
  assert.equal(e.responderPara, 'carla@construtora.com.br');
  assert.ok(e.html!.includes('https://app.agregaerp.com.br/relatorio/TOKEN'));
  assert.ok(!e.html!.includes('<script>'));
  assert.ok(e.texto.includes('Olá, Marcos.'));
  assert.ok(e.texto.includes('14/12/2026'));
});

test('sem mensagem, usa um texto padrão; resumo longo é cortado', () => {
  const e = emailRelatorioVisita({ ...dados, mensagem: null, resumo: 'palavra '.repeat(200) }, ['a@b.com'], 'x'.repeat(5), cfg);
  assert.ok(e.texto.includes('Segue o relatório da visita nº 7'));
  assert.ok(e.texto.includes('…'));
});

test('o token do link público não aparece inteiro no log', () => {
  assert.equal(urlParaLog('/api/relatorio-visita/TOKENSECRETO123/fotos/1'), '/api/relatorio-visita/TOKE…/fotos/1');
});
