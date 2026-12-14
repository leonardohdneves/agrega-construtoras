// Relatório da visita aberto pelo cliente, pelo link recebido por e-mail. Sem login: o token identifica a visita,
// vale 90 dias e mostra só o relatório (texto, fotos e assinaturas).
import type { FastifyInstance } from 'fastify';
import type { Banco } from '../db.ts';
import { ErroHttp, naoEncontrado } from '../lib/erros.ts';
import { clienteDaObra } from './acompanhamento.ts';

const TOKEN = /^[A-Za-z0-9_-]{20,80}$/;

async function visitaDoRelatorio(banco: Banco, token: string) {
  if (!TOKEN.test(token)) throw naoEncontrado('Relatório');
  const r = await banco.query(
    `SELECT v.id, v.empresa_id, v.numero, v.data::text AS data, v.responsavel, v.observacoes, v.relatorio_token_expira,
            o.id AS obra_id, o.codigo AS obra_codigo, o.nome AS obra_nome, o.endereco, o.cidade, o.uf, o.responsavel AS obra_responsavel,
            e.razao_social, e.nome_fantasia, e.cnpj, e.cor_primaria, e.cor_secundaria, e.telefone, e.email,
            (e.logo IS NOT NULL) AS tem_logo
       FROM obra_visitas v JOIN obras o ON o.id = v.obra_id JOIN empresas e ON e.id = v.empresa_id
      WHERE v.relatorio_token = $1`,
    [token],
  );
  if (!r.rowCount) throw naoEncontrado('Relatório');
  const v = r.rows[0];
  if (new Date(v.relatorio_token_expira) < new Date()) throw new ErroHttp(410, 'Este link expirou. Peça um novo envio à construtora.');
  return v;
}

export function rotasRelatorioVisitaPublico(banco: Banco) {
  return async function (app: FastifyInstance) {
    const limite = { config: { rateLimit: { max: 60, timeWindow: '10 minutes' } } };

    app.get<{ Params: { token: string } }>('/:token', limite, async (req, reply) => {
      const v = await visitaDoRelatorio(banco, req.params.token);
      const fotos = await banco.query('SELECT id, legenda FROM obra_visita_fotos WHERE visita_id = $1 ORDER BY ordem, id', [v.id]);
      const assinaturas = await banco.query('SELECT papel, nome, imagem, codigo, assinado_em FROM visita_assinaturas WHERE visita_id = $1', [v.id]);
      const cliente = await clienteDaObra(banco, v.empresa_id, v.obra_id);
      reply.header('Cache-Control', 'private, no-store');
      return {
        empresa: {
          razaoSocial: v.razao_social, nomeFantasia: v.nome_fantasia, cnpj: v.cnpj, corPrimaria: v.cor_primaria, corSecundaria: v.cor_secundaria,
          telefone: v.telefone, email: v.email, temLogo: v.tem_logo,
        },
        obra: { cliente: cliente?.nome ?? null, codigo: v.obra_codigo, nome: v.obra_nome, endereco: v.endereco, cidade: v.cidade, uf: v.uf, responsavel: v.obra_responsavel },
        visita: { numero: v.numero, data: v.data, responsavel: v.responsavel, observacoes: v.observacoes, fotos: fotos.rows, assinaturas: assinaturas.rows },
      };
    });

    app.get<{ Params: { token: string; fotoId: string } }>('/:token/fotos/:fotoId', limite, async (req, reply) => {
      const v = await visitaDoRelatorio(banco, req.params.token);
      const r = await banco.query('SELECT tipo, conteudo FROM obra_visita_fotos WHERE id::text = $1 AND visita_id = $2', [req.params.fotoId, v.id]);
      if (!r.rowCount) throw naoEncontrado('Foto');
      reply.header('Content-Type', r.rows[0].tipo).header('Cache-Control', 'private, max-age=3600');
      return reply.send(r.rows[0].conteudo);
    });

    app.get<{ Params: { token: string } }>('/:token/logo', limite, async (req, reply) => {
      const v = await visitaDoRelatorio(banco, req.params.token);
      const r = (await banco.query('SELECT logo, logo_tipo FROM empresas WHERE id = $1', [v.empresa_id])).rows[0];
      if (!r?.logo) throw naoEncontrado('Logo');
      reply.header('Content-Type', r.logo_tipo).header('Cache-Control', 'private, max-age=3600');
      return reply.send(r.logo);
    });
  };
}
