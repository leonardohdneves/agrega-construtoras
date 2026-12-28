// Primeiro acesso do desenvolvedor: o e-mail de DEV_EMAIL vira dono da empresa de teste, e só dela, e cria a própria senha
// pelo link do convite. O link nasce na subida do servidor e só aparece no log dele; no banco fica só o hash.
// Reiniciar escreve outro link e não derruba o anterior. E-mail que já tem conta não ganha link e nada muda nele.
import { createHash, randomBytes } from 'node:crypto';
import type { Banco } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { criarEmpresaDeTeste, registrarNoTeste, TRAVA_TESTE } from '../rotas/ambiente-teste.ts';
import { empresaDeTeste } from './ambiente-teste.ts';
import { SENHA_PENDENTE } from './convite-usuario.ts';
import { configEmail } from './email.ts';

const DIAS = 14;
const NOME = 'Desenvolvedor';
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

/** Devolve o link, ou null quando não há o que criar. */
export async function primeiroAcessoDoDev(banco: Banco, emailDev: string | undefined, log = console.log): Promise<string | null> {
  const email = (emailDev ?? '').trim().toLowerCase();
  if (!email) return null;
  const link = await emTransacao(banco, async (c) => {
    await c.query(TRAVA_TESTE);
    const existente = await empresaDeTeste(c);
    let u = (await c.query('SELECT id, empresa_id, senha_hash FROM usuarios WHERE lower(email) = $1 AND excluido_em IS NULL', [email])).rows[0];
    if (u && (u.empresa_id !== existente?.id || u.senha_hash !== SENHA_PENDENTE)) return null;
    if (!u) {
      const e = existente ?? (await criarEmpresaDeTeste(c));
      u = (await c.query(`INSERT INTO usuarios (empresa_id, nome, email, senha_hash, perfil, administrador) VALUES ($1, $2, $3, $4, 'dono', true) RETURNING id`, [e.id, NOME, email, SENHA_PENDENTE])).rows[0];
      if (!existente) await registrarNoTeste(c, e.id, u.id, 'criar');
      await auditar(c, { empresaId: e.id, usuarioId: u.id, acao: 'criar', entidade: 'usuarios', entidadeId: u.id, item: NOME });
    }
    const token = randomBytes(32).toString('base64url');
    await c.query(`INSERT INTO convites_usuario (usuario_id, token_hash, expira_em) VALUES ($1, $2, now() + make_interval(days => $3))`, [u.id, sha(token), DIAS]);
    return `${configEmail().appUrl}/convite/${token}`;
  });
  log(link ? `[primeiro acesso] vale ${DIAS} dias: ${link}` : '[primeiro acesso] o e-mail de DEV_EMAIL já tem conta neste app: nenhum link criado.');
  return link;
}
