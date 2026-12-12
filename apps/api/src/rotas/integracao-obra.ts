// Integração com o Agrega Incorporadoras: chave de acompanhamento por obra (somente leitura) e o resumo que ela libera.
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Banco } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp, naoEncontrado, semPermissao } from '../lib/erros.ts';
import { dadosDoAcompanhamento } from '../lib/acompanhamento-dados.ts';
import { montarResumoObra } from '../lib/resumo-obra.ts';
import { empresaDo, exigir } from '../sessao.ts';

const PREFIXO_CHAVE = 'agr_obra_';
const hash = (chave: string) => createHash('sha256').update(chave).digest('hex');
const FORMATO = /^agr_obra_[A-Za-z0-9_-]{32}$/;

/** Gestão da chave pelo usuário da empresa (dono e gestor). Prefixo /api/eng. */
export function rotasChaveObra(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('preHandler', exigir(banco, 'dono', 'gestor'));
    // No módulo de engenharia o guarda passa quem tem o módulo; a chave abre dados da obra, então só quem administra a empresa.
    app.addHook('preHandler', async (req) => {
      if (!req.usuario?.administrador) throw semPermissao();
    });

    async function obraDaEmpresa(empresaId: string, id: string) {
      const o = (await banco.query('SELECT id, nome FROM obras WHERE id = $1 AND empresa_id = $2', [id, empresaId])).rows[0];
      if (!o) throw naoEncontrado('Obra');
      return o;
    }
    const estado = async (obraId: string) => {
      const c = (await banco.query('SELECT prefixo, criada_em, ultimo_uso_em FROM obra_chaves_acompanhamento WHERE obra_id = $1 AND revogada_em IS NULL', [obraId])).rows[0];
      return c ? { ativa: true, prefixo: c.prefixo as string, criadaEm: new Date(c.criada_em).toISOString(), ultimoUsoEm: c.ultimo_uso_em ? new Date(c.ultimo_uso_em).toISOString() : null } : { ativa: false };
    };

    app.get<{ Params: { id: string } }>('/obras/:id/chave-acompanhamento', async (req) => {
      await obraDaEmpresa(empresaDo(req), req.params.id);
      return estado(req.params.id);
    });

    // Gera uma chave nova (revoga a anterior). A chave completa só aparece nesta resposta.
    app.post<{ Params: { id: string } }>('/obras/:id/chave-acompanhamento', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(empresaId, req.params.id);
      const chave = PREFIXO_CHAVE + randomBytes(24).toString('base64url');
      await emTransacao(banco, async (c) => {
        await c.query('UPDATE obra_chaves_acompanhamento SET revogada_em = now() WHERE obra_id = $1 AND revogada_em IS NULL', [req.params.id]);
        const id = (await c.query(
          `INSERT INTO obra_chaves_acompanhamento (empresa_id, obra_id, chave_hash, prefixo, criada_por_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [empresaId, req.params.id, hash(chave), chave.slice(0, PREFIXO_CHAVE.length + 4), req.usuario!.id],
        )).rows[0].id;
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'obra_chaves_acompanhamento', entidadeId: id, depois: { obraId: req.params.id } });
      });
      return { chave, ...(await estado(req.params.id)) };
    });

    app.delete<{ Params: { id: string } }>('/obras/:id/chave-acompanhamento', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(empresaId, req.params.id);
      const r = await banco.query('UPDATE obra_chaves_acompanhamento SET revogada_em = now() WHERE obra_id = $1 AND revogada_em IS NULL RETURNING id', [req.params.id]);
      for (const l of r.rows) await auditar(banco, { empresaId, usuarioId: req.usuario!.id, acao: 'revogar', entidade: 'obra_chaves_acompanhamento', entidadeId: l.id });
      return { ativa: false };
    });
  };
}

/** Leitura pelo Incorporadoras: só a chave (Authorization: Bearer agr_obra_…). Prefixo /api/integracoes. */
export function rotasResumoObra(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.get('/incorporadoras/obra', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const cab = req.headers.authorization ?? '';
      const chave = cab.startsWith('Bearer ') ? cab.slice(7).trim() : '';
      // Mesma resposta para chave ausente, malformada, desconhecida ou revogada.
      const invalida = () => new ErroHttp(401, 'Chave de acompanhamento inválida ou revogada.');
      if (!FORMATO.test(chave)) throw invalida();
      const k = (await banco.query(
        `SELECT k.id, k.obra_id, o.id AS oid, o.nome, o.cidade, o.uf, o.centro_custo_id, o.empresa_id, o.ativo AS obra_ativa, e.ativo AS empresa_ativa
           FROM obra_chaves_acompanhamento k JOIN obras o ON o.id = k.obra_id JOIN empresas e ON e.id = k.empresa_id
          WHERE k.chave_hash = $1 AND k.revogada_em IS NULL`,
        [hash(chave)],
      )).rows[0];
      if (!k || !k.empresa_ativa) throw invalida();
      await banco.query('UPDATE obra_chaves_acompanhamento SET ultimo_uso_em = now() WHERE id = $1', [k.id]);
      const d = await dadosDoAcompanhamento(banco, { id: k.oid, centro_custo_id: k.centro_custo_id, empresa_id: k.empresa_id });
      return montarResumoObra({ id: k.oid, nome: k.nome, cidade: k.cidade, uf: k.uf }, d, new Date().toISOString().slice(0, 10));
    });
  };
}
