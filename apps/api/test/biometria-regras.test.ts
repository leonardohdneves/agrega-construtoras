// Biometria no celular: oferta de ativar depois da senha, validade das opções guardadas e mensagens de erro.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const regras = await import(new URL('../../web/src/componentes/biometriaRegras.ts', import.meta.url).href);
const { deveOferecerAtivar, mensagemDoErro, opcoesValidas, PRAZO_OPCOES_MS, PAUSA_OFERTA_MS } = regras;

const base = { plataforma: true, cadastradaAqui: false, entrouComSenha: true, dispensadaEm: null, agora: 1_000_000_000 };

test('oferece ativar logo depois de entrar com a senha num celular sem biometria cadastrada', () => {
  assert.equal(deveOferecerAtivar(base), true);
});

test('não oferece sem rosto ou digital, com biometria já cadastrada ou sem ter entrado com a senha', () => {
  assert.equal(deveOferecerAtivar({ ...base, plataforma: false }), false);
  assert.equal(deveOferecerAtivar({ ...base, cadastradaAqui: true }), false);
  assert.equal(deveOferecerAtivar({ ...base, entrouComSenha: false }), false);
});

test('"Agora não" pausa a oferta por 30 dias', () => {
  assert.equal(deveOferecerAtivar({ ...base, dispensadaEm: base.agora - 1000 }), false);
  assert.equal(deveOferecerAtivar({ ...base, dispensadaEm: base.agora - PAUSA_OFERTA_MS }), true);
});

test('opções guardadas valem menos que os 5 minutos do desafio no servidor', () => {
  const g = { opcoes: {}, desafioId: 'd', obtidasEm: 0 };
  assert.ok(PRAZO_OPCOES_MS < 5 * 60_000);
  assert.equal(opcoesValidas(null, 0), false);
  assert.equal(opcoesValidas(g, PRAZO_OPCOES_MS - 1), true);
  assert.equal(opcoesValidas(g, PRAZO_OPCOES_MS), false);
  assert.equal(opcoesValidas(g, -1), false);
});

test('cancelar a entrada num aparelho sem biometria explica como ativar', () => {
  assert.match(mensagemDoErro('NotAllowedError', 'entrar', false), /Ativar biometria/);
  assert.match(mensagemDoErro('NotAllowedError', 'entrar', true), /cancelada/);
  assert.match(mensagemDoErro('NotAllowedError', 'cadastrar', false), /cancelada/);
  assert.match(mensagemDoErro('InvalidStateError', 'cadastrar', false), /já tem a biometria/);
  assert.equal(mensagemDoErro('OutroErro', 'entrar', false), null);
});

test('sem biometria ativada neste aparelho, o botão explica os passos em vez de abrir a janela do aparelho', () => {
  assert.equal(regras.acaoDoBotaoBiometria({ cadastradaAqui: false }), 'explicar');
  assert.equal(regras.acaoDoBotaoBiometria({ cadastradaAqui: true }), 'entrar');
  assert.equal(regras.PASSOS_ATIVAR.length, 3);
  assert.match(regras.PASSOS_ATIVAR[1], /Ativar biometria/);
  assert.match(regras.PASSOS_ATIVAR[2], /Cadastrar este aparelho/);
});
