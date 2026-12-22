// Regras da biometria (passkey) sem navegador, para poder testar fora do celular.

/** O servidor guarda o desafio por 5 minutos; as opções guardadas valem 4, com folga. */
export const PRAZO_OPCOES_MS = 4 * 60_000;
/** Depois de "Agora não", a oferta de ativar volta a aparecer depois deste prazo. */
export const PAUSA_OFERTA_MS = 30 * 24 * 3600_000;

/** Marcas guardadas no aparelho (valem só para este endereço do Agrega). */
export const MARCA_CADASTRADA = 'agrega-erp.biometria.cadastrada';
export const MARCA_DISPENSADA = 'agrega-erp.biometria.dispensada-em';
export const MARCA_ENTROU_COM_SENHA = 'agrega-erp.biometria.entrou-com-senha';

export type OpcoesGuardadas<T> = { opcoes: T; desafioId: string; obtidasEm: number };

/** Opções pedidas há pouco ainda servem: assim o celular abre o rosto ou a digital direto no toque. */
export function opcoesValidas<T>(g: OpcoesGuardadas<T> | null, agora: number): g is OpcoesGuardadas<T> {
  return !!g && agora - g.obtidasEm >= 0 && agora - g.obtidasEm < PRAZO_OPCOES_MS;
}

/** Oferecer "Ativar biometria" logo depois de entrar com a senha? */
export function deveOferecerAtivar(p: { plataforma: boolean; cadastradaAqui: boolean; entrouComSenha: boolean; dispensadaEm: number | null; agora: number }): boolean {
  if (!p.plataforma || p.cadastradaAqui || !p.entrouComSenha) return false;
  return p.dispensadaEm === null || p.agora - p.dispensadaEm >= PAUSA_OFERTA_MS;
}

/** Troca o erro técnico do navegador por uma frase que a pessoa entende. */
export function mensagemDoErro(nome: string | undefined, acao: 'entrar' | 'cadastrar', cadastradaAqui: boolean): string | null {
  if (nome === 'NotAllowedError' || nome === 'AbortError') {
    if (acao === 'entrar' && !cadastradaAqui)
      return 'A biometria ainda não foi ativada neste aparelho. Entre com e-mail e senha e toque em Ativar biometria.';
    return 'A confirmação foi cancelada ou demorou demais. Tente de novo.';
  }
  if (nome === 'InvalidStateError') return 'Este aparelho já tem a biometria cadastrada para você.';
  if (nome === 'NotSupportedError' || nome === 'SecurityError') return 'Este aparelho ou navegador não aceita biometria aqui. Use e-mail e senha.';
  return null;
}

/** O que o botão "Entrar com biometria" faz: sem biometria ativada aqui, explica os passos em vez de abrir a janela do aparelho. */
export function acaoDoBotaoBiometria(p: { cadastradaAqui: boolean }): 'entrar' | 'explicar' {
  return p.cadastradaAqui ? 'entrar' : 'explicar';
}

/** Passos mostrados no quadro "Ative a biometria neste aparelho". */
export const PASSOS_ATIVAR = [
  'Entre com e-mail e senha.',
  'Na pergunta "Entrar com o rosto ou a digital?", toque em Ativar biometria.',
  'Se a pergunta não aparecer, abra Minha conta e, em Entrar com biometria, toque em Cadastrar este aparelho.',
] as const;
