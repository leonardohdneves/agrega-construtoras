// Chave de acesso (passkey): cadastro logado, entrada pública, desafio de uso único e remoção.
// Um "aparelho" simulado (chave ES256 em Node) cumpre o papel do celular.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { liberarLogin, prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_passkeys');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

// ---- CBOR mínimo, só o que o cadastro precisa
function cbor(v: unknown): Buffer {
  const cab = (maior: number, n: number) => {
    if (n < 24) return Buffer.from([(maior << 5) | n]);
    if (n < 256) return Buffer.from([(maior << 5) | 24, n]);
    return Buffer.from([(maior << 5) | 25, n >> 8, n & 255]);
  };
  if (typeof v === 'number') return v >= 0 ? cab(0, v) : cab(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([cab(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([cab(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([cab(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('tipo não suportado');
}

const hash = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest();
const b64u = (b: Buffer) => b.toString('base64url');
const RP_ID = 'localhost';
const ORIGEM = 'http://localhost';

/** Aparelho simulado: cria uma chave e assina como um autenticador com verificação de usuário (biometria). */
function aparelho() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const idCredencial = crypto.randomBytes(16);
  let contador = 0;
  const flags = 0x01 | 0x04; // presença e verificação do usuário
  const cabecalho = (extra = 0) => Buffer.concat([hash(RP_ID), Buffer.from([flags | extra]), Buffer.from([0, 0, 0, contador])]);
  return {
    id: b64u(idCredencial),
    registrar(desafio: string) {
      const cose = new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]]);
      const comprimento = Buffer.from([0, idCredencial.length]);
      const dados = Buffer.concat([cabecalho(0x40), Buffer.alloc(16), comprimento, idCredencial, cbor(cose)]);
      const objeto = cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', dados]]));
      const cliente = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: desafio, origin: ORIGEM, crossOrigin: false }));
      return { id: b64u(idCredencial), rawId: b64u(idCredencial), type: 'public-key', response: { clientDataJSON: b64u(cliente), attestationObject: b64u(objeto), transports: ['internal'] }, clientExtensionResults: {} };
    },
    entrar(desafio: string, origem = ORIGEM) {
      contador += 1;
      const dados = cabecalho();
      const cliente = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: desafio, origin: origem, crossOrigin: false }));
      const assinatura = crypto.sign('sha256', Buffer.concat([dados, hash(cliente)]), privateKey);
      return { id: b64u(idCredencial), rawId: b64u(idCredencial), type: 'public-key', response: { clientDataJSON: b64u(cliente), authenticatorData: b64u(dados), signature: b64u(assinatura) }, clientExtensionResults: {} };
    },
  };
}

test('cadastro e entrada pedem as rotas certas: cadastrar exige login, entrar é público', { skip: semBanco }, async () => {
  assert.equal((await ctx.pedir(null, 'POST', '/api/auth/passkey/registro/opcoes')).status, 401);
  assert.equal((await ctx.pedir(null, 'GET', '/api/auth/passkeys')).status, 401);
  const o = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar/opcoes');
  assert.equal(o.status, 200, JSON.stringify(o.corpo));
  assert.ok(o.corpo.opcoes.challenge && o.corpo.desafioId);
  assert.equal(o.corpo.opcoes.userVerification, 'required');
});

