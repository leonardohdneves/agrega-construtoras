// Rotas chamadas só pelo Agrega Conta (chave x-app-key): listar empresas e criar a empresa do cliente com o responsável.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Banco } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp } from '../lib/erros.ts';
import { contratoComBase } from '../lib/modulos.ts';
import { PACOTES, NOMES_PACOTE } from '../lib/pacotes.ts';
import { MODULOS, NOMES_MODULO } from '../lib/modulos.ts';
import { esquemaContrato } from '../esquemas.ts';
import { empresaPublica } from '../formatos.ts';
import { aplicarContratoEmpresa } from './admin.ts';
import { chaveDoContaConfere, hashDoContaParaErp } from '../lib/conta.ts';
import { aplicarPlanoPadrao } from './financeiro.ts';
import { criarEntrada } from '../lib/entrada-conta.ts';
import { configEmail, emailBoasVindas, enviarEmSegundoPlano } from '../lib/email.ts';

const corpo = z.object({
  nome: z.string().trim().min(2).max(160),
  cnpj: z.string().transform((s) => s.replace(/\D/g, '')).refine((s) => s.length === 14, 'CNPJ inválido'),
  adminEmail: z.string().trim().toLowerCase().email(),
  adminNome: z.string().trim().max(120).optional().default(''),
  senhaHash: z.string().optional(),
  usuarios: z.number().int().min(1).max(10000).optional(),
});

