// Acompanhamento por visitas: obra em que a construtora só visita e orienta. Cada visita guarda data, responsável,
// anotações e fotos (tiradas no celular). O relatório da visita é impresso/salvo em PDF pelo front, com a logo
// e as cores da empresa. Não há EAP, orçamento, planejamento nem estoque nessas obras.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { randomBytes } from 'node:crypto';
import { auditar } from '../auditoria.ts';
import { ErroHttp, naoEncontrado } from '../lib/erros.ts';
import { codigoDaVisita, validarImagemAssinatura } from '../lib/assinatura.ts';
import { obrasPermitidas } from '../lib/obras-acesso.ts';
import { empresaDo, exigir } from '../sessao.ts';
import { configEmail, enviarEmail } from '../lib/email.ts';
import { recusarNoTeste } from '../lib/ambiente-teste.ts';
import { ErroIa, iaDisponivel } from '../lib/ia-nota.ts';
import { contratoDaObra, exigirContratoParaVisita, regraDaEmpresa } from '../lib/contrato-servico.ts';
import { assuntoPadrao, emailRelatorioVisita, sugerirMensagem } from '../lib/relatorio-visita-email.ts';

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const PERFIS_VISITA = ['dono', 'gestor', 'engenheiro_obra'] as const;
const texto = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const LIMITE_FOTO = 2 * 1024 * 1024;
const LIMITE_FOTOS_VISITA = 40;

const esquemaVisita = z.object({
  data: z.string().regex(DATA, 'Data inválida.').optional(),
  responsavel: texto(120),
  observacoes: texto(8000),
});
// PUT da visita substitui e exige os três campos (D7, P31): antes, responsável e observações omitidos eram apagados.
const exigidoVisita = (campo: string) => ({ required_error: `Envie ${campo} (o PUT regrava a visita; use null para limpar).` });
const esquemaVisitaPut = z.object({
  data: z.string(exigidoVisita('data')).regex(DATA, 'Data inválida.'),
  responsavel: z.string(exigidoVisita('responsavel')).trim().max(120).nullable().transform((v) => v || null),
  observacoes: z.string(exigidoVisita('observacoes')).trim().max(8000).nullable().transform((v) => v || null),
});

const esquemaFoto = z.object({
  imagem: z.string().min(10),
  tipo: z.enum(['image/jpeg', 'image/png']),
  legenda: texto(200),
});

async function obraDeVisita(c: Cliente | Banco, empresaId: string, obraId: string, usuario: { id: string; perfil: string } | null | undefined) {
  const r = await c.query(
    `SELECT id, codigo, nome, endereco, cidade, uf, responsavel, tipo FROM obras WHERE id = $1 AND empresa_id = $2 AND ativo`,
    [obraId, empresaId],
  );
  if (!r.rowCount) throw naoEncontrado('Obra');
  const permitidas = await obrasPermitidas(c, empresaId, usuario);
  if (permitidas && !permitidas.includes(obraId)) throw naoEncontrado('Obra');
  if (r.rows[0].tipo !== 'acompanhamento') throw new ErroHttp(409, 'Esta obra não é de acompanhamento por visitas.');
  return r.rows[0] as { id: string; codigo: string; nome: string; endereco: string | null; cidade: string | null; uf: string | null; responsavel: string | null; tipo: string };
}

async function visitaDaObra(c: Cliente | Banco, empresaId: string, obraId: string, visitaId: string) {
  const r = await c.query('SELECT * FROM obra_visitas WHERE id = $1 AND obra_id = $2 AND empresa_id = $3', [visitaId, obraId, empresaId]);
  if (!r.rowCount) throw naoEncontrado('Visita');
  return r.rows[0] as { id: string; numero: number; data: string; responsavel: string | null; observacoes: string | null };
}

/** Cliente da obra pelo cadastro: o do contrato vigente mais recente. */
export async function clienteDaObra(c: Cliente | Banco, empresaId: string, obraId: string) {
  const r = await c.query(
    `SELECT cl.razao_social, cl.nome_fantasia, cl.email, cl.tipo_pessoa
       FROM contratos_cliente ct JOIN clientes cl ON cl.id = ct.cliente_id
      WHERE ct.obra_id = $1 AND ct.empresa_id = $2 AND ct.status = 'vigente' AND cl.excluido_em IS NULL
      ORDER BY ct.criado_em DESC LIMIT 1`,
    [obraId, empresaId],
  );
  if (!r.rowCount) return null;
  const x = r.rows[0];
  return { nome: (x.nome_fantasia || x.razao_social) as string, email: ((x.email as string | null)?.trim().toLowerCase() || null), empresa: x.tipo_pessoa === 'PJ' };
}

