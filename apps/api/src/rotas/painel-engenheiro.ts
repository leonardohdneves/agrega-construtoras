// Painel do engenheiro de obra: o andamento do que ele mesmo pediu (insumos) e dos contratos que solicitou (solicitações
// de serviço e os contratos gerados delas, além dos contratos que ele cadastrou).
import type { FastifyInstance } from 'fastify';
import type { Banco } from '../db.ts';
import { empresaDo, exigir } from '../sessao.ts';

export function rotasPainelEngenheiro(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.get('/meu-resumo', { preHandler: exigir(banco, 'engenheiro_obra') }, async (req) => {
      const p = [empresaDo(req), req.usuario!.id];
      const solicitacoes = (
        await banco.query(
          `SELECT s.id, s.numero, s.tipo, s.status, s.data::text AS data, o.codigo AS obra,
                  (SELECT string_agg(si.descricao, ', ' ORDER BY si.descricao) FROM solicitacoes_itens si WHERE si.solicitacao_id = s.id) AS resumo
             FROM solicitacoes_compra s LEFT JOIN obras o ON o.id = s.obra_id
            WHERE s.empresa_id = $1 AND s.solicitante_id = $2
            ORDER BY s.numero DESC LIMIT 500`,
          p,
        )
      ).rows;
      const contratos = (
        await banco.query(
          `SELECT k.id, k.numero, k.status, k.objeto, k.solicitacao_id AS "solicitacaoId", coalesce(nullif(f.nome_fantasia, ''), f.razao_social) AS fornecedor
             FROM contratos k JOIN fornecedores f ON f.id = k.fornecedor_id
             LEFT JOIN solicitacoes_compra s ON s.id = k.solicitacao_id
            WHERE k.empresa_id = $1 AND (k.criado_por_id = $2 OR s.solicitante_id = $2)
            ORDER BY k.numero DESC LIMIT 300`,
          p,
        )
      ).rows;
      return { solicitacoes, contratos };
    });
  };
}
