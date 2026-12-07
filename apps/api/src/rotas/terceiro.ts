// Área do terceirizado: só as ordens de serviço dos contratos ligados ao usuário, sem preços nem saldos.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp, naoEncontrado } from '../lib/erros.ts';
import { codigoOs, predecessorasPendentes } from '../lib/canteiro-kanban.ts';
import { predecessorasPorTarefa } from '../lib/predecessoras-os.ts';
import { exigirMaterialParaIniciar } from '../lib/controle-execucao.ts';
import { empresaDo, exigir } from '../sessao.ts';

const esquemaProblema = z.object({ texto: z.string().trim().min(3, 'Descreva o problema.').max(500) });
const esquemaConclusao = z.object({ observacao: z.string().trim().max(500).optional() });

/** OS dos contratos do usuário (mesma empresa). */
const DAS_MINHAS = `canteiro_os o
  JOIN contratos_itens ci ON ci.id = o.contrato_item_id
  JOIN contratos k ON k.id = ci.contrato_id
  JOIN usuarios_contratos uc ON uc.contrato_id = k.id AND uc.usuario_id = $1 AND k.empresa_id = $2`;

export function rotasTerceiro(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('preHandler', exigir(banco, 'terceirizado'));

    /** Minhas ordens de serviço. Abrir a lista marca as novas como visualizadas. */
    app.get('/os', async (req) => {
      const quem = [req.usuario!.id, empresaDo(req)];
      const r = await banco.query(
        `SELECT o.id, o.numero, o.status, o.quantidade, o.unidade, to_char(o.prazo, 'YYYY-MM-DD') AS prazo, o.visualizada_em, o.problema, o.conclusao_informada_em,
                k.numero AS contrato_numero, ci.descricao AS item, n.codigo, n.descricao, b.codigo AS obra_codigo, b.nome AS obra_nome
           FROM ${DAS_MINHAS}
           JOIN canteiro_frentes f ON f.id = o.frente_id
           JOIN eap_nos n ON n.id = f.eap_no_id
           JOIN obras b ON b.id = o.obra_id
          WHERE o.status IN ('liberada', 'em_execucao') OR (o.status = 'concluida' AND o.atualizado_em > now() - interval '120 days')
          ORDER BY (o.status = 'concluida'), o.prazo NULLS LAST, o.numero`,
        quem,
      );
      const novas = r.rows.filter((o) => !o.visualizada_em).map((o) => o.id);
      if (novas.length && !req.usuario!.somenteLeitura) await banco.query('UPDATE canteiro_os SET visualizada_em = now() WHERE id = ANY($1::uuid[]) AND visualizada_em IS NULL', [novas]);
      return {
        os: r.rows.map((o) => ({
          id: o.id as string, codigo: codigoOs(Number(o.numero)), status: o.status as string, nova: !o.visualizada_em,
          obra: `${o.obra_codigo} · ${o.obra_nome}`, eapCodigo: o.codigo as string, servico: o.descricao as string, item: o.item as string,
          quantidade: o.quantidade === null ? null : Number(o.quantidade), unidade: (o.unidade as string) ?? '', prazo: (o.prazo as string | null) ?? null,
          contratoNumero: Number(o.contrato_numero), problema: (o.problema as string | null) ?? null, conclusaoInformada: !!o.conclusao_informada_em,
        })),
      };
    });

    /** Trava a OS do usuário e aplica a mudança; OS de outro contrato responde como inexistente. */
    async function naMinhaOs(req: FastifyRequest<{ Params: { id: string } }>, fn: (c: Cliente, o: { id: string; status: string; numero: number; obra_id: string; eap_no_id: string }) => Promise<Record<string, unknown>>) {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const o = (
          await c.query(
            `SELECT o.id, o.status, o.numero, o.obra_id, f.eap_no_id FROM ${DAS_MINHAS} JOIN canteiro_frentes f ON f.id = o.frente_id WHERE o.id = $3 FOR UPDATE OF o`,
            [req.usuario!.id, empresaId, req.params.id],
          )
        ).rows[0];
        if (!o) throw naoEncontrado('OS');
        const depois = await fn(c, { ...o, numero: Number(o.numero) });
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'canteiro_os', entidadeId: o.id, antes: { status: o.status }, depois });
      });
      return { ok: true };
    }

    /** Conferi a OS e vou executar. Com predecessora pendente, só a engenharia pode iniciar. */
    app.post<{ Params: { id: string } }>('/os/:id/iniciar', async (req) =>
      naMinhaOs(req, async (c, o) => {
        if (o.status !== 'liberada') throw new ErroHttp(409, `A ${codigoOs(o.numero)} não está aguardando início.`);
        const pendentes = predecessorasPendentes((await predecessorasPorTarefa(c, o.obra_id)).get(o.eap_no_id) ?? []);
        if (pendentes.length) throw new ErroHttp(409, `Há serviços anteriores que ainda não terminaram: ${pendentes.map((p) => p.descricao).join('; ')}. Fale com o engenheiro da obra.`);
        await exigirMaterialParaIniciar(c, o.obra_id, o.id);
        await c.query("UPDATE canteiro_os SET status = 'em_execucao', problema = NULL, atualizado_em = now() WHERE id = $1", [o.id]);
        return { status: 'em_execucao' };
      }));

    app.post<{ Params: { id: string } }>('/os/:id/problema', { schema: { body: esquemaProblema } }, async (req) => {
      const d = esquemaProblema.parse(req.body);
      return naMinhaOs(req, async (c, o) => {
        if (o.status !== 'liberada' && o.status !== 'em_execucao') throw new ErroHttp(409, `A ${codigoOs(o.numero)} já foi encerrada.`);
        await c.query('UPDATE canteiro_os SET problema = $2, atualizado_em = now() WHERE id = $1', [o.id, d.texto]);
        return { problema: d.texto };
      });
    });

    /** Avisa que terminou. A OS só passa a concluída quando a engenharia conferir. */
    app.post<{ Params: { id: string } }>('/os/:id/concluir', { schema: { body: esquemaConclusao } }, async (req) => {
      const d = esquemaConclusao.parse(req.body ?? {});
      return naMinhaOs(req, async (c, o) => {
        if (o.status !== 'em_execucao') throw new ErroHttp(409, `A ${codigoOs(o.numero)} não está em execução.`);
        await c.query('UPDATE canteiro_os SET conclusao_informada_em = now(), conclusao_observacao = $2, problema = NULL, atualizado_em = now() WHERE id = $1', [o.id, d.observacao || null]);
        return { conclusaoInformada: true };
      });
    });
  };
}
