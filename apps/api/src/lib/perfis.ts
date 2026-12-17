// Regras de quem pode fazer o quê com os usuários da empresa.
import type { Perfil } from './token.ts';

/** Perfis que a construtora pode dar aos seus usuários. */
export const PERFIS_EMPRESA = ['dono', 'gestor', 'orcamentista', 'engenheiro_obra', 'mestre_obra', 'comprador', 'financeiro', 'administrativo', 'vendedor', 'almoxarife', 'terceirizado'] as const satisfies readonly Perfil[];

export const NOMES_PERFIL: Record<Perfil, string> = {
  admin_sistema: 'Administrador do sistema',
  dono: 'Dono',
  gestor: 'Gestor',
  orcamentista: 'Orçamentista',
  engenheiro_obra: 'Engenheiro de obra',
  mestre_obra: 'Mestre de obra',
  comprador: 'Comprador',
  motorista: 'Motorista',
  operador_usina: 'Operador de usina',
  laboratorista: 'Laboratorista',
  administrativo: 'Administrativo',
  vendedor: 'Comercial',
  almoxarife: 'Almoxarife',
  financeiro: 'Financeiro',
  terceirizado: 'Terceirizado',
};

/** O dono, o gestor e o perfil Financeiro veem saldo bancário, contas a pagar e contas a receber. */
export const PERFIS_FINANCEIRO: Perfil[] = ['dono', 'gestor', 'financeiro'];
export function acessaFinanceiro(...perfis: (Perfil | null | undefined)[]): boolean {
  return perfis.some((p) => !!p && PERFIS_FINANCEIRO.includes(p));
}

/** Perfis que podem ser acumulados (o acesso deles é definido só pelos módulos). */
export const PERFIS_COMBINAVEIS = ['comprador', 'financeiro', 'administrativo', 'vendedor', 'orcamentista'] as const satisfies readonly Perfil[];
export function podeAcumular(principal: Perfil, secundario: Perfil): boolean {
  const c = PERFIS_COMBINAVEIS as readonly Perfil[];
  return principal !== secundario && c.includes(principal) && c.includes(secundario);
}

/** Um administrador pode criar ou alterar um usuário com o perfil `alvo`? (quem chama já é administrador) */
export function podeGerenciarPerfil(quem: Perfil, alvo: Perfil): boolean {
  if (alvo === 'admin_sistema') return false;
  if (quem === 'dono') return true;
  // Os demais administradores cuidam de todos, menos dos donos e dos gestores: só o dono cria, promove ou altera um gestor.
  return alvo !== 'dono' && alvo !== 'gestor';
}

/**
 * Um administrador pode alterar este usuário (dados, acessos, senha, convite)? Além do perfil, o administrador que não é
 * dono não mexe em outro administrador. A própria conta é sempre dele (as travas de mudar o próprio acesso ficam na rota).
 */
export function podeGerenciarUsuario(quem: { id: string; perfil: Perfil }, alvo: { id: string; perfil: Perfil; administrador: boolean }): boolean {
  if (alvo.perfil === 'admin_sistema') return false;
  if (quem.perfil === 'dono' || alvo.id === quem.id) return true;
  return podeGerenciarPerfil(quem.perfil, alvo.perfil) && !alvo.administrador;
}

export const MSG_SO_DONO_GESTOR = 'Só o dono cria ou promove um gestor e altera os dados dele.';
export const MSG_SO_DONO_ADMINISTRADOR = 'Só o dono dá ou tira a marca de administrador.';
export const MSG_OUTRO_ADMINISTRADOR = 'Só o dono altera os dados, os acessos ou a senha do dono, de um gestor ou de outro administrador.';

/** Pode alterar os dados cadastrais e fiscais da empresa? */
export function podeEditarEmpresa(perfil: Perfil): boolean {
  return perfil === 'dono';
}
