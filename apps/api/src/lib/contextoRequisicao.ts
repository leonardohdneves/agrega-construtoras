// Contexto de cada requisição da API, visível em qualquer função chamada durante ela (AsyncLocalStorage).
// Serve ao registro de atividades: `auditar` marca que a requisição já foi registrada e lê quem está logado,
// e o gancho do fim da requisição registra, de forma genérica, o que mudou dados sem passar por `auditar`.
import { AsyncLocalStorage } from 'node:async_hooks';

export type ContextoRequisicao = {
  /** `auditar` já gravou ao menos uma linha nesta requisição. */
  auditado: boolean;
  /** Quem está logado (preenchido quando a sessão é conferida). */
  usuario?: { id: string; nome: string } | null;
};

export const contextoRequisicao = new AsyncLocalStorage<ContextoRequisicao>();

export function contextoAtual(): ContextoRequisicao | undefined {
  return contextoRequisicao.getStore();
}
