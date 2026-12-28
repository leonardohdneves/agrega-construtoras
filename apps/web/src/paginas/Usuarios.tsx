import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, formatarDataHora, MODULOS, NOMES_MODULO, NOMES_PERFIL, type Modulo, type Perfil, type Usuario } from '../api';
import { MODULOS_PADRAO, PERFIS_COMBINAVEIS } from '../acesso';
import { useSessao } from '../sessao';

type PerfilEmpresa = Exclude<Perfil, 'admin_sistema'>;
const PERFIS: PerfilEmpresa[] = ['dono', 'gestor', 'orcamentista', 'engenheiro_obra', 'mestre_obra', 'comprador', 'financeiro', 'administrativo', 'vendedor', 'almoxarife', 'terceirizado'];

type Acesso = { perfil: PerfilEmpresa; segundo: PerfilEmpresa | ''; administrador: boolean; somenteLeitura: boolean; padrao: boolean; modulos: Modulo[]; contratoIds: string[] };
type ContratoLigavel = { id: string; numero: number; objeto: string; fornecedor: string; obra: string | null };
type Novo = { nome: string; email: string; telefoneWhatsapp: string } & Acesso;
const VAZIO: Novo = { nome: '', email: '', telefoneWhatsapp: '', perfil: 'engenheiro_obra', segundo: '', administrador: false, somenteLeitura: false, padrao: true, modulos: MODULOS_PADRAO.engenheiro_obra, contratoIds: [] };

/** Quem não é dono cuida de todos, menos dos donos e dos gestores (só o dono cria ou promove um gestor). */
function podeGerenciar(eu: Usuario, alvo: Perfil) {
  if (!eu.administrador || alvo === 'admin_sistema') return false;
  return eu.perfil === 'dono' || (alvo !== 'dono' && alvo !== 'gestor');
}

/** Além do perfil, quem não é dono não altera outro administrador (dados, acessos nem senha). */
function podeGerenciarUsuario(eu: Usuario, alvo: Usuario) {
  if (!podeGerenciar(eu, alvo.perfil)) return false;
  return eu.perfil === 'dono' || !alvo.administrador;
}

const DESCRICAO_MODULO: Record<Modulo, string> = {
  engenharia: 'Obras, orçamento, planejamento, RDO, visitas e canteiro',
  laudos: 'Laudos técnicos e propostas de laudo',
  comercial: 'Vendas, programação de entregas e clientes',
  frota: 'Veículos, abastecimento, manutenção e OS',
  producao: 'Cargas, traços, estoque, produção e escala',
  qualidade: 'Corpos de prova, resultados, laudos e ensaios',
  suprimentos: 'Compras, cotações, pedidos e contratos',
  financeiro: 'Saldos, contas a pagar e receber, notas e bancos (só dono e Financeiro)',
  gerencial: 'DRE, fluxo de caixa, custo por veículo e indicadores',
  administrativo: 'Clientes, fornecedores e colaboradores',
  configuracoes: 'Empresa, usuários e relatórios de uso',
};

