// "Esqueci a senha": código de 6 dígitos por e-mail, válido por 15 minutos e uma única vez.
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { Banco } from '../db.ts';
import { emTransacao } from '../db.ts';
import { ErroHttp } from './erros.ts';
import { encerrarAcesso } from './acessos.ts';
import { configEmail, enviarEmSegundoPlano, montarHtml, montarTexto, type ConfigEmail, type Conteudo } from './email.ts';
import { gerarHashSenha } from './senha.ts';

const VALIDADE_MIN = 15;
const MAX_TENTATIVAS = 5;
const MAX_PEDIDOS_POR_HORA = 3;

const hashCodigo = (codigo: string) => createHash('sha256').update(codigo).digest('hex');

export function emailDeCodigoSenha(nome: string, codigo: string, cfg: ConfigEmail) {
  const c: Conteudo = {
    previa: `Seu código para redefinir a senha: ${codigo}`,
    titulo: 'Redefinir sua senha',
    paragrafos: [`Olá, ${nome.split(' ')[0] || 'tudo bem'}. Use o código abaixo para criar uma nova senha no Agrega.`],
    dados: [['Seu código', codigo], ['Validade', `${VALIDADE_MIN} minutos`], ['Uso', 'Uma única vez']],
    botao: { texto: 'Abrir a tela de redefinição', url: `${cfg.appUrl}/esqueci` },
    depois: ['Se você não pediu a troca, ignore este e-mail: sua senha continua a mesma. Nunca passe este código a ninguém.'],
    motivo: 'Você recebeu este e-mail porque alguém pediu a redefinição da senha desta conta.',
  };
  return { assunto: `${codigo} é o seu código de redefinição de senha`, texto: montarTexto(c, cfg), html: montarHtml(c, cfg) };
}

/** Pede o código. Nunca revela se o e-mail existe: sem usuário, sem senha ou acima do limite ou no ambiente de teste, só não envia. */
export async function pedirCodigo(banco: Banco, email: string, cfg: ConfigEmail = configEmail()): Promise<void> {
  const u = (
    await banco.query(
      `SELECT id, nome, email FROM usuarios WHERE lower(email) = $1 AND ativo AND excluido_em IS NULL AND NOT suporte_agrega AND senha_hash IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM empresas e WHERE e.id = usuarios.empresa_id AND e.ambiente_teste)`,
      [email],
    )
  ).rows[0];
  if (!u) return;
  const recentes = Number(
    (await banco.query(`SELECT count(*)::int AS n FROM redefinicoes_senha WHERE usuario_id = $1 AND criado_em > now() - interval '1 hour'`, [u.id])).rows[0].n,
  );
  if (recentes >= MAX_PEDIDOS_POR_HORA) return;
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await emTransacao(banco, async (c) => {
    await c.query(`UPDATE redefinicoes_senha SET usado_em = now() WHERE usuario_id = $1 AND usado_em IS NULL`, [u.id]);
    await c.query(
      `INSERT INTO redefinicoes_senha (usuario_id, codigo_hash, expira_em) VALUES ($1, $2, now() + make_interval(mins => $3))`,
      [u.id, hashCodigo(codigo), VALIDADE_MIN],
    );
  });
  const m = emailDeCodigoSenha(u.nome ?? '', codigo, cfg);
  enviarEmSegundoPlano({ para: u.email, assunto: m.assunto, texto: m.texto, html: m.html }, cfg);
}

/** Confere o código e troca a senha. Encerra o acesso aberto, as sessões antigas (sessao_versao + 1) e as conexões de assistentes. */
export async function redefinirSenha(
  banco: Banco,
  email: string,
  codigo: string,
  novaSenha: string,
  aoTrocar: (c: any, usuarioId: string) => Promise<void>,
): Promise<void> {
  const invalido = () => new ErroHttp(400, 'Código inválido, vencido ou já usado. Peça um novo.');
  const u = (await banco.query(`SELECT id FROM usuarios WHERE lower(email) = $1 AND ativo AND excluido_em IS NULL AND NOT suporte_agrega`, [email])).rows[0];
  if (!u) throw invalido();
  const r = (
    await banco.query(
      `SELECT id, codigo_hash, tentativas FROM redefinicoes_senha
        WHERE usuario_id = $1 AND usado_em IS NULL AND expira_em > now() ORDER BY criado_em DESC LIMIT 1`,
      [u.id],
    )
  ).rows[0];
  if (!r || r.tentativas >= MAX_TENTATIVAS) throw invalido();
  const a = Buffer.from(hashCodigo(codigo));
  const b = Buffer.from(r.codigo_hash);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await banco.query(`UPDATE redefinicoes_senha SET tentativas = tentativas + 1 WHERE id = $1`, [r.id]);
    throw invalido();
  }
  const hash = await gerarHashSenha(novaSenha);
  await emTransacao(banco, async (c) => {
    await c.query(
      `UPDATE usuarios SET senha_hash = $1, senha_provisoria = false, sessao_versao = sessao_versao + 1, atualizado_em = now() WHERE id = $2`,
      [hash, u.id],
    );
    await c.query(`UPDATE redefinicoes_senha SET usado_em = now() WHERE usuario_id = $1 AND usado_em IS NULL`, [u.id]);
    await c.query(`UPDATE convites_usuario SET cancelado_em = now() WHERE usuario_id = $1 AND aceito_em IS NULL AND cancelado_em IS NULL`, [u.id]);
    await encerrarAcesso(c, u.id, 'senha_nova', u.id);
    await aoTrocar(c, u.id);
  });
}