const dataTexto = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d));

/** Código de verificação atual da visita (texto e fotos). */
async function codigoAtual(c: Cliente, visitaId: string): Promise<string> {
  const v = (await c.query(`SELECT numero, data::text AS data, responsavel, observacoes FROM obra_visitas WHERE id = $1`, [visitaId])).rows[0];
  const fotos = (await c.query('SELECT id::text AS id FROM obra_visita_fotos WHERE visita_id = $1', [visitaId])).rows.map((f) => f.id as string);
  return codigoDaVisita(v, fotos);
}

/** Remove as assinaturas que não conferem mais com o conteúdo da visita (ao alterar texto ou fotos). */
async function reconciliarAssinaturas(c: Cliente, visitaId: string) {
  await c.query('DELETE FROM visita_assinaturas WHERE visita_id = $1 AND codigo <> $2', [visitaId, await codigoAtual(c, visitaId)]);
}

const esquemaAssinatura = z.object({
  nome: z.string({ required_error: 'Informe o nome de quem assina.' }).trim().min(3, 'Informe o nome de quem assina.').max(120),
  imagem: z.string({ required_error: 'Assine na tela.' }).min(10, 'Assine na tela.'),
});

const VALIDADE_LINK_RELATORIO_DIAS = 90;
const esquemaContatoCliente = z.object({
  nome: texto(120),
  email: z.string().trim().toLowerCase().email('E-mail inválido.').max(160).nullable().optional().or(z.literal('')).transform((v) => v || null),
});
const esquemaTomIa = z.object({ tom: z.enum(['formal', 'direto', 'amigavel']).default('formal'), destinatario: texto(120), destinatarioEmpresa: z.boolean().optional() });
const esquemaEnvio = z.object({
  para: z.array(z.string().trim().toLowerCase().email('Há um e-mail inválido na lista.').max(160)).min(1, 'Escolha ao menos um destinatário.').max(10, 'No máximo 10 destinatários.'),
  copiaParaMim: z.boolean().default(false),
  assunto: z.string().trim().min(3, 'Informe o assunto.').max(200),
  mensagem: texto(2000),
});

