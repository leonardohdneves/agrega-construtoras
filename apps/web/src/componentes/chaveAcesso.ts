// Biometria do aparelho (passkey): entrar e cadastrar com a digital ou o rosto.
import { startAuthentication, startRegistration, browserSupportsWebAuthn, platformAuthenticatorIsAvailable } from '@simplewebauthn/browser';
import { api } from '../api';
import {
  MARCA_CADASTRADA,
  MARCA_DISPENSADA,
  MARCA_ENTROU_COM_SENHA,
  deveOferecerAtivar,
  mensagemDoErro,
  opcoesValidas,
  type OpcoesGuardadas,
} from './biometriaRegras';

type OpcoesEntrada = Parameters<typeof startAuthentication>[0]['optionsJSON'];
type OpcoesCadastro = Parameters<typeof startRegistration>[0]['optionsJSON'];

export const chaveDeAcessoDisponivel = () => typeof window !== 'undefined' && browserSupportsWebAuthn();

function ler(chave: string, onde: Storage | undefined = globalThis.localStorage): string | null {
  try {
    return onde?.getItem(chave) ?? null;
  } catch {
    return null;
  }
}
function gravar(chave: string, valor: string | null, onde: Storage | undefined = globalThis.localStorage) {
  try {
    if (valor === null) onde?.removeItem(chave);
    else onde?.setItem(chave, valor);
  } catch {
    /* modo privado: segue sem a marca */
  }
}

/** Este aparelho já cadastrou a biometria neste endereço do Agrega? */
export const biometriaCadastradaAqui = () => ler(MARCA_CADASTRADA) === '1';
export const marcarBiometriaCadastrada = (sim: boolean) => gravar(MARCA_CADASTRADA, sim ? '1' : null);
export const marcarEntrouComSenha = () => gravar(MARCA_ENTROU_COM_SENHA, '1', globalThis.sessionStorage);

function erroAmigavel(e: unknown, acao: 'entrar' | 'cadastrar'): Error {
  const frase = mensagemDoErro((e as { name?: string })?.name, acao, biometriaCadastradaAqui());
  if (frase) return new Error(frase);
  return e instanceof Error ? e : new Error('Não foi possível usar a biometria.');
}

// O iPhone só abre o rosto ou a digital se o pedido sair direto do toque. Por isso as opções
// são buscadas antes (quando a tela abre) e o toque chama a biometria sem esperar a rede.
let entrada: OpcoesGuardadas<OpcoesEntrada> | null = null;
let cadastro: OpcoesGuardadas<OpcoesCadastro> | null = null;

export async function prepararEntrada(): Promise<void> {
  if (opcoesValidas(entrada, Date.now())) return;
  const r = await api<{ opcoes: OpcoesEntrada; desafioId: string }>('/auth/passkey/entrar/opcoes', { metodo: 'POST' });
  entrada = { ...r, obtidasEm: Date.now() };
}

export async function prepararCadastro(): Promise<void> {
  if (opcoesValidas(cadastro, Date.now())) return;
  const r = await api<{ opcoes: OpcoesCadastro; desafioId: string }>('/auth/passkey/registro/opcoes', { metodo: 'POST' });
  cadastro = { ...r, obtidasEm: Date.now() };
}

/** Pede a biometria e entra; o servidor grava a sessão no cookie. `derrubar` encerra o acesso aberto em outro aparelho. */
export async function entrarComChaveDeAcesso(derrubar = false): Promise<void> {
  if (!opcoesValidas(entrada, Date.now())) await prepararEntrada();
  const { opcoes, desafioId } = entrada!;
  entrada = null; // o desafio vale uma vez só
  let resposta;
  try {
    resposta = await startAuthentication({ optionsJSON: opcoes });
  } catch (e) {
    void prepararEntrada().catch(() => {});
    throw erroAmigavel(e, 'entrar');
  }
  try {
    await api('/auth/passkey/entrar', { corpo: { desafioId, resposta, derrubar: derrubar || undefined } });
  } catch (e) {
    // Barrada (login em uso, por exemplo): deixa outro desafio pronto, para o próximo toque abrir a biometria na hora.
    void prepararEntrada().catch(() => {});
    throw e;
  }
  marcarBiometriaCadastrada(true);
}

/** Cadastra a chave deste aparelho na conta de quem está logado. */
export async function cadastrarChaveDeAcesso(nome: string): Promise<void> {
  if (!opcoesValidas(cadastro, Date.now())) await prepararCadastro();
  const { opcoes, desafioId } = cadastro!;
  cadastro = null;
  let resposta;
  try {
    resposta = await startRegistration({ optionsJSON: opcoes });
  } catch (e) {
    void prepararCadastro().catch(() => {});
    throw erroAmigavel(e, 'cadastrar');
  }
  await api('/auth/passkey/registro', { corpo: { desafioId, nome: nome || undefined, resposta } });
  marcarBiometriaCadastrada(true);
}

/** Logo depois de entrar com a senha, num celular com rosto ou digital e sem biometria cadastrada aqui. */
export async function oferecerAtivarAgora(): Promise<boolean> {
  if (!chaveDeAcessoDisponivel()) return false;
  const plataforma = await platformAuthenticatorIsAvailable().catch(() => false);
  const dispensada = Number(ler(MARCA_DISPENSADA));
  return deveOferecerAtivar({
    plataforma,
    cadastradaAqui: biometriaCadastradaAqui(),
    entrouComSenha: ler(MARCA_ENTROU_COM_SENHA, globalThis.sessionStorage) === '1',
    dispensadaEm: Number.isFinite(dispensada) && dispensada > 0 ? dispensada : null,
    agora: Date.now(),
  });
}

/** A oferta já foi vista nesta entrada; "Agora não" também a pausa por um tempo. */
export function encerrarOferta(dispensou: boolean) {
  gravar(MARCA_ENTROU_COM_SENHA, null, globalThis.sessionStorage);
  if (dispensou) gravar(MARCA_DISPENSADA, String(Date.now()));
}
