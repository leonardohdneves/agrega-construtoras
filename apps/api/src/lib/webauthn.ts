// Desbloqueio pelo aparelho (WebAuthn, autenticador da plataforma: Face ID, Touch ID ou PIN do aparelho).
// Sem biblioteca externa: só node:crypto. O servidor só guarda a chave pública do aparelho; a biometria nunca sai dele.
import { createHash, createHmac, createPublicKey, timingSafeEqual, verify as verificarAssinatura, type JsonWebKey } from 'node:crypto';

const FLAG_UP = 0x01; // usuário presente
const FLAG_UV = 0x04; // usuário verificado (biometria ou PIN)
const FLAG_AT = 0x40; // dados da credencial anexados (só no registro)

export type ChaveJwk = { kty: 'EC'; crv: 'P-256'; x: string; y: string };

// ---------- base64url ----------

export function paraB64u(b: Buffer | Uint8Array): string {
  return Buffer.from(b).toString('base64url');
}

export function deB64u(texto: string): Buffer {
  if (typeof texto !== 'string' || !/^[A-Za-z0-9_-]*$/.test(texto)) throw new Error('base64url inválido');
  return Buffer.from(texto, 'base64url');
}

// ---------- CBOR (somente o necessário para o attestationObject e a chave COSE) ----------

type Cbor = number | bigint | string | Buffer | boolean | null | Cbor[] | Map<Cbor, Cbor>;

function lerCabecalho(buf: Buffer, pos: number): { maior: number; valor: number; prox: number } {
  if (pos >= buf.length) throw new Error('CBOR truncado');
  const inicial = buf[pos];
  const maior = inicial >> 5;
  const info = inicial & 0x1f;
  if (info < 24) return { maior, valor: info, prox: pos + 1 };
  if (info === 24) return { maior, valor: buf[pos + 1], prox: pos + 2 };
  if (info === 25) return { maior, valor: buf.readUInt16BE(pos + 1), prox: pos + 3 };
  if (info === 26) return { maior, valor: buf.readUInt32BE(pos + 1), prox: pos + 5 };
  // Comprimentos de 64 bits e "indefinido" não aparecem em attestationObject de autenticadores reais.
  throw new Error('CBOR não suportado');
}

function decodificar(buf: Buffer, pos: number): { valor: Cbor; prox: number } {
  const { maior, valor, prox } = lerCabecalho(buf, pos);
  switch (maior) {
    case 0:
      return { valor, prox };
    case 1:
      return { valor: -1 - valor, prox };
    case 2:
      if (prox + valor > buf.length) throw new Error('CBOR truncado');
      return { valor: Buffer.from(buf.subarray(prox, prox + valor)), prox: prox + valor };
    case 3:
      if (prox + valor > buf.length) throw new Error('CBOR truncado');
      return { valor: buf.subarray(prox, prox + valor).toString('utf8'), prox: prox + valor };
    case 4: {
      const itens: Cbor[] = [];
      let p = prox;
      for (let i = 0; i < valor; i++) {
        const r = decodificar(buf, p);
        itens.push(r.valor);
        p = r.prox;
      }
      return { valor: itens, prox: p };
    }
    case 5: {
      const mapa = new Map<Cbor, Cbor>();
      let p = prox;
      for (let i = 0; i < valor; i++) {
        const k = decodificar(buf, p);
        const v = decodificar(buf, k.prox);
        mapa.set(k.valor, v.valor);
        p = v.prox;
      }
      return { valor: mapa, prox: p };
    }
    case 7:
      if (valor === 20) return { valor: false, prox };
      if (valor === 21) return { valor: true, prox };
      if (valor === 22) return { valor: null, prox };
      throw new Error('CBOR não suportado');
    default:
      throw new Error('CBOR não suportado');
  }
}

export function decodificarCbor(buf: Buffer): Cbor {
  const r = decodificar(buf, 0);
  return r.valor;
}

// ---------- dados do autenticador ----------

export type DadosAutenticador = {
  rpIdHash: Buffer;
  flags: number;
  contador: number;
  credencialId?: Buffer;
  chave?: ChaveJwk;
};

/** Lê authenticatorData. Quando há credencial anexada (registro), devolve id e chave pública em JWK. */
export function lerAuthData(authData: Buffer): DadosAutenticador {
  if (authData.length < 37) throw new Error('authenticatorData curto');
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32];
  const contador = authData.readUInt32BE(33);
  const dados: DadosAutenticador = { rpIdHash, flags, contador };
  if (flags & FLAG_AT) {
    let p = 37 + 16; // AAGUID
    const tamanho = authData.readUInt16BE(p);
    p += 2;
    dados.credencialId = authData.subarray(p, p + tamanho);
    p += tamanho;
    const cose = decodificar(authData, p).valor;
    dados.chave = coseParaJwk(cose);
  }
  return dados;
}

/** Converte a chave COSE (EC2, P-256, ES256) para JWK. Outras chaves são recusadas. */
export function coseParaJwk(cose: Cbor): ChaveJwk {
  if (!(cose instanceof Map)) throw new Error('chave COSE inválida');
  const kty = cose.get(1);
  const alg = cose.get(3);
  const crv = cose.get(-1);
  const x = cose.get(-2);
  const y = cose.get(-3);
  if (kty !== 2 || alg !== -7 || crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) {
    throw new Error('chave não suportada (é preciso ES256 com P-256)');
  }
  return { kty: 'EC', crv: 'P-256', x: paraB64u(x), y: paraB64u(y) };
}

