// Pacotes vendidos do Agrega ERP. Cada contrato guarda os módulos liberados e os limites da empresa;
// o administrador do sistema pode ajustar qualquer um deles depois da venda.
import type { Modulo } from './modulos.ts';

// Desde 17/12/2026 (oferta aprovada pelo Leo): Essencial e Completo, mais o Personalizado montado no Agrega Conta.
// Os pacotes antigos (Obra e Obra + Gestão) foram convertidos pela migração 0132, sem tirar módulo de ninguém.
export const PACOTES_CONTRATO = ['essencial', 'completo', 'personalizado'] as const;
export type PacoteContrato = (typeof PACOTES_CONTRATO)[number];

export const NOMES_PACOTE: Record<PacoteContrato, string> = {
  essencial: 'Essencial',
  completo: 'Completo',
  personalizado: 'Personalizado',
};

/** Nomes dos pacotes que não são mais vendidos, para o histórico de contratos antigos. */
export const NOMES_PACOTE_ANTIGO: Record<string, string> = { obra: 'Obra', obra_gestao: 'Obra + Gestão' };

type Predefinido = { modulos: Modulo[]; limiteObras: number | null; limiteUsuarios: number | null };

/**
 * Módulos e limites de cada pacote. Personalizado não tem predefinição: os módulos vêm do Conta ou do administrador.
 * O preço é por usuário (mínimo de 3), sem limite de obras; o limite de usuários real vem do Agrega Conta.
 * Laudos fica fora dos pacotes: só entra no Personalizado.
 */
export const PACOTES: Record<Exclude<PacoteContrato, 'personalizado'>, Predefinido> = {
  essencial: { modulos: ['engenharia', 'financeiro', 'suprimentos'], limiteObras: null, limiteUsuarios: 3 },
  completo: {
    modulos: ['engenharia', 'financeiro', 'suprimentos', 'gerencial', 'administrativo', 'comercial'],
    limiteObras: null,
    limiteUsuarios: 3,
  },
};

/** Módulos que o contrato sempre inclui, mesmo fora do pacote. */
export const MODULOS_SEMPRE_INCLUIDOS: Modulo[] = ['configuracoes'];
