import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as assinar, randomBytes } from 'node:crypto';
import { assinarDesafio, lerDesafio, paraB64u, verificarAssercao, verificarRegistro, type ChaveJwk } from '../src/lib/webauthn.ts';

// Codificador CBOR mínimo, só para montar respostas de teste.
function cabecalho(maior: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(maior << 5) | n]);
  if (n < 256) return Buffer.from([(maior << 5) | 24, n]);
  const b = Buffer.alloc(3);
  b[0] = (maior << 5) | 25;
  b.writeUInt16BE(n, 1);
  return b;
}
function cbor(v: unknown): Buffer {
  if (Buffer.isBuffer(v)) return Buffer.concat([cabecalho(2, v.length), v]);
  if (typeof v === 'string') {
    const b = Buffer.from(v, 'utf8');
    return Buffer.concat([cabecalho(3, b.length), b]);
  }
  if (typeof v === 'number') return v >= 0 ? cabecalho(0, v) : cabecalho(1, -1 - v);
  if (Array.isArray(v)) return Buffer.concat([cabecalho(4, v.length), ...v.map(cbor)]);
  if (v instanceof Map) {
    const partes: Buffer[] = [cabecalho(5, v.size)];
    for (const [k, val] of v) partes.push(cbor(k), cbor(val));
    return Buffer.concat(partes);
  }
  if (v === null) return Buffer.from([0xf6]);
  if (v === true) return Buffer.from([0xf5]);
  if (v === false) return Buffer.from([0xf4]);
  throw new Error('tipo não suportado no teste');
}

const ORIGEM = 'https://app.exemplo.com.br';
const RP = 'app.exemplo.com.br';
const rpIdHash = createHash('sha256').update(RP).digest();
const ctx = (desafio: string) => ({ desafio, origem: ORIGEM, rpId: RP });

function novaChave() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return { privateKey, x: Buffer.from(jwk.x, 'base64url'), y: Buffer.from(jwk.y, 'base64url') };
}

function registroDeTeste(desafio: string, flags = 0x45, origem = ORIGEM) {
  const k = novaChave();
  const credId = randomBytes(32);
  const cose = new Map<unknown, unknown>([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, k.x],
    [-3, k.y],
  ]);
  const authData = Buffer.concat([
    rpIdHash,
    Buffer.from([flags]),
    Buffer.from([0, 0, 0, 0]),
    Buffer.alloc(16),
    Buffer.from([0, credId.length]),
    credId,
    cbor(cose),
  ]);
  const attestationObject = cbor(new Map<unknown, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: desafio, origin: origem, crossOrigin: false }));
  return {
    resposta: { attestationObject: paraB64u(attestationObject), clientDataJSON: paraB64u(clientDataJSON) },
    credId: paraB64u(credId),
    chave: { kty: 'EC', crv: 'P-256', x: paraB64u(k.x), y: paraB64u(k.y) } as ChaveJwk,
    privateKey: k.privateKey,
  };
}

function assercaoDeTeste(desafio: string, privateKey: ReturnType<typeof novaChave>['privateKey'], contador: number, flags = 0x05, origem = ORIGEM) {
  const authData = Buffer.concat([rpIdHash, Buffer.from([flags]), Buffer.from([0, 0, 0, contador])]);
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: desafio, origin: origem, crossOrigin: false }));
  const assinatura = assinar('sha256', Buffer.concat([authData, createHash('sha256').update(clientDataJSON).digest()]), { key: privateKey, dsaEncoding: 'der' });
  return { authenticatorData: paraB64u(authData), clientDataJSON: paraB64u(clientDataJSON), signature: paraB64u(assinatura) };
}

test('registro válido devolve id e chave pública da credencial', () => {
  const desafio = paraB64u(randomBytes(32));
  const r = registroDeTeste(desafio);
  const ok = verificarRegistro(r.resposta, ctx(desafio));
  assert.equal(ok.credencialId, r.credId);
  assert.deepEqual(ok.chave, r.chave);
  assert.equal(ok.contador, 0);
});

test('registro recusa desafio diferente, origem diferente e falta de verificação do usuário', () => {
  const desafio = paraB64u(randomBytes(32));
  const r = registroDeTeste(desafio);
  assert.throws(() => verificarRegistro(r.resposta, ctx('outro-desafio')), /desafio/);
  assert.throws(() => verificarRegistro(r.resposta, { ...ctx(desafio), origem: 'https://phishing.exemplo.com' }), /origem/);
  const semUv = registroDeTeste(desafio, 0x41);
  assert.throws(() => verificarRegistro(semUv.resposta, ctx(desafio)), /confirmar/);
});

test('registro recusa domínio (rpId) diferente', () => {
  const desafio = paraB64u(randomBytes(32));
  const r = registroDeTeste(desafio);
  assert.throws(() => verificarRegistro(r.resposta, { ...ctx(desafio), rpId: 'outro.com' }), /domínio/);
});

test('assercão válida com contador avançando é aceita', () => {
  const desafio = paraB64u(randomBytes(32));
  const r = registroDeTeste(desafio);
  const a = assercaoDeTeste(desafio, r.privateKey, 5);
  assert.deepEqual(verificarAssercao(a, r.chave, 4, ctx(desafio)), { contador: 5 });
});

test('assercão recusa contador que não avança (resposta reaproveitada)', () => {
  const desafio = paraB64u(randomBytes(32));
  const r = registroDeTeste(desafio);
  const a = assercaoDeTeste(desafio, r.privateKey, 5);
  assert.throws(() => verificarAssercao(a, r.chave, 5, ctx(desafio)), /contador/);
});

test('assercão recusa assinatura de outra chave', () => {
  const desafio = paraB64u(randomBytes(32));
  const r = registroDeTeste(desafio);
  const intrusa = novaChave();
  const a = assercaoDeTeste(desafio, intrusa.privateKey, 7);
  assert.throws(() => verificarAssercao(a, r.chave, 6, ctx(desafio)), /assinatura/);
});

test('assercão recusa resposta sem verificação do usuário', () => {
  const desafio = paraB64u(randomBytes(32));
  const r = registroDeTeste(desafio);
  const a = assercaoDeTeste(desafio, r.privateKey, 3, 0x01);
  assert.throws(() => verificarAssercao(a, r.chave, 2, ctx(desafio)), /confirmar/);
});

test('desafio assinado vale até expirar e não aceita adulteração', () => {
  const segredo = 'segredo-de-teste';
  const agora = 1_000_000;
  const token = assinarDesafio({ d: 'abc', p: 'desbloqueio', u: 'usr-1', exp: agora + 300 }, segredo);
  assert.equal(lerDesafio(token, segredo, agora)?.d, 'abc');
  assert.equal(lerDesafio(token, segredo, agora + 301), null);
  assert.equal(lerDesafio(token, 'outro-segredo', agora), null);
  const [corpo, assinatura] = token.split('.');
  const trocado = Buffer.from(JSON.stringify({ d: 'xyz', p: 'desbloqueio', u: 'usr-1', exp: agora + 300 })).toString('base64url');
  assert.equal(lerDesafio(`${trocado}.${assinatura}`, segredo, agora), null);
  assert.ok(corpo.length > 0);
});
