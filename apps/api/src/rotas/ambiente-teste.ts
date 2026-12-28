// Ambiente de teste do administrador do sistema: criar (na primeira entrada), entrar, sair, desligar e ligar.
// Entrar marca só o acesso deste navegador. Daí em diante o guarda (sessao.ts) trata o login como dono da empresa de teste.
import type { FastifyInstance } from 'fastify';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { hashSid } from '../lib/acessos.ts';
import { empresaDeTeste, NOME_AMBIENTE_TESTE, type EmpresaDeTeste } from '../lib/ambiente-teste.ts';
import { ErroHttp, semPermissao } from '../lib/erros.ts';
import { MODULOS } from '../lib/modulos.ts';
import { RECURSOS_CANTEIRO } from '../lib/recursos.ts';
import { exigir } from '../sessao.ts';
import { aplicarPlanoPadrao } from './financeiro.ts';

/** CNPJ fictício, com dígitos válidos, só para o cadastro ficar completo. A tela de dados da empresa não deixa trocar. */
const CNPJ_FICTICIO = '99999999000191';

/** Duas primeiras entradas ao mesmo tempo: uma espera a outra, para a empresa ser criada uma vez só. */
export const TRAVA_TESTE = `SELECT pg_advisory_xact_lock(hashtext('ambiente_teste'))`;

export const registrarNoTeste = (c: Cliente, empresaId: string, usuarioId: string, acao: 'criar' | 'entrar' | 'sair' | 'ligar' | 'desligar') =>
  auditar(c, { empresaId, usuarioId, acao, entidade: 'ambiente_teste', entidadeId: empresaId, item: NOME_AMBIENTE_TESTE });

/** Cria a empresa de teste. Quem chama segura a trava TRAVA_TESTE e registra a criação. */
export async function criarEmpresaDeTeste(c: Cliente): Promise<EmpresaDeTeste> {
  const e = (
    await c.query(
      `INSERT INTO empresas (razao_social, nome_fantasia, cnpj, regime_tributario, aliquotas_dre, contrato_pacote, modulos_contratados,
                             recursos_contratados, limite_obras, limite_usuarios, contrato_obrigatorio, ambiente_teste)
       VALUES ($1, $1, $2, 'simples', '{}'::jsonb, 'personalizado', $3, $4, NULL, NULL, true, true) RETURNING id, ativo, modulos_contratados`,
      [NOME_AMBIENTE_TESTE, CNPJ_FICTICIO, [...MODULOS], [...RECURSOS_CANTEIRO]],
    )
  ).rows[0];
  await aplicarPlanoPadrao(c, e.id);
  return e;
}

export function rotasAmbienteTeste(banco: Banco) {
  return async function (app: FastifyInstance) {
    const admin = { preHandler: exigir(banco, 'admin_sistema') };

    app.get('/', admin, async () => {
      const e = await empresaDeTeste(banco);
      return { criado: !!e, ligado: e?.ativo ?? true };
    });

    app.post('/entrar', admin, async (req) => {
      const sid = req.sessao?.sid;
      if (!sid) throw new ErroHttp(400, 'Entre no ambiente de teste pelo navegador.');
      await emTransacao(banco, async (c) => {
        await c.query(TRAVA_TESTE);
        const existente = await empresaDeTeste(c);
        const e = existente ?? (await criarEmpresaDeTeste(c));
        if (!existente) await registrarNoTeste(c, e.id, req.usuario!.id, 'criar');
        if (!e.ativo) throw new ErroHttp(409, 'O ambiente de teste está desligado. Ligue para entrar.');
        await c.query('UPDATE acessos SET ambiente_teste = true WHERE sid_hash = $1 AND encerrado_em IS NULL', [hashSid(sid)]);
        await registrarNoTeste(c, e.id, req.usuario!.id, 'entrar');
      });
      return { ok: true };
    });

    // Sem perfil na guarda: dentro do teste o administrador do sistema responde como dono. Quem foi convidado para o teste não sai por aqui.
    app.post('/sair', { preHandler: exigir(banco) }, async (req) => {
      const u = req.usuario!;
      if (!u.adminSistema) throw semPermissao();
      if (!u.ambienteTeste) return { ok: true };
      await emTransacao(banco, async (c) => {
        await c.query('UPDATE acessos SET ambiente_teste = false WHERE sid_hash = $1', [hashSid(req.sessao!.sid!)]);
        await registrarNoTeste(c, u.empresaId!, u.id, 'sair');
      });
      return { ok: true };
    });

    for (const ligar of [true, false]) {
      app.post(ligar ? '/ligar' : '/desligar', admin, async (req) => {
        await emTransacao(banco, async (c) => {
          const e = await empresaDeTeste(c);
          if (!e) throw new ErroHttp(409, 'O ambiente de teste ainda não foi criado. Entre nele uma vez.');
          const mudou = await c.query('UPDATE empresas SET ativo = $2, atualizado_em = now() WHERE id = $1 AND ativo <> $2', [e.id, ligar]);
          if (!mudou.rowCount) return;
          if (!ligar) {
            await c.query(
              `UPDATE acessos SET encerrado_em = now(), motivo = 'teste_desligado', encerrado_por_id = $2
                WHERE encerrado_em IS NULL AND (ambiente_teste OR usuario_id IN (SELECT id FROM usuarios WHERE empresa_id = $1))`,
              [e.id, req.usuario!.id],
            );
          }
          await registrarNoTeste(c, e.id, req.usuario!.id, ligar ? 'ligar' : 'desligar');
        });
        return { ok: true, ligado: ligar };
      });
    }
  };
}
