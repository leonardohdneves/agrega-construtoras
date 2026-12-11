// Biometria do aparelho (passkey): entrar e cadastrar com a digital ou o rosto.
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { api } from '../api';

export const chaveDeAcessoDisponivel = () => typeof window !== 'undefined' && browserSupportsWebAuthn();

/** Troca o erro técnico do navegador por uma frase que a pessoa entende. */
function mensagem(e: unknown): Error {
  const nome = (e as { name?: string })?.name;
  if (nome === 'NotAllowedError' || nome === 'AbortError') return new Error('A confirmação foi cancelada ou demorou demais. Tente de novo.');
  if (nome === 'InvalidStateError') return new Error('Este aparelho já tem a biometria cadastrada para você.');
  if (nome === 'NotSupportedError' || nome === 'SecurityError') return new Error('Este aparelho ou navegador não aceita biometria aqui. Use e-mail e senha.');
  return e instanceof Error ? e : new Error('Não foi possível usar a biometria.');
}

/** Pede a biometria e entra; o servidor grava a sessão no cookie. */
export async function entrarComChaveDeAcesso(): Promise<void> {
  const { opcoes, desafioId } = await api<{ opcoes: Parameters<typeof startAuthentication>[0]['optionsJSON']; desafioId: string }>('/auth/passkey/entrar/opcoes', { metodo: 'POST' });
  let resposta;
  try {
    resposta = await startAuthentication({ optionsJSON: opcoes });
  } catch (e) {
    throw mensagem(e);
  }
  await api('/auth/passkey/entrar', { corpo: { desafioId, resposta } });
}

/** Cadastra a chave deste aparelho na conta de quem está logado. */
export async function cadastrarChaveDeAcesso(nome: string): Promise<void> {
  const { opcoes, desafioId } = await api<{ opcoes: Parameters<typeof startRegistration>[0]['optionsJSON']; desafioId: string }>('/auth/passkey/registro/opcoes', { metodo: 'POST' });
  let resposta;
  try {
    resposta = await startRegistration({ optionsJSON: opcoes });
  } catch (e) {
    throw mensagem(e);
  }
  await api('/auth/passkey/registro', { corpo: { desafioId, nome: nome || undefined, resposta } });
}

/** Desbloqueia o aparelho com a biometria dele, sem sair da conta. */
export async function desbloquearComChaveDeAcesso(): Promise<void> {
  const { opcoes, desafioId } = await api<{ opcoes: Parameters<typeof startAuthentication>[0]['optionsJSON']; desafioId: string }>('/auth/passkey/desbloqueio/opcoes', { metodo: 'POST' });
  let resposta;
  try {
    resposta = await startAuthentication({ optionsJSON: opcoes });
  } catch (e) {
    throw mensagem(e);
  }
  await api('/auth/passkey/desbloqueio', { corpo: { desafioId, resposta } });
}
