// Contrato com o cliente obrigatório para todo serviço: cadastro direto (sem proposta), arquivo do contrato assinado,
// lista de serviços sem contrato e vínculo de um serviço antigo a um contrato.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Banco } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp, naoEncontrado, semPermissao } from '../lib/erros.ts';
import { empresaDo, exigir } from '../sessao.ts';
import { NOMES_TIPO, TIPOS_PROPOSTA } from '../lib/propostas-obra.ts';
import { regraDaEmpresa, type TipoServico } from '../lib/contrato-servico.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS_ANEXO = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
const MAX_ANEXO = 10 * 1024 * 1024;
const LIMITE_ANEXOS = 20;
const SERVICOS: TipoServico[] = ['execucao', 'acompanhamento', 'laudo'];
const TIPOS_DO_SERVICO: Record<TipoServico, string[]> = {
  acompanhamento: ['acompanhamento'],
  laudo: ['laudo'],
  execucao: ['administracao', 'preco_global', 'preco_unitario', 'servicos_tecnicos'],
};

function conteudoDoTipo(bytes: Buffer, tipo: string): boolean {
  if (tipo === 'application/pdf') return bytes.subarray(0, 5).toString('latin1') === '%PDF-';
  if (tipo === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (tipo === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (tipo === 'image/webp') return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}

const uuid = z.string().regex(UUID, 'Identificador inválido.');
const dataOpc = z.string().regex(DATA, 'Data inválida.').optional().nullable().transform((v) => v || null);
const esquemaNovo = z
  .object({
    tipo: z.enum(TIPOS_PROPOSTA, { errorMap: () => ({ message: 'Escolha o tipo do serviço.' }) }),
    clienteId: uuid,
    titulo: z.string().trim().min(3, 'Dê um título ao contrato.').max(200),
    valor: z.number({ invalid_type_error: 'Valor inválido.' }).min(0, 'Valor inválido.').max(1_000_000_000).default(0),
    dataInicio: dataOpc,
    dataFim: dataOpc,
    observacoes: z.string().trim().max(2000).optional().nullable().transform((v) => v || null),
    obraId: uuid.optional().nullable().transform((v) => v || null),
    laudoId: uuid.optional().nullable().transform((v) => v || null),
  })
  .refine((d) => !d.dataInicio || !d.dataFim || d.dataFim >= d.dataInicio, { message: 'O fim da vigência não pode ser antes do início.', path: ['dataFim'] });
const esquemaVinculo = z.object({ obraId: uuid.optional().nullable(), laudoId: uuid.optional().nullable() }).refine((d) => !!d.obraId !== !!d.laudoId, 'Escolha a obra ou o laudo.');
const esquemaAnexo = z.object({
  nome: z.string().trim().min(1, 'Informe o nome do arquivo.').max(200),
  tipo: z.enum(TIPOS_ANEXO, { errorMap: () => ({ message: 'Envie um PDF ou uma foto (JPG, PNG ou WEBP).' }) }),
  arquivo: z.string().min(1, 'Envie o arquivo.'),
});

export function rotasContratosServico(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('preHandler', exigir(banco, 'dono', 'gestor', 'vendedor', 'engenheiro_obra'));
    const exigirGestao = (req: { usuario?: { perfil: string } | null }) => { if (!['dono', 'gestor'].includes(req.usuario?.perfil ?? '')) throw semPermissao(); };

    // Contratos vigentes ainda sem serviço ligado, do tipo certo para o serviço que está sendo criado (lista do formulário).
    app.get<{ Querystring: { servico?: string } }>('/disponiveis', async (req) => {
      const servico = SERVICOS.find((s) => s === req.query.servico) ?? 'execucao';
      const r = await banco.query(
        `SELECT ct.id, ct.numero, ct.titulo, ct.tipo, coalesce(cl.nome_fantasia, cl.razao_social) AS cliente
           FROM contratos_cliente ct JOIN clientes cl ON cl.id = ct.cliente_id
          WHERE ct.empresa_id = $1 AND ct.status = 'vigente' AND ct.tipo = ANY($2::text[])
            AND ($3 <> 'laudo' OR NOT EXISTS (SELECT 1 FROM laudos l WHERE l.contrato_cliente_id = ct.id))
            AND ($3 = 'laudo' OR ct.obra_id IS NULL)
          ORDER BY ct.numero DESC LIMIT 300`,
        [empresaDo(req), TIPOS_DO_SERVICO[servico], servico],
      );
      const regra = await regraDaEmpresa(banco, empresaDo(req));
      return { obrigatorio: regra.obrigatorio, contratos: r.rows.map((c) => ({ id: c.id, numero: Number(c.numero), titulo: c.titulo, tipoNome: NOMES_TIPO[c.tipo as keyof typeof NOMES_TIPO] ?? c.tipo, cliente: c.cliente })) };
    });

    // Serviços que ainda não têm contrato vigente: é a fila de regularização.
    app.get('/sem-contrato', async (req) => {
      const empresaId = empresaDo(req);
      const regra = await regraDaEmpresa(banco, empresaId);
      const obras = await banco.query(
        `SELECT o.id, o.codigo, o.nome, o.tipo, o.status, o.cliente_contato_nome AS cliente,
                (SELECT count(*)::int FROM obra_visitas v WHERE v.obra_id = o.id) AS visitas
           FROM obras o
          WHERE o.empresa_id = $1 AND o.ativo AND o.status NOT IN ('orcamento', 'arquivada')
            AND NOT EXISTS (SELECT 1 FROM contratos_cliente ct WHERE ct.obra_id = o.id AND ct.status = 'vigente')
          ORDER BY o.codigo`,
        [empresaId],
      );
      const laudos = await banco.query(
        `SELECT l.id, l.tipo, l.numero, l.titulo FROM laudos l
          WHERE l.empresa_id = $1 AND (l.contrato_cliente_id IS NULL OR NOT EXISTS (SELECT 1 FROM contratos_cliente ct WHERE ct.id = l.contrato_cliente_id AND ct.status = 'vigente'))
          ORDER BY l.criado_em DESC LIMIT 300`,
        [empresaId],
      );
      return {
        obrigatorio: regra.obrigatorio,
        prazoAte: regra.prazoAte,
        obras: obras.rows.map((o) => ({ id: o.id, codigo: o.codigo, nome: o.nome, acompanhamento: o.tipo === 'acompanhamento', status: o.status, visitas: Number(o.visitas) })),
        laudos: laudos.rows.map((l) => ({ id: l.id, tipo: l.tipo, numero: Number(l.numero), titulo: l.titulo })),
      };
    });

    // Contrato direto, sem proposta (serviço já fechado, contrato em papel). Não gera lançamentos a receber.
    app.post('/', { schema: { body: esquemaNovo } }, async (req, reply) => {
      exigirGestao(req);
      const empresaId = empresaDo(req);
      const d = esquemaNovo.parse(req.body);
      const id = await emTransacao(banco, async (c) => {
        const cliente = (await c.query('SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2', [d.clienteId, empresaId])).rowCount;
        if (!cliente) throw new ErroHttp(404, 'Cliente não encontrado.');
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`contratos_cliente:${empresaId}`]);
        if (d.obraId) await verificarObraLivre(c, empresaId, d.obraId, d.tipo);
        if (d.laudoId) await verificarLaudoLivre(c, empresaId, d.laudoId, d.tipo);
        const numero = (await c.query('SELECT coalesce(max(numero), 0) + 1 AS n FROM contratos_cliente WHERE empresa_id = $1', [empresaId])).rows[0].n;
        const ct = (
          await c.query(
            `INSERT INTO contratos_cliente (empresa_id, numero, proposta_id, cliente_id, obra_id, tipo, titulo, valor_total_centavos, origem, data_inicio, data_fim, observacoes)
             VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,'direto',$8,$9,$10) RETURNING id`,
            [empresaId, numero, d.clienteId, d.obraId, d.tipo, d.titulo, Math.round(d.valor * 100), d.dataInicio, d.dataFim, d.observacoes],
          )
        ).rows[0];
        if (d.laudoId) await c.query('UPDATE laudos SET contrato_cliente_id = $2 WHERE id = $1', [d.laudoId, ct.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'contratos_cliente', entidadeId: ct.id, depois: { numero, tipo: d.tipo, origem: 'direto', obra: d.obraId, laudo: d.laudoId } });
        return ct.id as string;
      });
      reply.code(201);
      return { id };
    });

    // Liga um serviço antigo (obra ou laudo) a um contrato vigente que já existe.
    app.post<{ Params: { id: string } }>('/:id/vincular', { schema: { body: esquemaVinculo } }, async (req) => {
      exigirGestao(req);
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id)) throw naoEncontrado('Contrato');
      const d = esquemaVinculo.parse(req.body);
      await emTransacao(banco, async (c) => {
        const ct = (await c.query('SELECT id, tipo, status, obra_id FROM contratos_cliente WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [req.params.id, empresaId])).rows[0];
        if (!ct) throw naoEncontrado('Contrato');
        if (ct.status !== 'vigente') throw new ErroHttp(409, 'Só é possível ligar um serviço a contrato vigente.');
        if (d.obraId) {
          if (ct.obra_id) throw new ErroHttp(409, 'Este contrato já está ligado a uma obra.');
          await verificarObraLivre(c, empresaId, d.obraId, ct.tipo);
          await c.query('UPDATE contratos_cliente SET obra_id = $2 WHERE id = $1', [ct.id, d.obraId]);
        } else {
          await verificarLaudoLivre(c, empresaId, d.laudoId!, ct.tipo);
          if ((await c.query('SELECT 1 FROM laudos WHERE contrato_cliente_id = $1', [ct.id])).rowCount) throw new ErroHttp(409, 'Este contrato já está ligado a um laudo.');
          await c.query('UPDATE laudos SET contrato_cliente_id = $2 WHERE id = $1', [d.laudoId, ct.id]);
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'contratos_cliente', entidadeId: ct.id, depois: { obra: d.obraId ?? null, laudo: d.laudoId ?? null } });
      });
      return { ok: true };
    });

    // ----- Arquivo do contrato assinado -----
    app.get<{ Params: { id: string } }>('/:id/anexos', async (req) => {
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id)) throw naoEncontrado('Contrato');
      const r = await banco.query('SELECT id, nome, tipo, tamanho, criado_em FROM contratos_cliente_anexos WHERE contrato_id = $1 AND empresa_id = $2 ORDER BY criado_em', [req.params.id, empresaId]);
      return { anexos: r.rows.map((a) => ({ id: a.id, nome: a.nome, tipo: a.tipo, tamanho: Number(a.tamanho), criadoEm: a.criado_em })) };
    });

    app.post<{ Params: { id: string } }>('/:id/anexos', { bodyLimit: 16 * 1024 * 1024, schema: { body: esquemaAnexo } }, async (req, reply) => {
      exigirGestao(req);
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id)) throw naoEncontrado('Contrato');
      const d = esquemaAnexo.parse(req.body);
      const bytes = Buffer.from(d.arquivo, 'base64');
      if (!bytes.length) throw new ErroHttp(400, 'Arquivo vazio.');
      if (bytes.length > MAX_ANEXO) throw new ErroHttp(400, 'Arquivo grande demais (máximo 10 MB).');
      if (!conteudoDoTipo(bytes, d.tipo)) throw new ErroHttp(400, 'O arquivo não é do tipo escolhido. Envie um PDF ou uma foto (JPG, PNG ou WEBP).');
      const id = await emTransacao(banco, async (c) => {
        if (!(await c.query('SELECT 1 FROM contratos_cliente WHERE id = $1 AND empresa_id = $2', [req.params.id, empresaId])).rowCount) throw naoEncontrado('Contrato');
        const n = (await c.query('SELECT count(*)::int AS n FROM contratos_cliente_anexos WHERE contrato_id = $1', [req.params.id])).rows[0].n;
        if (Number(n) >= LIMITE_ANEXOS) throw new ErroHttp(409, `Limite de ${LIMITE_ANEXOS} arquivos por contrato.`);
        const a = (
          await c.query(
            `INSERT INTO contratos_cliente_anexos (empresa_id, contrato_id, nome, tipo, tamanho, conteudo, criado_por_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [empresaId, req.params.id, d.nome, d.tipo, bytes.length, bytes, req.usuario!.id],
          )
        ).rows[0];
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'contratos_cliente_anexos', entidadeId: a.id, depois: { contrato: req.params.id, nome: d.nome } });
        return a.id as string;
      });
      reply.code(201);
      return { id };
    });

    app.get<{ Params: { id: string; anexoId: string } }>('/:id/anexos/:anexoId', async (req, reply) => {
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id) || !UUID.test(req.params.anexoId)) throw naoEncontrado('Arquivo');
      const a = (await banco.query('SELECT nome, tipo, conteudo FROM contratos_cliente_anexos WHERE id = $1 AND contrato_id = $2 AND empresa_id = $3', [req.params.anexoId, req.params.id, empresaId])).rows[0];
      if (!a) throw naoEncontrado('Arquivo');
      reply.header('Content-Type', a.tipo);
      reply.header('Content-Disposition', `inline; filename="${String(a.nome).replace(/[^\w.\- ]/g, '_')}"`);
      reply.header('Cache-Control', 'private, max-age=300');
      reply.header('X-Content-Type-Options', 'nosniff');
      return reply.send(a.conteudo);
    });

    app.delete<{ Params: { id: string; anexoId: string } }>('/:id/anexos/:anexoId', async (req) => {
      exigirGestao(req);
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id) || !UUID.test(req.params.anexoId)) throw naoEncontrado('Arquivo');
      const r = await banco.query('DELETE FROM contratos_cliente_anexos WHERE id = $1 AND contrato_id = $2 AND empresa_id = $3 RETURNING nome', [req.params.anexoId, req.params.id, empresaId]);
      if (!r.rowCount) throw naoEncontrado('Arquivo');
      await auditar(banco, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'contratos_cliente_anexos', entidadeId: req.params.anexoId, antes: { nome: r.rows[0].nome } });
      return { ok: true };
    });
  };
}

type Consulta = { query: (sql: string, valores?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

async function verificarObraLivre(c: Consulta, empresaId: string, obraId: string, tipoContrato: string) {
  const o = (await c.query('SELECT id, tipo FROM obras WHERE id = $1 AND empresa_id = $2 AND ativo', [obraId, empresaId])).rows[0];
  if (!o) throw naoEncontrado('Obra');
  const acomp = o.tipo === 'acompanhamento';
  if (acomp !== (tipoContrato === 'acompanhamento')) throw new ErroHttp(409, acomp ? 'Esta obra é de acompanhamento: use um contrato do tipo Acompanhamento.' : 'Esta obra é de execução: o contrato não pode ser do tipo Acompanhamento.');
  if (tipoContrato === 'laudo') throw new ErroHttp(409, 'Contrato de laudo não se liga a obra.');
  if ((await c.query(`SELECT 1 FROM contratos_cliente WHERE obra_id = $1 AND status = 'vigente'`, [obraId])).rowCount) throw new ErroHttp(409, 'Esta obra já tem contrato vigente.');
}

async function verificarLaudoLivre(c: Consulta, empresaId: string, laudoId: string, tipoContrato: string) {
  if (tipoContrato !== 'laudo') throw new ErroHttp(409, 'Só contrato do tipo Laudo se liga a laudo.');
  const l = (await c.query('SELECT contrato_cliente_id FROM laudos WHERE id = $1 AND empresa_id = $2', [laudoId, empresaId])).rows[0];
  if (!l) throw naoEncontrado('Laudo');
  if (l.contrato_cliente_id) throw new ErroHttp(409, 'Este laudo já tem contrato.');
}
