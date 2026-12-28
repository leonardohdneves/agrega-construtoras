// Ambiente de teste: a empresa única em que o administrador do sistema experimenta o ERP (migração 0138).
// Não confundir com o período de teste dos clientes (lib/teste.ts).
import type { Cliente } from '../db.ts';
import { ErroHttp } from './erros.ts';

export const NOME_AMBIENTE_TESTE = 'Ambiente de teste';
export const MSG_SEM_MENSAGEM = 'No ambiente de teste nenhuma mensagem sai.';

export type EmpresaDeTeste = { id: string; ativo: boolean; modulos_contratados: string[] };

/** A empresa de teste, se já foi criada (nasce na primeira entrada). */
export async function empresaDeTeste(c: Cliente): Promise<EmpresaDeTeste | null> {
  return (await c.query('SELECT id, ativo, modulos_contratados FROM empresas WHERE ambiente_teste')).rows[0] ?? null;
}

/** Trava das saídas para fora (e-mail): no ambiente de teste, nada é enviado. */
export function recusarNoTeste(usuario: { ambienteTeste: boolean } | null): void {
  if (usuario?.ambienteTeste) throw new ErroHttp(409, MSG_SEM_MENSAGEM);
}