export function rotasConta(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('onRequest', async (req) => {
      if (!chaveDoContaConfere(req.headers['x-app-key'])) throw new ErroHttp(401, 'Chave inválida.');
    });

    app.get<{ Querystring: { detalhe?: string } }>('/empresas', async (req) => {
      if (req.query.detalhe) {
        // Cadastro completo, só leitura, para o Conta importar as empresas (CNPJ, contato, dono e usuários ativos).
        const d = await banco.query(
          `SELECT e.id, e.razao_social AS nome, e.cnpj, e.email, e.cidade, e.ativo,
                  (SELECT u.email FROM usuarios u WHERE u.empresa_id = e.id AND u.perfil = 'dono' AND u.excluido_em IS NULL AND NOT u.suporte_agrega ORDER BY u.criado_em LIMIT 1) AS "donoEmail",
                  (SELECT u.nome FROM usuarios u WHERE u.empresa_id = e.id AND u.perfil = 'dono' AND u.excluido_em IS NULL AND NOT u.suporte_agrega ORDER BY u.criado_em LIMIT 1) AS "donoNome",
                  (SELECT count(*)::int FROM usuarios u WHERE u.empresa_id = e.id AND u.ativo AND u.excluido_em IS NULL AND NOT u.suporte_agrega) AS usuarios
             FROM empresas e WHERE e.excluido_em IS NULL AND NOT e.ambiente_teste ORDER BY e.razao_social`,
        );
        return d.rows;
      }
      const r = await banco.query('SELECT id, razao_social AS nome FROM empresas WHERE excluido_em IS NULL AND NOT ambiente_teste ORDER BY razao_social');
      return r.rows;
    });

    // O Conta define o contrato (pacote, módulos, recursos, limites). Mesmo esquema e mesma gravação da tela de contrato do ERP.
    app.get('/catalogo', async () => ({
      pacotes: Object.entries(PACOTES).map(([id, p]) => ({ id, nome: NOMES_PACOTE[id as keyof typeof NOMES_PACOTE], modulos: p.modulos, limiteObras: p.limiteObras, limiteUsuarios: p.limiteUsuarios })).concat([{ id: 'personalizado', nome: NOMES_PACOTE.personalizado, modulos: [], limiteObras: null, limiteUsuarios: null }]),
      modulos: MODULOS.filter((m) => m !== 'configuracoes').map((id) => ({ id, nome: NOMES_MODULO[id] })),
      recursos: ['canteiro_horizontal', 'canteiro_vertical', 'centrais'],
    }));
    const idOk = (ref: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
    // Entrada direta pelo Conta: devolve o caminho de uso único (60 segundos) que o navegador abre no ERP.
    const corpoEntrar = z.object({ ref: z.string(), como: z.enum(['suporte', 'dono']), email: z.string().trim().toLowerCase().email().optional() });
    app.post('/entrar', async (req) => {
      const d = corpoEntrar.parse(req.body);
      if (!idOk(d.ref)) throw new ErroHttp(404, 'Empresa não encontrada.');
      const codigo = await criarEntrada(banco, d.ref, d.como, d.email);
      return { caminho: `/api/auth/conta?c=${codigo}` };
    });
    app.get<{ Params: { ref: string } }>('/empresas/:ref/contrato', async (req) => {
      if (!idOk(req.params.ref)) throw new ErroHttp(404, 'Empresa não encontrada.');
      const e = (await banco.query('SELECT * FROM empresas WHERE id = $1 AND excluido_em IS NULL AND NOT ambiente_teste', [req.params.ref])).rows[0];
      if (!e) throw new ErroHttp(404, 'Empresa não encontrada.');
      const c = empresaPublica(e).contrato; // só o que o esquema de gravação aceita de volta (sem teste, sem módulo base)
      return { pacote: c.pacote, modulos: c.modulos.filter((m: string) => m !== 'configuracoes'), recursos: c.recursos, limiteObras: c.limiteObras, limiteUsuarios: c.limiteUsuarios };
    });
    app.put<{ Params: { ref: string } }>('/empresas/:ref/contrato', async (req) => {
      if (!idOk(req.params.ref)) throw new ErroHttp(404, 'Empresa não encontrada.');
      const d = esquemaContrato.parse(req.body);
      await aplicarContratoEmpresa(banco, req.params.ref, d, null);
      return { ok: true };
    });

    app.post('/criar-empresa', async (req, reply) => {
      const d = corpo.parse(req.body);
      const hash = d.senhaHash ? hashDoContaParaErp(d.senhaHash) : null;
      if (!hash) throw new ErroHttp(400, 'Envie a senha do cadastro em formato válido (senhaHash).');
      const ja = (await banco.query('SELECT id FROM empresas WHERE cnpj = $1', [d.cnpj])).rows[0];
      if (ja) throw new ErroHttp(409, 'Já existe uma empresa com este CNPJ no ERP.');
      const emUso = (await banco.query('SELECT 1 FROM usuarios WHERE lower(email) = $1 AND excluido_em IS NULL', [d.adminEmail])).rows[0];
      if (emUso) throw new ErroHttp(409, 'Este e-mail já tem usuário no ERP.');
      const id = await emTransacao(banco, async (c) => {
        const e = (
          await c.query(
            `INSERT INTO empresas (razao_social, cnpj, regime_tributario, aliquotas_dre, email, contrato_pacote, modulos_contratados, limite_obras, limite_usuarios, contrato_obrigatorio)
             VALUES ($1, $2, 'simples', '{}'::jsonb, $3, 'essencial', $4, $5, $6, true) RETURNING id`,
            [d.nome, d.cnpj, d.adminEmail, contratoComBase(PACOTES.essencial.modulos), PACOTES.essencial.limiteObras, d.usuarios ?? PACOTES.essencial.limiteUsuarios],
          )
        ).rows[0];
        const dono = (
          await c.query(
            `INSERT INTO usuarios (empresa_id, nome, email, senha_hash, perfil, senha_provisoria) VALUES ($1, $2, $3, $4, 'dono', false) RETURNING id`,
            [e.id, d.adminNome || d.nome, d.adminEmail, hash],
          )
        ).rows[0];
        await aplicarPlanoPadrao(c, e.id);
        await auditar(c, { empresaId: e.id, usuarioId: dono.id, acao: 'criar', entidade: 'empresas', entidadeId: e.id, depois: { origem: 'agrega-conta', razaoSocial: d.nome } });
        return e.id as string;
      });
      // Cadastro da empresa concluído: o dono recebe as boas-vindas assinadas pelo CEO. Os demais usuários entram por convite (Equipe Agrega).
      const cfg = configEmail();
      if (cfg.ativo) enviarEmSegundoPlano(emailBoasVindas({ nome: d.adminNome || d.nome, email: d.adminEmail, empresa: d.nome }, cfg), cfg);
      reply.code(201);
      return { id, nome: d.nome, acessoDireto: true };
    });
  };
}