test('cadastra a chave, entra sem senha e o desafio vale uma vez só', { skip: semBanco }, async () => {
  const celular = aparelho();
  const op = await ctx.pedir('gestor', 'POST', '/api/auth/passkey/registro/opcoes');
  assert.equal(op.status, 200, JSON.stringify(op.corpo));
  const reg = await ctx.pedir('gestor', 'POST', '/api/auth/passkey/registro', { corpo: { desafioId: op.corpo.desafioId, nome: 'Celular do gestor', resposta: celular.registrar(op.corpo.opcoes.challenge) } });
  assert.equal(reg.status, 200, JSON.stringify(reg.corpo));
  const lista = (await ctx.pedir('gestor', 'GET', '/api/auth/passkeys')).corpo.chaves as { id: string; nome: string }[];
  assert.deepEqual(lista.map((c) => c.nome), ['Celular do gestor']);
  assert.equal(((await ctx.pedir('dono', 'GET', '/api/auth/passkeys')).corpo.chaves as unknown[]).length, 0, 'a chave é de quem cadastrou');

  // Com o login em uso em outro aparelho, a biometria também é barrada, e a tentativa fica registrada.
  const b = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar/opcoes');
  const barrada = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar', { corpo: { desafioId: b.corpo.desafioId, resposta: celular.entrar(b.corpo.opcoes.challenge) } });
  assert.deepEqual([barrada.status, barrada.corpo.codigo], [409, 'login_em_uso']);
  assert.equal((await ctx.banco.query(`SELECT como_entrou FROM acessos_barrados WHERE usuario_id = $1`, [ctx.usuarios.a.gestor.id])).rows[0].como_entrou, 'biometria');

  // Com derrubar, a biometria lida de novo (outro desafio) encerra o outro acesso e entra; com a leitura errada, nada cai.
  const comDerrubar = async (derrubar: unknown, origem?: string) => {
    const o = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar/opcoes');
    return ctx.pedir(null, 'POST', '/api/auth/passkey/entrar', { corpo: { desafioId: o.corpo.desafioId, resposta: celular.entrar(o.corpo.opcoes.challenge, origem), derrubar } });
  };
  assert.equal((await comDerrubar(true, 'https://site-falso.example')).status, 401);
  assert.equal((await comDerrubar('sim')).status, 409);
  assert.equal((await ctx.pedir('gestor', 'GET', '/api/auth/eu')).status, 200, 'quem estava dentro não cai');
  assert.equal((await comDerrubar(true)).status, 200);
  assert.equal((await ctx.pedir('gestor', 'GET', '/api/auth/eu')).corpo.motivo, 'derrubado');

  // Entrada sem sessão, só com o aparelho (o acesso aberto antes já saiu).
  await liberarLogin(ctx.banco, ctx.usuarios.a.gestor.id);
  const e = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar/opcoes');
  const ok = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar', { corpo: { desafioId: e.corpo.desafioId, resposta: celular.entrar(e.corpo.opcoes.challenge) } });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  assert.equal(ok.corpo.usuario.id, ctx.usuarios.a.gestor.id);
  assert.equal(ok.corpo.usuario.perfil, 'gestor');

  // O mesmo desafio não vale de novo.
  const repetida = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar', { corpo: { desafioId: e.corpo.desafioId, resposta: celular.entrar(e.corpo.opcoes.challenge) } });
  assert.equal(repetida.status, 400);
});

test('entrada recusa assinatura de outro aparelho, site diferente e usuário inativo', { skip: semBanco }, async () => {
  const celular = aparelho();
  const op = await ctx.pedir('financeiro', 'POST', '/api/auth/passkey/registro/opcoes');
  await ctx.pedir('financeiro', 'POST', '/api/auth/passkey/registro', { corpo: { desafioId: op.corpo.desafioId, resposta: celular.registrar(op.corpo.opcoes.challenge) } });
  const tentar = async (resposta: (desafio: string) => unknown) => {
    const e = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar/opcoes');
    return ctx.pedir(null, 'POST', '/api/auth/passkey/entrar', { corpo: { desafioId: e.corpo.desafioId, resposta: resposta(e.corpo.opcoes.challenge) } });
  };
  const impostor = aparelho();
  const falsa = (d: string) => ({ ...impostor.entrar(d), id: celular.id, rawId: celular.id });
  assert.equal((await tentar(falsa)).status, 401, 'assinatura de outra chave');
  assert.equal((await tentar((d) => celular.entrar(d, 'https://site-falso.example'))).status, 401, 'site diferente');
  await liberarLogin(ctx.banco, ctx.usuarios.a.financeiro.id);
  assert.equal((await tentar((d) => celular.entrar(d))).status, 200, 'o aparelho certo entra');
  await ctx.banco.query('UPDATE usuarios SET ativo = false WHERE id = $1', [ctx.usuarios.a.financeiro.id]);
  assert.equal((await tentar((d) => celular.entrar(d))).status, 401, 'usuário inativo não entra');
  await ctx.banco.query('UPDATE usuarios SET ativo = true WHERE id = $1', [ctx.usuarios.a.financeiro.id]);
});

test('remover a chave impede a entrada; ninguém remove a chave de outro', { skip: semBanco }, async () => {
  const celular = aparelho();
  const op = await ctx.pedir('comprador', 'POST', '/api/auth/passkey/registro/opcoes');
  await ctx.pedir('comprador', 'POST', '/api/auth/passkey/registro', { corpo: { desafioId: op.corpo.desafioId, resposta: celular.registrar(op.corpo.opcoes.challenge) } });
  const id = ((await ctx.pedir('comprador', 'GET', '/api/auth/passkeys')).corpo.chaves as { id: string }[])[0].id;
  assert.equal((await ctx.pedir('dono', 'DELETE', `/api/auth/passkeys/${id}`)).status, 404);
  assert.equal((await ctx.pedir('comprador', 'DELETE', `/api/auth/passkeys/${id}`)).status, 200);
  const e = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar/opcoes');
  const r = await ctx.pedir(null, 'POST', '/api/auth/passkey/entrar', { corpo: { desafioId: e.corpo.desafioId, resposta: celular.entrar(e.corpo.opcoes.challenge) } });
  assert.equal(r.status, 401);
});
