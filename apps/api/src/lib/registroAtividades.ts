// Registro de atividades: garante uma linha para toda ação que muda dados, mesmo nas rotas que não chamam `auditar`.
// Cada requisição da API roda num contexto próprio; no fim, se ela mudou dados (POST, PUT, PATCH ou DELETE com
// resposta de sucesso) e nada foi registrado, grava uma linha genérica com quem fez, a ação e o cadastro tirados da rota.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Banco } from '../db.ts';
import { contextoRequisicao, type ContextoRequisicao } from './contextoRequisicao.ts';

const METODOS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Rotas que não mudam dados do trabalho (entrar, sair, desafios de biometria, prévias e sugestões). */
const IGNORAR = /^\/api\/(auth|oauth|mcp|saude)(\/|$)|\/(previa|simular|calcular|sugerir|sugerir-ia|revisar-ia|redigir|validar|consultar)(-[a-z-]+)?$/;

/** Verbo do último trecho da rota → ação do registro. */
const VERBOS: Record<string, string> = {
  aprovar: 'aprovar', reprovar: 'reprovar', recusar: 'reprovar', cancelar: 'cancelar', encerrar: 'encerrar', concluir: 'encerrar',
  confirmar: 'confirmar', enviar: 'enviar', 'enviar-aprovacao': 'enviar', receber: 'receber', importar: 'importar', revogar: 'revogar',
  reabrir: 'alterar', iniciar: 'alterar', devolver: 'alterar', mover: 'alterar', vincular: 'alterar', 'excluir-lote': 'excluir',
};

/** Ação, cadastro e id a partir da rota (ex.: POST /api/sup/pedidos/:id/aprovar → aprovar, pedidos, id). */
export function descreverRota(metodo: string, url: string, params: Record<string, unknown>): { acao: string; entidade: string; entidadeId: string } {
  const trechos = url.replace(/^\/api\/[^/]+\/?/, '').split('/').filter(Boolean);
  const fixos = trechos.filter((t) => !t.startsWith(':'));
  const ultimo = fixos.at(-1) ?? '';
  const verbo = VERBOS[ultimo];
  const cadastro = (verbo ? fixos.at(-2) : ultimo) ?? ultimo;
  // POST num endereço que termina num cadastro (…/pedidos) cria; o resto altera, exceto DELETE.
  const acao = verbo ?? (metodo === 'DELETE' ? 'excluir' : metodo === 'POST' && !trechos.at(-1)?.startsWith(':') ? 'criar' : 'alterar');
  const ultimoParam = [...trechos].reverse().find((t) => t.startsWith(':'))?.slice(1);
  const entidadeId = ultimoParam ? String(params[ultimoParam] ?? '') : '';
  return { acao, entidade: (cadastro || 'sistema').replace(/-/g, '_'), entidadeId };
}

export function instalarRegistroAtividades(app: FastifyInstance, banco: Banco): void {
  // O contexto vale do começo ao fim da requisição (ganchos e rota rodam dentro dele).
  // O fim da requisição pode rodar fora desse contexto, por isso o mesmo objeto fica guardado junto do pedido.
  const contextos = new WeakMap<FastifyRequest, ContextoRequisicao>();
  app.addHook('onRequest', (req, _reply, feito) => {
    const ctx: ContextoRequisicao = { auditado: false };
    contextos.set(req, ctx);
    contextoRequisicao.run(ctx, feito);
  });
  app.addHook('onResponse', async (req, reply) => {
    const ctx = contextos.get(req);
    if (!ctx || ctx.auditado || !deveRegistrar(req, reply.statusCode)) return;
    const empresaId = req.usuario?.empresaId;
    if (!empresaId) return; // sem empresa (administrador do sistema ou link público sem sessão): fica no log do servidor
    const url = req.routeOptions?.url ?? '';
    const { acao, entidade, entidadeId } = descreverRota(req.method, url, (req.params ?? {}) as Record<string, unknown>);
    try {
      await banco.query(
        `INSERT INTO auditoria (empresa_id, usuario_id, acao, entidade, entidade_id, usuario_nome, responsavel_id, responsavel_nome, origem)
         VALUES ($1, $2, $3, $4, $5, $6, $2, $6, 'rota')`,
        [empresaId, req.usuario?.id ?? null, acao, entidade, entidadeId, ctx.usuario?.nome ?? req.usuario?.nome ?? 'Sistema'],
      );
    } catch (e) {
      req.log.error(e, 'registro de atividades: falha ao gravar a linha genérica');
    }
  });
}

function deveRegistrar(req: FastifyRequest, status: number): boolean {
  if (!METODOS.has(req.method) || status < 200 || status >= 300) return false;
  const url = req.routeOptions?.url ?? '';
  return url.startsWith('/api/') && !IGNORAR.test(url);
}
