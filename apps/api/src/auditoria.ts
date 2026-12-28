// Registro de atividades (tabela `auditoria`): cada ação grava quem fez, o responsável, o item e a hora.
// O responsável é a pessoa designada para a demanda (responsável da tarefa, encarregado, colaborador, vendedor);
// sem ninguém designado, é quem fez. As linhas não se alteram nem se apagam (gatilho no banco, migração 0137).
import type { Cliente } from './db.ts';
import { contextoAtual } from './lib/contextoRequisicao.ts';

export type RegistroAuditoria = {
  empresaId: string | null;
  usuarioId: string | null;
  acao:
    | 'criar' | 'alterar' | 'excluir' | 'confirmar' | 'entrar'
    | 'enviar' | 'aprovar' | 'reprovar' | 'cancelar' | 'encerrar' | 'receber' | 'importar'
    | 'finalizar_entrega' | 'nao_amostrar' | 'revogar'
    | 'sair' | 'ligar' | 'desligar';
  entidade: string;
  entidadeId: string;
  antes?: unknown;
  depois?: unknown;
  /** Pessoa designada, quando a rota já sabe quem é. Sem isso, vem dos campos do registro (ver `responsavelDoRegistro`). */
  responsavel?: { id?: string | null; nome: string } | null;
  /** Nome legível do item (ex.: "nº 12 · Cimento"). Sem isso, vem do número, código ou nome do registro. */
  item?: string | null;
};

const SENSIVEIS = new Set(['senha_hash', 'senha']);

function limpar(obj: unknown): unknown {
  if (!obj || typeof obj !== 'object') return obj ?? null;
  return Object.fromEntries(Object.entries(obj as Record<string, unknown>).filter(([k]) => !SENSIVEIS.has(k)));
}

type Registro = Record<string, unknown>;
const comoRegistro = (v: unknown): Registro | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Registro) : null);
const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Tabela = 'usuarios' | 'motoristas';
/** Campos que apontam a pessoa designada, na ordem de preferência. `tabela` diz onde buscar o nome do id. */
const CAMPOS_RESPONSAVEL: { campos: string[]; tabela?: Tabela }[] = [
  { campos: ['responsavel_id', 'responsavelId'], tabela: 'usuarios' },
  { campos: ['responsavel_nome', 'responsavelNome', 'responsavel', 'encarregado_nome', 'encarregadoNome', 'encarregado'] },
  { campos: ['encarregado_id', 'encarregadoId', 'colaborador_id', 'colaboradorId', 'motorista_id', 'motoristaId'], tabela: 'motoristas' },
  { campos: ['vendedor_id', 'vendedorId', 'engenheiro_id', 'engenheiroId'], tabela: 'usuarios' },
];

/** A pessoa designada no registro, se houver: o nome já escrito ou o id de um usuário ou colaborador. */
export function responsavelDoRegistro(...registros: unknown[]): { id?: string; nome?: string; tabela?: Tabela } | null {
  for (const grupo of CAMPOS_RESPONSAVEL) {
    for (const r of registros.map(comoRegistro)) {
      if (!r) continue;
      for (const campo of grupo.campos) {
        const v = texto(r[campo]);
        if (!v) continue;
        if (!grupo.tabela) return { nome: v.slice(0, 120) };
        if (UUID.test(v)) return { id: v, tabela: grupo.tabela };
      }
    }
  }
  return null;
}

/** Nome legível do item, a partir dos campos de identificação mais comuns. */
export function itemDoRegistro(...registros: unknown[]): string | null {
  for (const r of registros.map(comoRegistro)) {
    if (!r) continue;
    const numero = texto(r.numero) ?? texto(r.sequencial);
    const codigo = texto(r.codigo) ?? texto(r.placa);
    const nome = texto(r.nome) ?? texto(r.titulo) ?? texto(r.descricao) ?? texto(r.razao_social) ?? texto(r.razaoSocial);
    const partes = [numero ? `nº ${numero}` : codigo, nome].filter(Boolean);
    if (partes.length) return partes.join(' · ').slice(0, 160);
  }
  return null;
}

async function nomeDe(c: Cliente, tabela: Tabela, id: string): Promise<string | null> {
  const r = await c.query<{ nome: string; suporte: boolean }>(
    tabela === 'usuarios'
      ? 'SELECT nome, suporte_agrega AS suporte FROM usuarios WHERE id = $1'
      : 'SELECT nome, false AS suporte FROM motoristas WHERE id = $1',
    [id],
  );
  const l = r.rows[0];
  return l ? (l.suporte ? 'Suporte Agrega' : l.nome) : null;
}

/** Nome de quem fez: o da sessão quando é a mesma pessoa, senão o do cadastro. Sem usuário, foi o sistema ou um link público. */
async function nomeDoAutor(c: Cliente, usuarioId: string | null): Promise<string> {
  const ctx = contextoAtual();
  if (!usuarioId) return ctx && !ctx.usuario ? 'Sem login (link público)' : 'Sistema';
  if (ctx?.usuario?.id === usuarioId) return ctx.usuario.nome;
  return (await nomeDe(c, 'usuarios', usuarioId)) ?? 'Usuário removido';
}

export async function auditar(c: Cliente, r: RegistroAuditoria): Promise<void> {
  const antes = limpar(r.antes);
  const depois = limpar(r.depois);
  const usuarioNome = await nomeDoAutor(c, r.usuarioId);

  let responsavelId: string | null = null;
  let responsavelNome: string | null = null;
  if (r.responsavel?.nome) {
    responsavelId = r.responsavel.id ?? null;
    responsavelNome = r.responsavel.nome;
  } else {
    const achado = responsavelDoRegistro(depois, antes);
    if (achado?.nome) responsavelNome = achado.nome;
    else if (achado?.id && achado.tabela) {
      responsavelNome = await nomeDe(c, achado.tabela, achado.id);
      if (responsavelNome) responsavelId = achado.id;
    }
  }
  // Sem ninguém designado, o responsável é quem fez.
  if (!responsavelNome) {
    responsavelId = r.usuarioId;
    responsavelNome = usuarioNome;
  }

  await c.query(
    `INSERT INTO auditoria (empresa_id, usuario_id, acao, entidade, entidade_id, antes, depois, usuario_nome, responsavel_id, responsavel_nome, item)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      r.empresaId, r.usuarioId, r.acao, r.entidade, r.entidadeId, JSON.stringify(antes), JSON.stringify(depois),
      usuarioNome, responsavelId, responsavelNome, (r.item ?? itemDoRegistro(depois, antes))?.slice(0, 160) ?? null,
    ],
  );
  const ctx = contextoAtual();
  if (ctx) ctx.auditado = true;
}
