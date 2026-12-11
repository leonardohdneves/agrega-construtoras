// Cliente de WebAuthn (sem biblioteca): converte as opções do servidor e as respostas do aparelho.

export function suportado(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && 'PublicKeyCredential' in window && 'credentials' in navigator;
}

export async function biometriaDisponivel(): Promise<boolean> {
  if (!suportado()) return false;
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

function deB64u(s: string): ArrayBuffer {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function paraB64u(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

type OpcoesCadastro = {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: 'public-key'; alg: number }[];
  authenticatorSelection: { authenticatorAttachment: 'platform'; userVerification: 'required'; residentKey: 'discouraged' };
  attestation: 'none';
  timeout: number;
  excludeCredentials: { type: 'public-key'; id: string }[];
};

type OpcoesDesbloqueio = {
  challenge: string;
  rpId: string;
  allowCredentials: { type: 'public-key'; id: string }[];
  userVerification: 'required';
  timeout: number;
};

/** Cria a chave deste aparelho. Lança erro se o usuário cancelar ou o aparelho recusar. */
export async function criarCredencial(o: OpcoesCadastro): Promise<{ id: string; resposta: { attestationObject: string; clientDataJSON: string } }> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: deB64u(o.challenge),
      rp: o.rp,
      user: { id: deB64u(o.user.id), name: o.user.name, displayName: o.user.displayName },
      pubKeyCredParams: o.pubKeyCredParams,
      authenticatorSelection: o.authenticatorSelection,
      attestation: o.attestation,
      timeout: o.timeout,
      excludeCredentials: o.excludeCredentials.map((c) => ({ type: c.type, id: deB64u(c.id) })),
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('O aparelho não devolveu a chave.');
  const r = cred.response as AuthenticatorAttestationResponse;
  return {
    id: paraB64u(cred.rawId),
    resposta: { attestationObject: paraB64u(r.attestationObject), clientDataJSON: paraB64u(r.clientDataJSON) },
  };
}

/** Pede a biometria (ou o PIN do aparelho) para provar que é este aparelho. */
export async function obterAssercao(o: OpcoesDesbloqueio): Promise<{ id: string; resposta: { authenticatorData: string; clientDataJSON: string; signature: string } }> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: deB64u(o.challenge),
      rpId: o.rpId,
      allowCredentials: o.allowCredentials.map((c) => ({ type: c.type, id: deB64u(c.id) })),
      userVerification: o.userVerification,
      timeout: o.timeout,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('O aparelho não confirmou.');
  const r = cred.response as AuthenticatorAssertionResponse;
  return {
    id: paraB64u(cred.rawId),
    resposta: {
      authenticatorData: paraB64u(r.authenticatorData),
      clientDataJSON: paraB64u(r.clientDataJSON),
      signature: paraB64u(r.signature),
    },
  };
}