/** Perfil, administrador e módulos: o padrão do perfil vem marcado e pode ser mudado. */
function EditorAcesso({ valor, aoMudar, eu, contratos }: { valor: Acesso; aoMudar: (a: Acesso) => void; eu: Usuario; contratos: ContratoLigavel[] }) {
  const perfis = PERFIS.filter((p) => podeGerenciar(eu, p));
  const dono = valor.perfil === 'dono';
  // Só o dono dá ou tira a marca de administrador.
  const marcaAdmin = eu.perfil === 'dono';
  const combina = PERFIS_COMBINAVEIS.includes(valor.perfil);
  const doSegundo = valor.segundo ? padraoDe(valor.segundo) : [];
  return (
    <>
      <div className="campos">
        <div className="campo">
          <label htmlFor="ac-perfil">Perfil</label>
          <select
            id="ac-perfil"
            value={valor.perfil}
            onChange={(e) => {
              const p = e.target.value as PerfilEmpresa;
              aoMudar({ ...valor, perfil: p, segundo: PERFIS_COMBINAVEIS.includes(p) && valor.segundo !== p ? valor.segundo : '', padrao: true, modulos: padraoDe(p), administrador: p === 'dono' ? true : valor.administrador, somenteLeitura: p === 'dono' ? false : valor.somenteLeitura });
            }}
          >
            {perfis.map((p) => (
              <option key={p} value={p}>{NOMES_PERFIL[p]}</option>
            ))}
          </select>
        </div>
        {combina && (
          <div className="campo">
            <label htmlFor="ac-segundo">Segundo perfil (opcional)</label>
            <select id="ac-segundo" value={valor.segundo} onChange={(e) => aoMudar({ ...valor, segundo: e.target.value as PerfilEmpresa | '' })}>
              <option value="">Nenhum</option>
              {perfis.filter((p) => PERFIS_COMBINAVEIS.includes(p) && p !== valor.perfil).map((p) => (
                <option key={p} value={p}>{NOMES_PERFIL[p]}</option>
              ))}
            </select>
            <span className="ajuda">As permissões dos dois se somam.</span>
          </div>
        )}
      </div>
      {valor.perfil === 'terceirizado' ? (
        <fieldset className="card" style={{ margin: 0, padding: 14 }}>
          <legend className="small" style={{ fontWeight: 600 }}>Contratos que este prestador acompanha</legend>
          <p className="small muted" style={{ marginTop: 0 }}>Ele vê só as ordens de serviço destes contratos, sem preços. Não acessa mais nada do sistema.</p>
          {contratos.length === 0 && <p className="small muted" style={{ margin: 0 }}>Nenhum contrato vigente.</p>}
          {contratos.map((k) => (
            <label key={k.id} className="marcar" style={{ alignItems: 'flex-start' }}>
              <input type="checkbox" checked={valor.contratoIds.includes(k.id)} onChange={(e) => aoMudar({ ...valor, contratoIds: e.target.checked ? [...valor.contratoIds, k.id] : valor.contratoIds.filter((x) => x !== k.id) })} />
              <span>
                <b>{String(k.numero).padStart(4, '0')} · {k.fornecedor}</b>
                <span className="small muted" style={{ display: 'block' }}>{[k.obra, k.objeto].filter(Boolean).join(' · ')}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <>
      <label className="marcar">
        <input type="checkbox" checked={dono || (valor.administrador && !valor.somenteLeitura)} disabled={dono || valor.somenteLeitura || !marcaAdmin} onChange={(e) => aoMudar({ ...valor, administrador: e.target.checked })} />
        Administrador: cadastra usuários e define os acessos{dono ? ' (o dono é sempre administrador)' : !marcaAdmin ? ' (só o dono marca ou desmarca)' : ''}
      </label>
      <label className="marcar">
        <input type="checkbox" checked={!dono && valor.somenteLeitura} disabled={dono} onChange={(e) => aoMudar({ ...valor, somenteLeitura: e.target.checked, administrador: e.target.checked ? false : valor.administrador })} />
        Somente leitura: navega pelas telas dos módulos abaixo, mas não altera nada{dono ? ' (o dono não pode ser leitor)' : ''}
      </label>
      <fieldset className="card" style={{ margin: 0, padding: 14 }}>
        <legend className="small" style={{ fontWeight: 600 }}>Módulos que acessa</legend>
        {dono ? (
          <p className="small muted" style={{ margin: 0 }}>O dono acessa todos os módulos.</p>
        ) : (
          <>
            <label className="marcar" style={{ marginTop: 0 }}>
              <input type="checkbox" checked={valor.padrao} onChange={(e) => aoMudar({ ...valor, padrao: e.target.checked, modulos: e.target.checked ? padraoDe(valor.perfil) : valor.modulos })} />
              Usar o padrão do perfil {NOMES_PERFIL[valor.perfil]}
            </label>
            <div className="grupo-marcar" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 6 }}>
              {MODULOS.map((m) => {
                // Financeiro (saldos e contas) é só do dono e do perfil Financeiro.
                const bloqueado = m === 'financeiro' && valor.perfil !== 'financeiro' && valor.segundo !== 'financeiro';
                const marcado = !bloqueado && (doSegundo.includes(m) || valor.modulos.includes(m) || (m === 'configuracoes' && valor.administrador));
                const extra = !padraoDe(valor.perfil).includes(m) && !doSegundo.includes(m);
                return (
                  <label key={m} className="marcar" style={{ alignItems: 'flex-start', margin: 0 }}>
                    <input
                      type="checkbox"
                      checked={marcado}
                      disabled={bloqueado || valor.padrao || doSegundo.includes(m) || (m === 'configuracoes' && valor.administrador)}
                      onChange={(e) => aoMudar({ ...valor, modulos: e.target.checked ? [...valor.modulos, m] : valor.modulos.filter((x) => x !== m) })}
                    />
                    <span>
                      <b>{NOMES_MODULO[m]}</b>
                      {marcado && extra && !valor.padrao && <span className="selo selo-aviso" style={{ marginLeft: 6 }}>fora do padrão</span>}
                      <span className="small muted" style={{ display: 'block' }}>{bloqueado ? 'Só para o perfil Financeiro (e o dono)' : DESCRICAO_MODULO[m]}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="small muted" style={{ marginBottom: 0 }}>
              Módulo fora do padrão do perfil dá acesso completo a ele. Aprovações seguem as regras de cada módulo. Administradores sempre acessam Configurações.
            </p>
          </>
        )}
      </fieldset>
        </>
      )}
    </>
  );
}

/**
 * Módulos padrão de cada perfil: os que o servidor manda em GET /api/usuarios (P14). A cópia de acesso.ts só vale
 * até a lista carregar.
 */
let padraoServidor: Record<Perfil, Modulo[]> | null = null;
const padraoDe = (p: Perfil): Modulo[] => padraoServidor?.[p] ?? MODULOS_PADRAO[p];

function deUsuario(u: Usuario, contratoIds: string[]): Acesso {
  const perfil = u.perfil as PerfilEmpresa;
  return { perfil, segundo: (u.perfilSecundario ?? '') as PerfilEmpresa | '', administrador: u.administrador, somenteLeitura: !!u.somenteLeitura, padrao: u.modulos === null, modulos: u.modulos ?? padraoDe(perfil), contratoIds };
}

const corpoAcesso = (a: Acesso) => ({ ...(a.perfil === 'terceirizado' ? { contratoIds: a.contratoIds } : {}), perfil: a.perfil, perfilSecundario: a.segundo || null, administrador: a.perfil === 'dono' || (a.administrador && !a.somenteLeitura), somenteLeitura: a.perfil !== 'dono' && a.somenteLeitura, modulos: a.padrao || a.perfil === 'dono' ? null : a.modulos });

export function Usuarios() {
  const { usuario: eu, ambienteTeste } = useSessao();
  const [lista, setLista] = useState<Usuario[] | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  /** Só no ambiente de teste, onde o convite não sai por e-mail: o link aparece na tela. */
  const [linkConvite, setLinkConvite] = useState('');
  const [novo, setNovo] = useState<Novo | null>(null);
  const [acesso, setAcesso] = useState<{ id: string; nome: string; a: Acesso } | null>(null);
  const [senhaDe, setSenhaDe] = useState<{ id: string; nome: string; senha: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const [ligacoes, setLigacoes] = useState<{ contratos: ContratoLigavel[]; usuarios: { usuarioId: string; contratoId: string }[] }>({ contratos: [], usuarios: [] });
  const contratosDe = (id: string) => ligacoes.usuarios.filter((l) => l.usuarioId === id).map((l) => l.contratoId);

  const carregar = useCallback(async () => {
    // Só administradores veem os contratos para ligar aos terceirizados.
    if (eu?.administrador) api<typeof ligacoes>('/usuarios/contratos').then(setLigacoes).catch(() => {});
    try {
      const r = await api<{ usuarios: Usuario[]; padrao?: Record<Perfil, Modulo[]> }>('/usuarios');
      if (r.padrao) padraoServidor = r.padrao;
      setLista(r.usuarios);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, []);
  useEffect(() => {
    carregar();
  }, [carregar]);

  if (!eu) return null;
  const admin = eu.administrador;

  async function executar(acao: () => Promise<void>, mensagem: string) {
    setErro('');
    setAviso('');
    setLinkConvite('');
    setOcupado(true);
    try {
      await acao();
      setAviso(mensagem);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function criar(ev: FormEvent) {
    ev.preventDefault();
    if (!novo) return;
    if (!novo.padrao && novo.perfil !== 'dono' && novo.modulos.length === 0) return setErro('Marque pelo menos um módulo.');
    await executar(async () => {
      const r = await api<{ linkConvite?: string }>('/usuarios', { corpo: { nome: novo.nome, email: novo.email, telefoneWhatsapp: novo.telefoneWhatsapp, ...corpoAcesso(novo) } });
      setNovo(null);
      setLinkConvite(r.linkConvite ?? '');
    }, ambienteTeste ? `Convite de ${novo.nome} pronto. No ambiente de teste nenhuma mensagem sai: abra ou copie o link abaixo (vale 14 dias).` : `Convite enviado para ${novo.email}. ${novo.nome.split(' ')[0]} cria a própria senha pelo link do e-mail (vale 14 dias).`);
  }

  async function salvarAcesso(ev: FormEvent) {
    ev.preventDefault();
    if (!acesso) return;
    if (!acesso.a.padrao && acesso.a.perfil !== 'dono' && acesso.a.modulos.length === 0) return setErro('Marque pelo menos um módulo.');
    await executar(async () => {
      await api(`/usuarios/${acesso.id}`, { metodo: 'PATCH', corpo: corpoAcesso(acesso.a) });
      setAcesso(null);
    }, `Acesso de ${acesso.nome} atualizado. Vale a partir da próxima tela que a pessoa abrir.`);
  }

  async function definirSenha(ev: FormEvent) {
    ev.preventDefault();
    if (!senhaDe) return;
    await executar(async () => {
      await api(`/usuarios/${senhaDe.id}`, { metodo: 'PATCH', corpo: { senha: senhaDe.senha } });
      setSenhaDe(null);
    }, `Nova senha definida para ${senhaDe.nome}.`);
  }

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Usuários e acessos</h1>
          <span className="muted">Quem acessa o Agrega, com qual perfil e em quais módulos.</span>
        </div>
        {admin && !novo && (
          <button className="btn btn-primario" type="button" onClick={() => setNovo(VAZIO)}>
            Novo usuário
          </button>
        )}
      </div>

      {!admin && <div className="alerta alerta-info">Só administradores cadastram usuários e mudam os acessos. Fale com o dono da empresa.</div>}
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}
      {linkConvite && <p style={{ margin: 0, overflowWrap: 'anywhere' }}><a href={linkConvite} target="_blank" rel="noreferrer">{linkConvite}</a></p>}

      {novo && (
        <form className="card form" onSubmit={criar}>
          <h2>Novo usuário</h2>
          <div className="campos">
            <div className="campo">
              <label htmlFor="nu-nome">Nome</label>
              <input id="nu-nome" value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="nu-email">E-mail (usado para entrar)</label>
              <input id="nu-email" type="email" value={novo.email} onChange={(e) => setNovo({ ...novo, email: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="nu-whats">WhatsApp (opcional)</label>
              <input id="nu-whats" inputMode="tel" value={novo.telefoneWhatsapp} onChange={(e) => setNovo({ ...novo, telefoneWhatsapp: e.target.value })} />
            </div>
            <p className="ajuda" style={{ gridColumn: '1 / -1' }}>{ambienteTeste ? 'No ambiente de teste nenhuma mensagem sai: o link do convite aparece na tela, para você abrir ou mandar à pessoa. Use um e-mail que ainda não entra no Agrega.' : 'A pessoa recebe um convite por e-mail e cria a própria senha pelo link (vale 14 dias).'}</p>
          </div>
          <EditorAcesso eu={eu} contratos={ligacoes.contratos} valor={novo} aoMudar={(a) => setNovo({ ...novo, ...a })} />
          <div className="acoes">
            <button className="btn btn-primario" type="submit" disabled={ocupado}>Cadastrar</button>
            <button className="btn btn-secundario" type="button" onClick={() => setNovo(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {acesso && (
        <form className="card form" onSubmit={salvarAcesso}>
          <h2>Acesso de {acesso.nome}</h2>
          <EditorAcesso eu={eu} contratos={ligacoes.contratos} valor={acesso.a} aoMudar={(a) => setAcesso({ ...acesso, a })} />
          <div className="acoes">
            <button className="btn btn-primario" type="submit" disabled={ocupado}>Salvar acesso</button>
            <button className="btn btn-secundario" type="button" onClick={() => setAcesso(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {senhaDe && (
        <form className="card form" onSubmit={definirSenha}>
          <h2>Nova senha para {senhaDe.nome}</h2>
          <div className="campo" style={{ maxWidth: 360 }}>
            <label htmlFor="ns-senha">Nova senha</label>
            <input id="ns-senha" type="text" autoComplete="new-password" value={senhaDe.senha} onChange={(e) => setSenhaDe({ ...senhaDe, senha: e.target.value })} />
            <span className="ajuda">Mínimo de 8 caracteres.</span>
          </div>
          <div className="acoes">
            <button className="btn btn-primario" type="submit" disabled={ocupado}>Definir senha</button>
            <button className="btn btn-secundario" type="button" onClick={() => setSenhaDe(null)}>Cancelar</button>
          </div>
        </form>
      )}

      <div className="card tabela-caixa">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : (
          <table className="tabela">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Perfil</th>
                <th>Módulos</th>
                <th>Último acesso</th>
                <th>Situação</th>
                <th>
                  <span style={{ position: 'absolute', left: -9999 }}>Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lista.map((u) => {
                const gerencia = podeGerenciarUsuario(eu, u) && u.id !== eu.id;
                return (
                  <tr key={u.id}>
                    <td>
                      {u.nome}
                      {u.id === eu.id && <span className="small muted"> (você)</span>}
                      <div className="small muted">{u.email}</div>
                    </td>
                    <td>
                      {NOMES_PERFIL[u.perfil]}
                      {u.perfilSecundario && <div>{NOMES_PERFIL[u.perfilSecundario]}</div>}
                      {u.administrador && <div><span className="selo selo-neutro">administrador</span></div>}
                      {u.somenteLeitura && <div><span className="selo selo-aviso">somente leitura</span></div>}
                    </td>
                    <td className="small">
                      {u.perfil === 'terceirizado' ? `Só as OS de ${contratosDe(u.id).length} contrato(s)` : u.perfil === 'dono' ? 'Todos' : u.modulosEfetivos.map((m) => NOMES_MODULO[m]).join(', ')}
                      {u.modulos !== null && u.perfil !== 'dono' && <div><span className="selo selo-aviso">fora do padrão</span></div>}
                    </td>
                    <td className="small">
                      <span className="mono">{formatarDataHora(u.ultimoAcesso)}</span>
                      {u.acessoAberto && (
                        <div style={{ marginTop: 4 }}>
                          <span className={`selo ${u.acessoAberto.emUso ? 'selo-ok' : 'selo-neutro'}`}>{u.acessoAberto.emUso ? 'Em uso' : 'Aberto, sem uso'}</span>
                          <div className="muted">{u.acessoAberto.aparelho ? `${u.acessoAberto.aparelho}, ` : ''}último uso {formatarDataHora(u.acessoAberto.ultimoUso)}</div>
                        </div>
                      )}
                    </td>
                    <td>
                      {u.convitePendente ? (
                        <>
                          <span className="selo selo-aviso">{u.conviteVencido ? 'Convite vencido' : 'Convite pendente'}</span>
                          {u.conviteExpiraEm && !u.conviteVencido && <div className="small muted">até {formatarDataHora(u.conviteExpiraEm)}</div>}
                        </>
                      ) : (
                        <span className={`selo ${u.ativo ? 'selo-ok' : 'selo-neutro'}`}>{u.ativo ? 'Ativo' : 'Desativado'}</span>
                      )}
                    </td>
                    <td>
                      {gerencia && (
                        <div className="acoes" style={{ flexWrap: 'nowrap' }}>
                          <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => { setNovo(null); setAcesso({ id: u.id, nome: u.nome, a: deUsuario(u, contratosDe(u.id)) }); }}>
                            Acesso
                          </button>
                          {u.convitePendente ? (
                            <>
                              <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => executar(async () => {
                                const r = await api<{ linkConvite?: string }>(`/usuarios/${u.id}/convite`, { metodo: 'POST' });
                                setLinkConvite(r.linkConvite ?? '');
                              }, ambienteTeste ? `Link novo do convite de ${u.nome}. O anterior deixou de valer.` : `Convite reenviado para ${u.email}.`)}>
                                {ambienteTeste ? 'Gerar link do convite' : 'Reenviar convite'}
                              </button>
                              <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => executar(() => api(`/usuarios/${u.id}/convite`, { metodo: 'DELETE' }), `Convite de ${u.nome} cancelado.`)}>
                                Cancelar convite
                              </button>
                            </>
                          ) : (
                            <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => setSenhaDe({ id: u.id, nome: u.nome, senha: '' })} title="Só para emergência: o normal é a pessoa usar Esqueci a senha.">
                              Nova senha
                            </button>
                          )}
                          {!u.convitePendente && <button
                            className="btn btn-link"
                            type="button"
                            disabled={ocupado}
                            onClick={() =>
                              executar(
                                () => api(`/usuarios/${u.id}`, { metodo: 'PATCH', corpo: { ativo: !u.ativo } }),
                                u.ativo ? `${u.nome} não acessa mais o sistema.` : `${u.nome} voltou a ter acesso.`,
                              )
                            }
                          >
                            {u.ativo ? 'Desativar' : 'Reativar'}
                          </button>}
                          {u.acessoAberto && (
                            <button
                              className="btn btn-link"
                              type="button"
                              disabled={ocupado}
                              onClick={() => {
                                if (!window.confirm(`Encerrar o acesso aberto de ${u.nome}? O que a pessoa não tiver salvo na tela se perde. Ela pode entrar de novo com a senha dela.`)) return;
                                executar(() => api(`/usuarios/${u.id}/encerrar-acesso`, { metodo: 'POST' }), `Acesso de ${u.nome} encerrado. O login está livre para entrar em outro aparelho.`);
                              }}
                            >
                              Encerrar acesso
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
