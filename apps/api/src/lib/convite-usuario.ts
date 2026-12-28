// Convite de usuário: o administrador informa o e-mail, a pessoa recebe um link único (14 dias) e cria a própria senha.
import { createHash, randomBytes } from 'node:crypto';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { ErroHttp } from './erros.ts';
import { encerrarAcesso } from './acessos.ts';
import { montar, primeiroNome, type ConfigEmail, type Email } from './email.ts';
import { gerarHashSenha } from './senha.ts';

export const VALIDADE_CONVITE_DIAS = 14;
/** Valor no lugar do hash enquanto a pessoa não criou a senha. Não é scrypt: nenhuma senha confere. */
export const SENHA_PENDENTE = 'convite-pendente';

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const MSG_INVALIDO = 'Este convite não é válido, venceu ou já foi usado. Peça um novo a quem cadastrou você.';

/** Cancela os convites abertos do usuário e cria um novo. Devolve o token em claro (só vai no e-mail). */
export async function criarConvite(c: Cliente, usuarioId: string, enviadoPor: string): Promise<{ token: string; expiraEm: Date }> {
  await c.query(`UPDATE convites_usuario SET cancelado_em = now() WHERE usuario_id = $1 AND aceito_em IS NULL AND cancelado_em IS NULL`, [usuarioId]);
  const token = randomBytes(32).toString('base64url');
  const r = await c.query(
    `INSERT INTO convites_usuario (usuario_id, token_hash, expira_em, enviado_por) VALUES ($1, $2, now() + make_interval(days => $3), $4) RETURNING expira_em`,
    [usuarioId, sha(token), VALIDADE_CONVITE_DIAS, enviadoPor],
  );
  return { token, expiraEm: r.rows[0].expira_em };
}

export async function cancelarConvites(c: Cliente, usuarioId: string): Promise<void> {
  await c.query(`UPDATE convites_usuario SET cancelado_em = now() WHERE usuario_id = $1 AND aceito_em IS NULL AND cancelado_em IS NULL`, [usuarioId]);
}

export type NovoConvite = { nome: string; email: string; empresa: string; quemCadastrou: string; perfil: string; link: string; dias?: number };

/** Convite de quem entra numa empresa que já existe: assinado pela Equipe Agrega (a assinatura do CEO é só do dono, no cadastro da empresa). */
export function emailConvite(u: NovoConvite, cfg: ConfigEmail): Email {
  return montar(
    u.email,
    `${u.quemCadastrou} convidou você para o Agrega`,
    {
      previa: `${u.quemCadastrou} convidou você para a ${u.empresa} no Agrega. Crie sua senha para entrar.`,
      titulo: `Bem-vindo ao Agrega, ${primeiroNome(u.nome)}!`,
      paragrafos: [
        `${u.quemCadastrou} convidou você para o Agrega da ${u.empresa}, onde a empresa acompanha obras, orçamento, compras e financeiro em um só lugar.`,
        'Crie a sua senha pelo botão abaixo. Ninguém mais precisa saber dela.',
      ],
      dados: [
        ['Empresa', u.empresa],
        ['Seu acesso', u.perfil],
        ['Usuário', u.email],
        ['Validade do convite', `${u.dias ?? VALIDADE_CONVITE_DIAS} dias`],
      ],
      botao: { texto: 'Criar minha senha', url: u.link },
      depois: ['Se o botão não abrir, copie este endereço no navegador: ' + u.link, `Se tiver qualquer dúvida sobre o seu acesso, fale com ${u.quemCadastrou}.`],
      motivo: `Você recebeu este e-mail porque ${u.quemCadastrou} cadastrou seu acesso ao Agrega.`,
    },
    cfg,
  );
}

/** Dados do convite para a tela de aceite (sem revelar nada além do necessário). */
export async function consultarConvite(banco: Banco, token: string) {
  const r = (
    await banco.query(
      `SELECT u.nome, u.email, coalesce(nullif(e.nome_fantasia, ''), e.razao_social) AS empresa
         FROM convites_usuario c JOIN usuarios u ON u.id = c.usuario_id LEFT JOIN empresas e ON e.id = u.empresa_id
        WHERE c.token_hash = $1 AND c.aceito_em IS NULL AND c.cancelado_em IS NULL AND c.expira_em > now() AND u.excluido_em IS NULL`,
      [sha(token)],
    )
  ).rows[0];
  if (!r) throw new ErroHttp(404, MSG_INVALIDO);
  return { nome: r.nome as string, email: r.email as string, empresa: (r.empresa ?? '') as string };
}

/** Aceita o convite: grava a senha escolhida, encerra o convite e devolve o usuário para abrir a sessão. */
export async function aceitarConvite(banco: Banco, token: string, senha: string) {
  const hash = await gerarHashSenha(senha);
  return emTransacao(banco, async (c) => {
    const cv = (
      await c.query(
        `SELECT c.id, c.usuario_id FROM convites_usuario c JOIN usuarios u ON u.id = c.usuario_id
          WHERE c.token_hash = $1 AND c.aceito_em IS NULL AND c.cancelado_em IS NULL AND c.expira_em > now() AND u.excluido_em IS NULL FOR UPDATE OF c`,
        [sha(token)],
      )
    ).rows[0];
    if (!cv) throw new ErroHttp(404, MSG_INVALIDO);
    const u = (
      await c.query(
        `UPDATE usuarios SET senha_hash = $1, senha_provisoria = false, sessao_versao = sessao_versao + 1, atualizado_em = now() WHERE id = $2 AND ativo RETURNING *`,
        [hash, cv.usuario_id],
      )
    ).rows[0];
    if (!u) throw new ErroHttp(403, 'Este acesso está desativado. Fale com quem cadastrou você.');
    await c.query(`UPDATE convites_usuario SET aceito_em = now() WHERE id = $1`, [cv.id]);
    // Pode haver outro link em aberto (o do primeiro acesso nasce a cada reinício): senha criada, nenhum deles vale mais.
    await c.query(`UPDATE convites_usuario SET cancelado_em = now() WHERE usuario_id = $1 AND aceito_em IS NULL AND cancelado_em IS NULL`, [u.id]);
    // Senha criada agora: nenhum acesso anterior pode barrar a entrada que vem a seguir (o convite só vale uma vez).
    await encerrarAcesso(c, u.id, 'senha_nova', u.id);
    return u;
  });
}
