// Entrada direta pelo Agrega Conta. O Conta pede um código (com a chave x-app-key), manda o navegador para
// /api/auth/conta?c=CODIGO e aqui o código vira a sessão. O código vale uma vez só, por 60 segundos, e só o hash dele fica guardado.
//   como = 'suporte': entra como "Suporte Agrega", um dono escondido da empresa, criado na primeira vez. Ele não aparece nas listas,
//                     não conta no limite de usuários e não entra por senha. O que ele fizer fica no histórico em nome dele.
//   como = 'dono':    entra como o dono da empresa (o do e-mail informado, se for dono; se não, o dono mais antigo).
import { createHash, randomBytes } from 'node:crypto';
import type { Banco } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp } from './erros.ts';

export const VALIDADE_CODIGO_SEGUNDOS = 60;
/** Código do botão "Derrubar o outro acesso e entrar": a pessoa ainda vai ler a página. */
export const VALIDADE_DERRUBAR_SEGUNDOS = 5 * 60;
export const NOME_SUPORTE = 'Suporte Agrega';
/** Senha que nunca confere (o formato do hash é outro): o Suporte só entra pelo Conta. */
const SENHA_IMPOSSIVEL = '!';

export const hashCodigo = (codigo: string) => createHash('sha256').update(codigo).digest('hex');
export const emailSuporte = (empresaId: string) => `suporte+${empresaId}@agregaerp.com.br`;

/** Usuário com quem a entrada acontece; cria o Suporte Agrega da empresa se ainda não existir. */
async function usuarioDaEntrada(banco: Banco, empresaId: string, como: 'suporte' | 'dono', email?: string): Promise<string> {
  if (como === 'dono') {
    const u = (
      await banco.query(
        `SELECT id FROM usuarios
          WHERE empresa_id = $1 AND perfil = 'dono' AND ativo AND excluido_em IS NULL AND NOT suporte_agrega
          ORDER BY (lower(email) = lower(coalesce($2, ''))) DESC, criado_em LIMIT 1`,
        [empresaId, email ?? null],
      )
    ).rows[0];
    if (!u) throw new ErroHttp(404, 'A empresa não tem um dono ativo no Agrega ERP.');
    return u.id;
  }
  return emTransacao(banco, async (c) => {
    const achado = (await c.query('SELECT id, ativo, excluido_em FROM usuarios WHERE empresa_id = $1 AND suporte_agrega ORDER BY criado_em LIMIT 1 FOR UPDATE', [empresaId])).rows[0];
    if (achado) {
      if (!achado.ativo || achado.excluido_em) await c.query("UPDATE usuarios SET ativo = true, excluido_em = NULL, perfil = 'dono' WHERE id = $1", [achado.id]);
      return achado.id as string;
    }
    const novo = (
      await c.query(
        `INSERT INTO usuarios (empresa_id, nome, email, senha_hash, perfil, suporte_agrega) VALUES ($1, $2, $3, $4, 'dono', true) RETURNING id`,
        [empresaId, NOME_SUPORTE, emailSuporte(empresaId), SENHA_IMPOSSIVEL],
      )
    ).rows[0].id as string;
    await auditar(c, { empresaId, usuarioId: null, acao: 'criar', entidade: 'usuario_suporte_agrega', entidadeId: novo, depois: { nome: NOME_SUPORTE } });
    return novo;
  });
}

type Entrada = { usuarioId: string; empresaId: string; como: string };

/** Gera o código de entrada. Devolve o código em claro (só vai para o Conta, nunca é guardado). */
export async function criarEntrada(banco: Banco, empresaId: string, como: 'suporte' | 'dono', email?: string): Promise<string> {
  const e = (await banco.query('SELECT ativo FROM empresas WHERE id = $1 AND excluido_em IS NULL AND NOT ambiente_teste', [empresaId])).rows[0];
  if (!e) throw new ErroHttp(404, 'Empresa não encontrada.');
  if (!e.ativo) throw new ErroHttp(403, 'O acesso desta empresa está suspenso no Agrega ERP.');
  const usuarioId = await usuarioDaEntrada(banco, empresaId, como, email);
  await banco.query("DELETE FROM entradas_conta WHERE criado_em < now() - interval '1 day'");
  return gravarCodigo(banco, { usuarioId, empresaId, como }, VALIDADE_CODIGO_SEGUNDOS);
}

/** Código novo para quem acabou de usar o seu e foi barrado por login em uso: mesma pessoa, empresa e tipo, também de uso único. */
export const criarEntradaDeNovo = (banco: Banco, e: Entrada): Promise<string> => gravarCodigo(banco, e, VALIDADE_DERRUBAR_SEGUNDOS);

async function gravarCodigo(banco: Banco, e: Entrada, segundos: number): Promise<string> {
  const codigo = randomBytes(32).toString('base64url');
  await banco.query(
    `INSERT INTO entradas_conta (codigo_hash, usuario_id, empresa_id, como, expira_em) VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
    [hashCodigo(codigo), e.usuarioId, e.empresaId, e.como, segundos],
  );
  return codigo;
}

/** Troca o código pelo usuário (uma vez só, dentro da validade). Devolve null se não vale. */
export async function consumirEntrada(banco: Banco, codigo: string): Promise<Entrada | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(codigo)) return null;
  const r = (
    await banco.query(
      `UPDATE entradas_conta SET usado_em = now() WHERE codigo_hash = $1 AND usado_em IS NULL AND expira_em > now()
       RETURNING usuario_id, empresa_id, como`,
      [hashCodigo(codigo)],
    )
  ).rows[0];
  return r ? { usuarioId: r.usuario_id, empresaId: r.empresa_id, como: r.como } : null;
}
