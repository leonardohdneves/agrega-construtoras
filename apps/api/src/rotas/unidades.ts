// Engenharia · Unidades: cadastro que alimenta as listas de unidade do sistema. Todos os perfis consultam; dono, gestor e
// orçamentista cadastram. Unidade em uso não é excluída (só inativada); mudar a sigla atualiza os insumos próprios e das obras.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { emTransacao, type Banco, type Cliente } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp, naoEncontrado, semPermissao } from '../lib/erros.ts';
import { empresaDo, exigir } from '../sessao.ts';
import { unidadeCanonica } from '../lib/unidades-insumo.ts';

const PADRAO: [string, string][] = [
  ['un', 'Unidade'], ['m', 'Metro'], ['m²', 'Metro quadrado'], ['m³', 'Metro cúbico'], ['kg', 'Quilograma'], ['t', 'Tonelada'],
  ['L', 'Litro'], ['saco', 'Saco'], ['Barra', 'Barra'], ['h', 'Hora'], ['dia', 'Dia'], ['mês', 'Mês'], ['cj', 'Conjunto'],
  ['vb', 'Verba'], ['par', 'Par'], ['rolo', 'Rolo'], ['caixa', 'Caixa'], ['lata', 'Lata'], ['gl', 'Galão'],
];

/** Onde a sigla aparece hoje nos itens da empresa. */
const SQL_EM_USO = `
  SELECT o.unidade FROM obra_itens o JOIN obras ob ON ob.id = o.obra_id WHERE ob.empresa_id = $1
  UNION ALL SELECT u.unidade FROM obra_insumo_unidades u JOIN obra_itens o ON o.id = u.obra_item_id JOIN obras ob ON ob.id = o.obra_id WHERE ob.empresa_id = $1
  UNION ALL SELECT r.unidade FROM ref_itens r JOIN ref_tabelas t ON t.id = r.tabela_id WHERE t.empresa_id = $1
  UNION ALL SELECT u.unidade FROM ref_insumo_unidades u JOIN ref_itens r ON r.id = u.item_id JOIN ref_tabelas t ON t.id = r.tabela_id WHERE t.empresa_id = $1`;

async function usos(c: Cliente, empresaId: string): Promise<Map<string, { texto: string; quantos: number }>> {
  const r = await c.query(`SELECT btrim(unidade) AS unidade, count(*)::int AS n FROM (${SQL_EM_USO}) x WHERE btrim(coalesce(unidade, '')) <> '' GROUP BY 1 ORDER BY 2 DESC`, [empresaId]);
  return new Map(r.rows.map((x) => [x.unidade as string, { texto: x.unidade as string, quantos: x.n as number }]));
}

/** Primeira consulta da empresa: nasce com as unidades comuns e as já usadas (grafias iguais viram apelidos). */
async function semear(banco: Banco, empresaId: string) {
  if ((await banco.query('SELECT 1 FROM unidades WHERE empresa_id = $1 LIMIT 1', [empresaId])).rowCount) return;
  await emTransacao(banco, async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`unidades:${empresaId}`]);
    if ((await c.query('SELECT 1 FROM unidades WHERE empresa_id = $1 LIMIT 1', [empresaId])).rowCount) return;
    const mapa = new Map<string, { sigla: string; nome: string; apelidos: Set<string> }>();
    for (const [sigla, nome] of PADRAO) mapa.set(unidadeCanonica(sigla), { sigla, nome, apelidos: new Set() });
    for (const { texto } of (await usos(c, empresaId)).values()) {
      if (texto.length > 20) continue;
      const chave = unidadeCanonica(texto);
      const u = mapa.get(chave);
      if (!u) mapa.set(chave, { sigla: texto, nome: '', apelidos: new Set() });
      else if (texto.toLowerCase() !== u.sigla.toLowerCase()) u.apelidos.add(texto.toLowerCase());
    }
    for (const u of mapa.values()) {
      await c.query('INSERT INTO unidades (empresa_id, sigla, nome, apelidos) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [empresaId, u.sigla, u.nome, [...u.apelidos]]);
    }
  });
}

const grafias = (u: { sigla: string; apelidos: string[] }) => new Set([u.sigla, ...u.apelidos].map((x) => x.trim().toLowerCase()));

