// Predecessoras de cada serviço pelo planejamento, com a situação da OS de cada uma.
import type { Cliente } from '../db.ts';
import { cadeiaDePredecessoras, codigoOs, situacaoDaTarefa, type AtividadePlano, type PredecessoraTarefa } from './canteiro-kanban.ts';

/**
 * Predecessoras de cada tarefa da EAP, pelo planejamento (a atividade da tarefa e a cadeia de predecessoras dela),
 * com a situação da OS de cada predecessora. Chave: id do nó da EAP.
 */
export async function predecessorasPorTarefa(c: Cliente, obraId: string): Promise<Map<string, PredecessoraTarefa[]>> {
  const ativs = (await c.query('SELECT id, numero, descricao, eap_no_id, predecessora_id FROM obra_atividades WHERE obra_id = $1', [obraId])).rows;
  const atividades = new Map<string, AtividadePlano>(
    ativs.map((a) => [a.id as string, { id: a.id as string, numero: Number(a.numero), descricao: a.descricao as string, eapNoId: (a.eap_no_id as string | null) ?? null, predecessoraId: (a.predecessora_id as string | null) ?? null }]),
  );
  const situacoes = new Map<string, { naCentral: boolean; os: { numero: number; status: string } | null }>();
  const centrais = await c.query(
    `SELECT cs.eap_no_id,
            (SELECT json_build_object('numero', o.numero, 'status', o.status) FROM canteiro_frentes f JOIN canteiro_os o ON o.frente_id = f.id
              WHERE f.eap_no_id = cs.eap_no_id AND f.central = cs.tipo AND o.status <> 'cancelada' ORDER BY o.criado_em DESC LIMIT 1) AS os
       FROM canteiro_servicos cs WHERE cs.obra_id = $1 ORDER BY (cs.tipo = 'obra')`,
    [obraId],
  );
  for (const x of centrais.rows) situacoes.set(x.eap_no_id as string, { naCentral: true, os: x.os ? { numero: Number(x.os.numero), status: x.os.status as string } : null });
  const mapa = new Map<string, PredecessoraTarefa[]>();
  for (const a of atividades.values()) {
    if (!a.eapNoId) continue;
    const lista = mapa.get(a.eapNoId) ?? [];
    cadeiaDePredecessoras(a.id, atividades).forEach((p, i) => {
      if (lista.some((x) => x.atividade === p.numero)) return;
      const s = p.eapNoId ? situacoes.get(p.eapNoId) : undefined;
      lista.push({
        atividade: p.numero,
        descricao: p.descricao,
        eapNoId: p.eapNoId,
        nivel: i + 1,
        situacao: situacaoDaTarefa(!!s?.naCentral, s?.os ?? null),
        codigoOs: s?.os ? codigoOs(s.os.numero) : null,
      });
    });
    mapa.set(a.eapNoId, lista);
  }
  return mapa;
}