// ---------- verificação ----------

export type ContextoVerificacao = { desafio: string; origem: string; rpId: string };

function clientData(texto: Buffer, tipoEsperado: 'webauthn.create' | 'webauthn.get'): { challenge: string; origin: string } {
  let obj: { type?: unknown; challenge?: unknown; origin?: unknown };
  try {
    obj = JSON.parse(texto.toString('utf8'));
  } catch {
    throw new Error('clientDataJSON inválido');
  }
  if (obj.type !== tipoEsperado) throw new Error('tipo de cerimônia inesperado');
  if (typeof obj.challenge !== 'string' || typeof obj.origin !== 'string') throw new Error('clientDataJSON incompleto');
  return { challenge: obj.challenge, origin: obj.origin };
}

function conferirContexto(cd: { challenge: string; origin: string }, ctx: ContextoVerificacao, rpIdHash: Buffer): void {
  if (cd.challenge !== ctx.desafio) throw new Error('desafio não confere');
  if (cd.origin !== ctx.origem) throw new Error('origem não confere');
  const esperado = createHash('sha256').update(ctx.rpId).digest();
  if (rpIdHash.length !== 32 || !timingSafeEqual(rpIdHash, esperado)) throw new Error('domínio não confere');
}

export type RegistroVerificado = { credencialId: string; chave: ChaveJwk; contador: number };

/** Confere a resposta de registro (navigator.credentials.create) e devolve a credencial a guardar. */
export function verificarRegistro(
  resposta: { attestationObject: string; clientDataJSON: string },
  ctx: ContextoVerificacao,
): RegistroVerificado {
  const cdBruto = deB64u(resposta.clientDataJSON);
  const cd = clientData(cdBruto, 'webauthn.create');
  const att = decodificarCbor(deB64u(resposta.attestationObject));
  if (!(att instanceof Map)) throw new Error('attestationObject inválido');
  const authData = att.get('authData');
  if (!Buffer.isBuffer(authData)) throw new Error('authData ausente');
  const dados = lerAuthData(authData);
  conferirContexto(cd, ctx, dados.rpIdHash);
  if (!(dados.flags & FLAG_UP) || !(dados.flags & FLAG_UV)) throw new Error('é preciso confirmar com o aparelho');
  if (!dados.credencialId || !dados.chave) throw new Error('credencial ausente');
  return { credencialId: paraB64u(dados.credencialId), chave: dados.chave, contador: dados.contador };
}

export type AssercaoVerificada = { contador: number };

/** Confere a resposta de desbloqueio (navigator.credentials.get) contra a chave guardada. */
export function verificarAssercao(
  resposta: { authenticatorData: string; clientDataJSON: string; signature: string },
  chave: ChaveJwk,
  contadorAnterior: number,
  ctx: ContextoVerificacao,
): AssercaoVerificada {
  const authData = deB64u(resposta.authenticatorData);
  const cdBruto = deB64u(resposta.clientDataJSON);
  const cd = clientData(cdBruto, 'webauthn.get');
  const dados = lerAuthData(authData);
  conferirContexto(cd, ctx, dados.rpIdHash);
  if (!(dados.flags & FLAG_UP) || !(dados.flags & FLAG_UV)) throw new Error('é preciso confirmar com o aparelho');
  // Contador: quando o autenticador o mantém (diferente de zero), ele precisa crescer. Evita reuso de resposta antiga.
  if ((dados.contador !== 0 || contadorAnterior !== 0) && dados.contador <= contadorAnterior) throw new Error('contador do aparelho não avançou');
  const chavePub = createPublicKey({ key: chave as JsonWebKey, format: 'jwk' });
  const assinado = Buffer.concat([authData, createHash('sha256').update(cdBruto).digest()]);
  const ok = verificarAssinatura('sha256', assinado, { key: chavePub, dsaEncoding: 'der' }, deB64u(resposta.signature));
  if (!ok) throw new Error('assinatura inválida');
  return { contador: dados.contador };
}

// ---------- desafio guardado em cookie assinado (sem tabela extra) ----------

export type DesafioGuardado = { d: string; p: 'cadastro' | 'desbloqueio'; u: string; exp: number };

export function assinarDesafio(dados: DesafioGuardado, segredo: string): string {
  const corpo = Buffer.from(JSON.stringify(dados)).toString('base64url');
  const assinatura = createHmac('sha256', segredo).update(corpo).digest('base64url');
  return `${corpo}.${assinatura}`;
}

export function lerDesafio(token: string | undefined, segredo: string, agora: number): DesafioGuardado | null {
  if (!token) return null;
  const partes = token.split('.');
  if (partes.length !== 2) return null;
  const esperada = Buffer.from(createHmac('sha256', segredo).update(partes[0]).digest('base64url'));
  const recebida = Buffer.from(partes[1]);
  if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) return null;
  try {
    const dados = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8')) as DesafioGuardado;
    if (typeof dados.exp !== 'number' || dados.exp <= agora) return null;
    return dados;
  } catch {
    return null;
  }
}