export function rotasUnidades(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('preHandler', exigir(banco));
    const podeCadastrar = (req: FastifyRequest) => {
      if (![req.usuario!.perfil, req.usuario!.perfilSecundario].some((p) => p === 'dono' || p === 'gestor' || p === 'orcamentista')) throw semPermissao();
    };

    app.get('/unidades', async (req) => {
      const empresaId = empresaDo(req);
      await semear(banco, empresaId);
      const lista = (await banco.query('SELECT id, sigla, nome, apelidos, ativo FROM unidades WHERE empresa_id = $1 ORDER BY lower(sigla)', [empresaId])).rows;
      const uso = await usos(banco, empresaId);
      const conhecidas = new Set<string>();
      const unidades = lista.map((u) => {
        const g = grafias(u as { sigla: string; apelidos: string[] });
        let quantos = 0;
        for (const x of uso.values()) {
          if (g.has(x.texto.toLowerCase())) {
            quantos += x.quantos;
            conhecidas.add(x.texto);
          }
        }
        return { id: u.id as string, sigla: u.sigla as string, nome: u.nome as string, apelidos: u.apelidos as string[], ativo: u.ativo as boolean, usos: quantos };
      });
      // Grafias usadas em itens (importações, tabelas SINAPI) que ainda não estão no cadastro.
      const semCadastro = [...uso.values()].filter((x) => !conhecidas.has(x.texto)).map((x) => ({ sigla: x.texto, usos: x.quantos })).slice(0, 100);
      return { unidades, semCadastro };
    });

    const corpo = z.object({
      sigla: z.string().trim().min(1, 'Informe a sigla.').max(20),
      nome: z.string().trim().max(60).default(''),
      apelidos: z.array(z.string().trim().min(1).max(20)).max(20).default([]),
      ativo: z.boolean().default(true),
    });

    async function conferirRepetida(c: Cliente, empresaId: string, sigla: string, apelidos: string[], id: string | null) {
      const novas = grafias({ sigla, apelidos });
      const outras = (await c.query('SELECT sigla, apelidos FROM unidades WHERE empresa_id = $1 AND ($2::uuid IS NULL OR id <> $2)', [empresaId, id])).rows;
      const repetida = outras.find((o) => [...grafias(o as { sigla: string; apelidos: string[] })].some((g) => novas.has(g)));
      if (repetida) throw new ErroHttp(409, `Já existe a unidade "${repetida.sigla}" com essa sigla ou apelido.`);
    }

    app.post('/unidades', { schema: { body: corpo } }, async (req, reply) => {
      podeCadastrar(req);
      const d = corpo.parse(req.body);
      const empresaId = empresaDo(req);
      await semear(banco, empresaId);
      const id = await emTransacao(banco, async (c) => {
        await conferirRepetida(c, empresaId, d.sigla, d.apelidos, null);
        const novo = (await c.query('INSERT INTO unidades (empresa_id, sigla, nome, apelidos, ativo) VALUES ($1, $2, $3, $4, $5) RETURNING id', [empresaId, d.sigla, d.nome, d.apelidos, d.ativo])).rows[0];
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'unidades', entidadeId: novo.id, depois: d });
        return novo.id as string;
      });
      reply.code(201);
      return { id };
    });

    const buscar = async (c: Cliente, empresaId: string, id: string) => {
      const u = /^[0-9a-f-]{36}$/i.test(id) ? (await c.query('SELECT * FROM unidades WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [id, empresaId])).rows[0] : null;
      if (!u) throw naoEncontrado('Unidade');
      return u as { id: string; sigla: string; apelidos: string[] };
    };

    app.put<{ Params: { id: string } }>('/unidades/:id', { schema: { body: corpo } }, async (req) => {
      podeCadastrar(req);
      const d = corpo.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const atual = await buscar(c, empresaId, req.params.id);
        await conferirRepetida(c, empresaId, d.sigla, d.apelidos, atual.id);
        await c.query('UPDATE unidades SET sigla = $2, nome = $3, apelidos = $4, ativo = $5 WHERE id = $1', [atual.id, d.sigla, d.nome, d.apelidos, d.ativo]);
        // Sigla nova: atualiza os itens das obras e das tabelas próprias (SINAPI não muda). Quantidades e preços ficam.
        if (d.sigla !== atual.sigla) {
          const p = [empresaId, atual.sigla.trim().toLowerCase(), d.sigla];
          await c.query('UPDATE obra_itens o SET unidade = $3 FROM obras ob WHERE ob.id = o.obra_id AND ob.empresa_id = $1 AND lower(btrim(o.unidade)) = $2', p);
          await c.query('UPDATE obra_insumo_unidades u SET unidade = $3 FROM obra_itens o JOIN obras ob ON ob.id = o.obra_id WHERE o.id = u.obra_item_id AND ob.empresa_id = $1 AND lower(btrim(u.unidade)) = $2', p);
          await c.query(`UPDATE ref_itens r SET unidade = $3 FROM ref_tabelas t WHERE t.id = r.tabela_id AND t.empresa_id = $1 AND t.fonte = 'proprio' AND lower(btrim(r.unidade)) = $2`, p);
          await c.query(`UPDATE ref_insumo_unidades u SET unidade = $3 FROM ref_itens r JOIN ref_tabelas t ON t.id = r.tabela_id WHERE r.id = u.item_id AND t.empresa_id = $1 AND t.fonte = 'proprio' AND lower(btrim(u.unidade)) = $2`, p);
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'unidades', entidadeId: atual.id, antes: { sigla: atual.sigla }, depois: d });
      });
      return { ok: true };
    });

    app.delete<{ Params: { id: string } }>('/unidades/:id', async (req) => {
      podeCadastrar(req);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const atual = await buscar(c, empresaId, req.params.id);
        const g = grafias(atual);
        if ([...(await usos(c, empresaId)).values()].some((x) => g.has(x.texto.toLowerCase())))
          throw new ErroHttp(409, `A unidade "${atual.sigla}" está em uso. Em vez de excluir, inative.`);
        await c.query('DELETE FROM unidades WHERE id = $1', [atual.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'unidades', entidadeId: atual.id, antes: { sigla: atual.sigla } });
      });
      return { ok: true };
    });
  };
}