export function rotasAcompanhamento(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('preHandler', exigir(banco, ...PERFIS_VISITA));

    // Obras de acompanhamento que o usuário enxerga (engenheiro de obra: só as atribuídas a ele).
    app.get('/acompanhamento/obras', async (req) => {
      const empresaId = empresaDo(req);
      const permitidas = await obrasPermitidas(banco, empresaId, req.usuario);
      const r = await banco.query(
        `SELECT o.id, o.codigo, o.nome, o.cidade, o.uf, o.status,
                (SELECT count(*)::int FROM obra_visitas v WHERE v.obra_id = o.id) AS visitas,
                (SELECT max(v.data)::text FROM obra_visitas v WHERE v.obra_id = o.id) AS ultima_visita,
                EXISTS (SELECT 1 FROM contratos_cliente ct WHERE ct.obra_id = o.id AND ct.status = 'vigente') AS tem_contrato
           FROM obras o
          WHERE o.empresa_id = $1 AND o.ativo AND o.tipo = 'acompanhamento' AND o.status <> 'arquivada'
            AND ($2::uuid[] IS NULL OR o.id = ANY($2::uuid[]))
          ORDER BY o.codigo`,
        [empresaId, permitidas],
      );
      // Nomes em camelCase, como no resto da API (a tela lia ultimaVisita e recebia ultima_visita, P12).
      return {
        obras: r.rows.map((o) => ({
          id: o.id as string, codigo: o.codigo as string, nome: o.nome as string, cidade: o.cidade as string | null, uf: o.uf as string | null,
          status: o.status as string, visitas: Number(o.visitas), ultimaVisita: (o.ultima_visita ?? null) as string | null, semContrato: !o.tem_contrato,
        })),
      };
    });

    app.get<{ Params: { obraId: string } }>('/obras/:obraId/visitas', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDeVisita(banco, empresaId, req.params.obraId, req.usuario);
      const r = await banco.query(
        `SELECT v.id, v.numero, v.data::text AS data, v.responsavel, v.observacoes,
                (SELECT count(*)::int FROM obra_visita_fotos f WHERE f.visita_id = v.id) AS fotos
           FROM obra_visitas v WHERE v.obra_id = $1 AND v.empresa_id = $2 ORDER BY v.numero DESC`,
        [obra.id, empresaId],
      );
      // Contrato com o cliente: a tela mostra o aviso (e o prazo) quando a obra ainda não tem.
      const contrato = await contratoDaObra(banco, empresaId, obra.id);
      const regra = await regraDaEmpresa(banco, empresaId);
      return { visitas: r.rows, contrato: contrato ? { id: contrato.id, numero: contrato.numero, titulo: contrato.titulo } : null, contratoObrigatorio: regra.obrigatorio, prazoContratoAte: regra.prazoAte };
    });

    app.post<{ Params: { obraId: string } }>('/obras/:obraId/visitas', { schema: { body: esquemaVisita } }, async (req, reply) => {
      const empresaId = empresaDo(req);
      const d = esquemaVisita.parse(req.body ?? {});
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        await exigirContratoParaVisita(c, empresaId, obra.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`visitas:${obra.id}`]);
        const prox = await c.query('SELECT coalesce(max(numero), 0) + 1 AS n FROM obra_visitas WHERE obra_id = $1', [obra.id]);
        const nova = await c.query(
          `INSERT INTO obra_visitas (empresa_id, obra_id, numero, data, responsavel, observacoes)
           VALUES ($1, $2, $3, coalesce($4::date, current_date), $5, $6) RETURNING id`,
          [empresaId, obra.id, prox.rows[0].n, d.data ?? null, d.responsavel, d.observacoes],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'obra_visitas', entidadeId: nova.rows[0].id, depois: { obra: obra.codigo, numero: prox.rows[0].n } });
        return nova.rows[0].id as string;
      });
      reply.code(201);
      return { id };
    });

    app.get<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDeVisita(banco, empresaId, req.params.obraId, req.usuario);
      const v = await visitaDaObra(banco, empresaId, obra.id, req.params.id);
      const fotos = await banco.query('SELECT id, legenda, ordem FROM obra_visita_fotos WHERE visita_id = $1 ORDER BY ordem, criado_em', [v.id]);
      const assinaturas = await banco.query(
        'SELECT papel, nome, imagem, codigo, assinado_em FROM visita_assinaturas WHERE visita_id = $1',
        [v.id],
      );
      const cliente = await clienteDaObra(banco, empresaId, obra.id);
      return {
        visita: { ...v, data: dataTexto(v.data), fotos: fotos.rows, assinaturas: assinaturas.rows },
        obra: { cliente: cliente?.nome ?? null, id: obra.id, codigo: obra.codigo, nome: obra.nome, endereco: obra.endereco, cidade: obra.cidade, uf: obra.uf, responsavel: obra.responsavel },
      };
    });

    app.put<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id', { schema: { body: esquemaVisitaPut } }, async (req) => {
      const empresaId = empresaDo(req);
      const d = esquemaVisitaPut.parse(req.body ?? {});
      await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        const antes = await visitaDaObra(c, empresaId, obra.id, req.params.id);
        await c.query(
          `UPDATE obra_visitas SET data = coalesce($2::date, data), responsavel = $3, observacoes = $4, atualizado_em = now() WHERE id = $1`,
          [antes.id, d.data ?? null, d.responsavel, d.observacoes],
        );
        await reconciliarAssinaturas(c, antes.id);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'obra_visitas', entidadeId: antes.id, antes: { numero: antes.numero }, depois: d });
      });
      return { ok: true };
    });

    app.delete<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        const v = await visitaDaObra(c, empresaId, obra.id, req.params.id);
        await c.query('DELETE FROM obra_visitas WHERE id = $1', [v.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'obra_visitas', entidadeId: v.id, antes: { numero: v.numero, data: dataTexto(v.data) } });
      });
      return { ok: true };
    });

    // Assinatura do responsável pela visita, desenhada na tela do celular (quem está logado).
    app.post<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id/assinaturas', { schema: { body: esquemaAssinatura } }, async (req) => {
      const empresaId = empresaDo(req);
      const d = esquemaAssinatura.parse(req.body ?? {});
      const imagem = validarImagemAssinatura(d.imagem);
      await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        const v = await visitaDaObra(c, empresaId, obra.id, req.params.id);
        const codigo = await codigoAtual(c, v.id);
        await c.query(
          `INSERT INTO visita_assinaturas (empresa_id, visita_id, papel, nome, imagem, codigo, assinado_por, ip)
           VALUES ($1, $2, 'responsavel', $3, $4, $5, $6, $7)
           ON CONFLICT (visita_id, papel) DO UPDATE SET nome = EXCLUDED.nome, imagem = EXCLUDED.imagem, codigo = EXCLUDED.codigo,
             assinado_em = now(), assinado_por = EXCLUDED.assinado_por, ip = EXCLUDED.ip`,
          [empresaId, v.id, d.nome, imagem, codigo, req.usuario!.id, req.ip],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'confirmar', entidade: 'obra_visitas', entidadeId: v.id, depois: { papel: 'responsavel', codigo } });
      });
      return { ok: true };
    });

    // Gera o link para o dono da obra assinar a visita, sem login. Vale 30 dias; um link novo substitui o anterior.
    app.post<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id/link-assinatura', async (req) => {
      const empresaId = empresaDo(req);
      const token = randomBytes(24).toString('base64url');
      await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        const v = await visitaDaObra(c, empresaId, obra.id, req.params.id);
        await c.query(
          `UPDATE obra_visitas SET assinatura_token = $2, assinatura_token_expira = now() + interval '30 days' WHERE id = $1`,
          [v.id, token],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'obra_visitas', entidadeId: v.id, depois: { link_assinatura: true } });
      });
      return { caminho: `/assinar/${token}`, validoAte: 30 };
    });

    // Contato do cliente (dono) na obra: vem marcado por padrão na janela de envio do relatório.
    app.put<{ Params: { obraId: string } }>('/obras/:obraId/contato-cliente', { schema: { body: esquemaContatoCliente } }, async (req) => {
      const empresaId = empresaDo(req);
      const d = esquemaContatoCliente.parse(req.body ?? {});
      await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        await c.query('UPDATE obras SET cliente_contato_nome = $2, cliente_contato_email = $3 WHERE id = $1', [obra.id, d.nome, d.email]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'obras', entidadeId: obra.id, depois: { cliente_contato_nome: d.nome, cliente_contato_email: d.email } });
      });
      return { nome: d.nome, email: d.email };
    });

    // Dados da janela "Enviar ao cliente": contato da obra, destinatários usados antes, histórico e estado da IA.
    app.get<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id/envio', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDeVisita(banco, empresaId, req.params.obraId, req.usuario);
      const v = await visitaDaObra(banco, empresaId, obra.id, req.params.id);
      const contato = (await banco.query('SELECT cliente_contato_nome AS nome, cliente_contato_email AS email FROM obras WHERE id = $1', [obra.id])).rows[0];
      const anteriores = await banco.query(
        `SELECT DISTINCT ON (e.email) e.email, e.enviado_em
           FROM (SELECT unnest(ve.para) AS email, ve.enviado_em FROM visita_envios ve JOIN obra_visitas ov ON ov.id = ve.visita_id WHERE ov.obra_id = $1 AND ve.situacao = 'enviado') e
          ORDER BY e.email, e.enviado_em DESC`,
        [obra.id],
      );
      const envios = await banco.query(
        `SELECT ve.id, ve.para, ve.situacao, ve.enviado_em, u.nome AS enviado_por
           FROM visita_envios ve LEFT JOIN usuarios u ON u.id = ve.usuario_id
          WHERE ve.visita_id = $1 ORDER BY ve.enviado_em DESC LIMIT 20`,
        [v.id],
      );
      const dono = (await banco.query(`SELECT 1 FROM visita_assinaturas WHERE visita_id = $1 AND papel = 'dono_obra'`, [v.id])).rowCount! > 0;
      const cfg = configEmail();
      const cliente = await clienteDaObra(banco, empresaId, obra.id);
      return {
        cliente,
        contato: contato?.email ? { nome: contato.nome as string | null, email: contato.email as string } : null,
        anteriores: anteriores.rows.map((r) => r.email as string).filter((e) => e !== contato?.email).slice(0, 8),
        envios: envios.rows.map((e) => ({ id: e.id as string, para: e.para as string[], situacao: e.situacao as string, enviadoEm: e.enviado_em as string, enviadoPor: (e.enviado_por ?? null) as string | null })),
        donoAssinou: dono,
        emailAtivo: cfg.ativo && !req.usuario!.ambienteTeste,
        ambienteTeste: req.usuario!.ambienteTeste,
        iaAtiva: iaDisponivel(),
        assuntoPadrao: assuntoPadrao(obra.nome, v.numero, dataTexto(v.data)),
        meuEmail: req.usuario!.email,
      };
    });

    // A IA sugere assunto e mensagem a partir das anotações. Nada é enviado: o engenheiro revisa na tela.
    app.post<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id/mensagem-ia', { schema: { body: esquemaTomIa }, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
      const empresaId = empresaDo(req);
      const d = esquemaTomIa.parse(req.body ?? {});
      const obra = await obraDeVisita(banco, empresaId, req.params.obraId, req.usuario);
      const v = await visitaDaObra(banco, empresaId, obra.id, req.params.id);
      if (!iaDisponivel()) throw new ErroHttp(503, 'A IA não está configurada neste ambiente.');
      try {
        return await sugerirMensagem({ obra: obra.nome, numero: v.numero, data: dataTexto(v.data), responsavel: v.responsavel, observacoes: v.observacoes, destinatario: d.destinatario, destinatarioEmpresa: d.destinatarioEmpresa ?? false, tom: d.tom });
      } catch (e) {
        if (e instanceof ErroIa) throw new ErroHttp(502, e.message);
        throw new ErroHttp(502, 'A IA não devolveu um texto. Tente de novo.');
      }
    });

    // Envia o relatório por e-mail: link público do relatório (90 dias), registro no histórico e, se pedido, cópia ao engenheiro.
    app.post<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id/enviar', { schema: { body: esquemaEnvio }, config: { rateLimit: { max: 15, timeWindow: '10 minutes' } } }, async (req) => {
      const empresaId = empresaDo(req);
      const d = esquemaEnvio.parse(req.body ?? {});
      recusarNoTeste(req.usuario);
      const cfg = configEmail();
      if (!cfg.ativo) throw new ErroHttp(503, 'O envio de e-mail não está configurado neste ambiente.');
      const obra = await obraDeVisita(banco, empresaId, req.params.obraId, req.usuario);
      const v = await visitaDaObra(banco, empresaId, obra.id, req.params.id);
      const emp = (await banco.query('SELECT razao_social, nome_fantasia FROM empresas WHERE id = $1', [empresaId])).rows[0];
      const assin = (await banco.query('SELECT papel FROM visita_assinaturas WHERE visita_id = $1', [v.id])).rows.map((a) => a.papel as string);
      const clienteNome = (await clienteDaObra(banco, empresaId, obra.id))?.nome ?? null;
      const para = [...new Set(d.para)];
      // Reaproveita o link se ainda tiver mais de 30 dias; senão gera um novo.
      const t = (await banco.query('SELECT relatorio_token, relatorio_token_expira FROM obra_visitas WHERE id = $1', [v.id])).rows[0];
      let token = t.relatorio_token as string | null;
      if (!token || !t.relatorio_token_expira || new Date(t.relatorio_token_expira).getTime() < Date.now() + 30 * 86_400_000) {
        token = randomBytes(24).toString('base64url');
        await banco.query(`UPDATE obra_visitas SET relatorio_token = $2, relatorio_token_expira = now() + interval '${VALIDADE_LINK_RELATORIO_DIAS} days' WHERE id = $1`, [v.id, token]);
      }
      const email = emailRelatorioVisita(
        {
          empresa: (emp.nome_fantasia || emp.razao_social) as string,
          obra: obra.nome,
          visitaNumero: v.numero,
          data: dataTexto(v.data),
          responsavel: v.responsavel,
          assinaturas: assin.length === 2 ? `Responsável e ${clienteNome ?? 'dono da obra'}` : assin.includes('responsavel') ? 'Responsável' : assin.includes('dono_obra') ? (clienteNome ?? 'Dono da obra') : '',
          resumo: v.observacoes,
          mensagem: d.mensagem,
          url: `${cfg.appUrl}/relatorio/${token}`,
          validadeDias: VALIDADE_LINK_RELATORIO_DIAS,
          responderPara: req.usuario!.email,
        },
        para,
        d.assunto,
        cfg,
      );
      const ok = await enviarEmail(email, cfg);
      if (ok && d.copiaParaMim && !para.includes(req.usuario!.email.toLowerCase())) await enviarEmail({ ...email, para: req.usuario!.email, assunto: `Cópia: ${d.assunto}` }, cfg);
      const envio = await emTransacao(banco, async (c) => {
        const r = await c.query(
          `INSERT INTO visita_envios (empresa_id, visita_id, usuario_id, para, copia_para, assunto, mensagem, situacao)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, enviado_em`,
          [empresaId, v.id, req.usuario!.id, para, d.copiaParaMim ? req.usuario!.email : null, d.assunto, d.mensagem, ok ? 'enviado' : 'falhou'],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'enviar', entidade: 'obra_visitas', entidadeId: v.id, depois: { para, situacao: ok ? 'enviado' : 'falhou' } });
        return r.rows[0];
      });
      if (!ok) throw new ErroHttp(502, 'Não consegui enviar o e-mail agora. O envio ficou registrado como falho; tente de novo em instantes.');
      return { ok: true, id: envio.id as string, enviadoEm: envio.enviado_em as string, para };
    });

    app.post<{ Params: { obraId: string; id: string } }>('/obras/:obraId/visitas/:id/fotos', { bodyLimit: 4 * 1024 * 1024, schema: { body: esquemaFoto } }, async (req, reply) => {
      const empresaId = empresaDo(req);
      const d = esquemaFoto.parse(req.body);
      const bytes = Buffer.from(d.imagem, 'base64');
      if (!bytes.length || bytes.length > LIMITE_FOTO) throw new ErroHttp(400, 'Foto grande demais. Reduza a imagem (máximo 2 MB).');
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        const v = await visitaDaObra(c, empresaId, obra.id, req.params.id);
        const total = await c.query('SELECT count(*)::int AS n FROM obra_visita_fotos WHERE visita_id = $1', [v.id]);
        if (Number(total.rows[0].n) >= LIMITE_FOTOS_VISITA) throw new ErroHttp(409, `Limite de ${LIMITE_FOTOS_VISITA} fotos por visita.`);
        const nova = await c.query(
          `INSERT INTO obra_visita_fotos (visita_id, ordem, legenda, tipo, conteudo)
           VALUES ($1, (SELECT coalesce(max(ordem), -1) + 1 FROM obra_visita_fotos WHERE visita_id = $1), $2, $3, $4) RETURNING id`,
          [v.id, d.legenda, d.tipo, bytes],
        );
        await reconciliarAssinaturas(c, v.id);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'obra_visita_fotos', entidadeId: nova.rows[0].id, depois: { visita: v.id } });
        return nova.rows[0].id as string;
      });
      reply.code(201);
      return { id };
    });

    app.get<{ Params: { obraId: string; id: string; fotoId: string } }>('/obras/:obraId/visitas/:id/fotos/:fotoId', async (req, reply) => {
      const empresaId = empresaDo(req);
      const obra = await obraDeVisita(banco, empresaId, req.params.obraId, req.usuario);
      const v = await visitaDaObra(banco, empresaId, obra.id, req.params.id);
      const r = await banco.query('SELECT tipo, conteudo FROM obra_visita_fotos WHERE id = $1 AND visita_id = $2', [req.params.fotoId, v.id]);
      if (!r.rowCount) throw naoEncontrado('Foto');
      reply.header('Content-Type', r.rows[0].tipo).header('Cache-Control', 'private, max-age=86400');
      return reply.send(r.rows[0].conteudo);
    });

    const corpoPutObrasVisitasFotos = z.object({ legenda: texto(200) });
    app.put<{ Params: { obraId: string; id: string; fotoId: string } }>('/obras/:obraId/visitas/:id/fotos/:fotoId', { schema: { body: corpoPutObrasVisitasFotos } }, async (req) => {
      const empresaId = empresaDo(req);
      const d = corpoPutObrasVisitasFotos.parse(req.body ?? {});
      await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        const v = await visitaDaObra(c, empresaId, obra.id, req.params.id);
        const r = await c.query('UPDATE obra_visita_fotos SET legenda = $3 WHERE id = $1 AND visita_id = $2 RETURNING id', [req.params.fotoId, v.id, d.legenda]);
        if (!r.rowCount) throw naoEncontrado('Foto');
      });
      return { ok: true };
    });

    app.delete<{ Params: { obraId: string; id: string; fotoId: string } }>('/obras/:obraId/visitas/:id/fotos/:fotoId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDeVisita(c, empresaId, req.params.obraId, req.usuario);
        const v = await visitaDaObra(c, empresaId, obra.id, req.params.id);
        const r = await c.query('DELETE FROM obra_visita_fotos WHERE id = $1 AND visita_id = $2 RETURNING id', [req.params.fotoId, v.id]);
        if (!r.rowCount) throw naoEncontrado('Foto');
        await reconciliarAssinaturas(c, v.id);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'obra_visita_fotos', entidadeId: req.params.fotoId, antes: { visita: v.id } });
      });
      return { ok: true };
    });
  };
}
