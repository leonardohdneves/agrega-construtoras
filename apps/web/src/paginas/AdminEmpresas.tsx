import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, formatarCnpj, formatarDataHora, NOMES_PERFIL, type Empresa, type PacoteContrato, type Perfil } from '../api';
import { CartaoAmbienteTeste } from '../componentes/AmbienteTeste';
import { CondicoesProposta } from '../componentes/CondicoesProposta';

type Nova = {
  razaoSocial: string;
  nomeFantasia: string;
  cnpj: string;
  regimeTributario: 'simples' | 'presumido' | 'real';
  cidade: string;
  uf: string;
  dono: { nome: string; email: string; senha: string };
};

const VAZIA: Nova = { razaoSocial: '', nomeFantasia: '', cnpj: '', regimeTributario: 'simples', cidade: '', uf: '', dono: { nome: '', email: '', senha: '' } };
const REGIMES = { simples: 'Simples Nacional', presumido: 'Lucro Presumido', real: 'Lucro Real' };

/** Pacotes vendidos. Os valores preenchem o formulário; o servidor confirma e grava. */
const PACOTES_TELA: { v: PacoteContrato; nome: string; resumo: string }[] = [
  { v: 'essencial', nome: 'Essencial', resumo: 'Engenharia, Financeiro e Suprimentos' },
  { v: 'completo', nome: 'Completo', resumo: 'Essencial mais Gerencial, Administrativo e Comercial' },
  { v: 'personalizado', nome: 'Personalizado', resumo: 'Você escolhe os módulos e os limites (o Agrega Conta envia os módulos do pacote montado na proposta)' },
];
/** Sem limite de obras: o preço é por usuário. O limite de usuários vem do Agrega Conta; 3 é o mínimo da oferta. */
const PREDEFINIDO: Record<Exclude<PacoteContrato, 'personalizado'>, { modulos: string[]; obras: number | null; usuarios: number }> = {
  essencial: { modulos: ['engenharia', 'financeiro', 'suprimentos'], obras: null, usuarios: 3 },
  completo: { modulos: ['engenharia', 'financeiro', 'suprimentos', 'gerencial', 'administrativo', 'comercial'], obras: null, usuarios: 3 },
};
const MODULOS_CONTRATO: [string, string][] = [
  ['engenharia', 'Engenharia'],
  ['comercial', 'Comercial'],
  ['suprimentos', 'Suprimentos'],
  ['financeiro', 'Financeiro'],
  ['gerencial', 'Gerencial'],
  ['administrativo', 'Administrativo'],
  ['laudos', 'Laudos (contratado à parte)'],
];

/** Recursos do canteiro vendidos à parte, somados ao pacote. O vertical já inclui a base e as centrais. */
const RECURSOS_CONTRATO: [string, string][] = [
  ['canteiro_horizontal', 'Canteiro horizontal'],
  ['canteiro_vertical', 'Canteiro vertical (inclui a base do canteiro e as centrais)'],
  ['centrais', 'Centrais de produção (add-on)'],
];

type EdicaoContrato = { id: string; nome: string; pacote: PacoteContrato; modulos: string[]; recursos: string[]; limiteObras: string; limiteUsuarios: string; testeFim: string };

function editarContrato(e: Empresa): EdicaoContrato {
  return {
    id: e.id,
    nome: e.nomeFantasia || e.razaoSocial,
    pacote: e.contrato?.pacote ?? 'completo',
    modulos: (e.contrato?.modulos ?? []).filter((m) => m !== 'configuracoes'),
    recursos: e.contrato?.recursos ?? [],
    limiteObras: e.contrato?.limiteObras?.toString() ?? '',
    limiteUsuarios: e.contrato?.limiteUsuarios?.toString() ?? '',
    testeFim: e.contrato?.testeFim ?? '',
  };
}

/** Campo de limite: vazio = sem limite. Devolve null se o valor for inválido. */
function lerLimite(v: string): number | null | undefined {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

type UsuarioFicha = { id: string; nome: string; email: string; perfil: Perfil; ativo: boolean; ultimoAcesso: string | null; senhaProvisoria: boolean };
type DadosFicha = { empresa: Empresa; usuarios: UsuarioFicha[] };

/** Ficha da construtora cadastrada: dados da empresa, dono, usuários e situação do teste. */
function FichaConstrutora({ id, aoFechar }: { id: string; aoFechar: () => void }) {
  const [dados, setDados] = useState<DadosFicha | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    setDados(null);
    setErro('');
    api<DadosFicha>(`/admin/empresas/${id}/dados`)
      .then(setDados)
      .catch((e: Error) => setErro(e.message));
  }, [id]);

  const cabecalho = (titulo: string) => (
    <div className="cabecalho" style={{ marginBottom: 12 }}>
      <div className="titulo"><h2 style={{ margin: 0 }}>{titulo}</h2></div>
      <button className="btn btn-secundario" type="button" onClick={aoFechar}>Fechar</button>
    </div>
  );
  if (erro) return <div className="card">{cabecalho('Dados da construtora')}<div className="alerta alerta-erro" role="alert">{erro}</div></div>;
  if (!dados) return <div className="card">{cabecalho('Dados da construtora')}<p className="muted">Carregando…</p></div>;

  const e = dados.empresa;
  const campo = (rotulo: string, valor: ReactNode) => (
    <div>
      <span className="ajuda">{rotulo}</span>
      <div>{valor || '—'}</div>
    </div>
  );
  const dono = dados.usuarios.find((u) => u.perfil === 'dono');
  const data = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : null);
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      {cabecalho(e.nomeFantasia || e.razaoSocial)}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        {campo('Razão social', e.razaoSocial)}
        {campo('Nome fantasia', e.nomeFantasia)}
        {campo('CNPJ', e.cnpj ? formatarCnpj(e.cnpj) : null)}
        {campo('Regime tributário', REGIMES[e.regimeTributario])}
        {campo('Cidade / UF', [e.cidade, e.uf].filter(Boolean).join(' / '))}
        {campo('Telefone', e.telefone)}
        {campo('E-mail da empresa', e.email)}
        {campo('Dono', dono ? `${dono.nome} · ${dono.email}` : null)}
        {campo('Pacote', e.contrato?.nomePacote)}
        {campo('Limites', `Obras: ${e.contrato?.limiteObras ?? 'sem limite'} · Usuários: ${e.contrato?.limiteUsuarios ?? 'sem limite'}`)}
        {campo('Período de teste', e.contrato?.testeInicio && e.contrato?.testeFim ? `${data(e.contrato.testeInicio)} a ${data(e.contrato.testeFim)}` : null)}
        {campo('Situação', e.ativo ? 'Ativa' : 'Suspensa')}
      </div>
      <h3 style={{ marginTop: 18 }}>Usuários</h3>
      {dados.usuarios.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>Nenhum usuário cadastrado.</p>
      ) : (
        <table className="tabela">
          <thead>
            <tr>
              <th>Nome</th>
              <th>E-mail</th>
              <th>Perfil</th>
              <th>Situação</th>
              <th>Último acesso</th>
            </tr>
          </thead>
          <tbody>
            {dados.usuarios.map((u) => (
              <tr key={u.id}>
                <td>{u.nome}</td>
                <td className="small">{u.email}</td>
                <td>{NOMES_PERFIL[u.perfil]}</td>
                <td>
                  {u.ativo ? 'Ativo' : 'Inativo'}
                  {u.senhaProvisoria && <div className="selo selo-aviso">Senha inicial, não trocada</div>}
                </td>
                <td className="small">{u.ultimoAcesso ? formatarDataHora(u.ultimoAcesso) : 'Nunca acessou'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ContratoEmpresa({ edicao, aoMudar, aoSalvar, aoFechar, salvando }: { edicao: EdicaoContrato; aoMudar: (e: EdicaoContrato) => void; aoSalvar: (ev: FormEvent) => void; aoFechar: () => void; salvando: boolean }) {
  function escolherPacote(pacote: PacoteContrato) {
    if (pacote === 'personalizado') return aoMudar({ ...edicao, pacote });
    const p = PREDEFINIDO[pacote];
    aoMudar({ ...edicao, pacote, modulos: p.modulos, limiteObras: p.obras === null ? '' : String(p.obras), limiteUsuarios: String(p.usuarios) });
  }
  function alternarModulo(m: string) {
    const modulos = edicao.modulos.includes(m) ? edicao.modulos.filter((x) => x !== m) : [...edicao.modulos, m];
    aoMudar({ ...edicao, modulos });
  }
  function alternarRecurso(r: string) {
    const recursos = edicao.recursos.includes(r) ? edicao.recursos.filter((x) => x !== r) : [...edicao.recursos, r];
    aoMudar({ ...edicao, recursos });
  }
  return (
    <form className="card form" onSubmit={aoSalvar}>
      <h2>Contrato de {edicao.nome}</h2>
      <div className="campos">
        <div className="campo">
          <label htmlFor="ct-pacote">Pacote</label>
          <select id="ct-pacote" value={edicao.pacote} onChange={(e) => escolherPacote(e.target.value as PacoteContrato)}>
            {PACOTES_TELA.map((p) => (
              <option key={p.v} value={p.v}>
                {p.nome}
              </option>
            ))}
          </select>
          <span className="ajuda">{PACOTES_TELA.find((p) => p.v === edicao.pacote)?.resumo}</span>
        </div>
        <div className="campo">
          <label htmlFor="ct-obras">Limite de obras ativas</label>
          <input id="ct-obras" inputMode="numeric" value={edicao.limiteObras} placeholder="Sem limite" onChange={(e) => aoMudar({ ...edicao, limiteObras: e.target.value })} />
          <span className="ajuda">Obras concluídas não contam.</span>
        </div>
        <div className="campo">
          <label htmlFor="ct-usuarios">Limite de usuários ativos</label>
          <input id="ct-usuarios" inputMode="numeric" value={edicao.limiteUsuarios} placeholder="Sem limite" onChange={(e) => aoMudar({ ...edicao, limiteUsuarios: e.target.value })} />
        </div>
      </div>
      <div className="campos">
        <div className="campo">
          <label htmlFor="ct-teste-fim">Período de teste até</label>
          <input id="ct-teste-fim" type="date" value={edicao.testeFim} onChange={(e) => aoMudar({ ...edicao, testeFim: e.target.value })} />
          <span className="ajuda">Durante o teste valem 1 obra e 3 usuários. O teste começa hoje, ao salvar a data. Vazio encerra o teste e volta a valer o contrato.</span>
        </div>
      </div>
      {edicao.pacote === 'personalizado' ? (
        <fieldset className="campo">
          <legend className="rotulo">Módulos liberados</legend>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '6px 0' }}>
            {MODULOS_CONTRATO.map(([v, nome]) => (
              <label key={v} className="marcar">
                <input type="checkbox" checked={edicao.modulos.includes(v)} onChange={() => alternarModulo(v)} /> {nome}
              </label>
            ))}
          </div>
          <span className="ajuda">Configurações está sempre liberado.</span>
        </fieldset>
      ) : (
        <p className="ajuda">Módulos do pacote: {PREDEFINIDO[edicao.pacote].modulos.map((m) => MODULOS_CONTRATO.find(([v]) => v === m)?.[1]).join(', ')}, mais Configurações.</p>
      )}
      <fieldset className="campo">
        <legend className="rotulo">Canteiro (somado ao pacote)</legend>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '6px 0' }}>
          {RECURSOS_CONTRATO.map(([v, nome]) => {
            // Com o vertical marcado, a base e as centrais já estão incluídas.
            const incluido = edicao.recursos.includes('canteiro_vertical') && v !== 'canteiro_vertical';
            return (
              <label key={v} className="marcar">
                <input type="checkbox" checked={edicao.recursos.includes(v) || incluido} disabled={incluido} onChange={() => alternarRecurso(v)} /> {nome}
              </label>
            );
          })}
        </div>
        <span className="ajuda">Sem nenhum recurso, a empresa não usa o canteiro. As centrais são vendidas à parte para quem tem canteiro horizontal.</span>
      </fieldset>
      <div className="acoes">
        <button className="btn btn-primario" type="submit" disabled={salvando}>
          {salvando ? 'Salvando…' : 'Salvar contrato'}
        </button>
        <button className="btn btn-secundario" type="button" onClick={aoFechar}>
          Fechar
        </button>
        <Link className="btn btn-link" to={`/admin/empresas/${edicao.id}/historico`}>
          Ver histórico do contrato
        </Link>
      </div>
    </form>
  );
}

type AvisoSistema = { id: string; mensagem: string; criadoEm: string; empresa: string };

/** Avisos não lidos do sistema (ex.: construtora acima do limite de empreendimentos de incorporação). */
function AvisosSistema() {
  const [avisos, setAvisos] = useState<AvisoSistema[]>([]);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    try {
      setAvisos((await api<{ avisos: AvisoSistema[] }>('/admin/avisos')).avisos);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, []);
  useEffect(() => {
    carregar();
  }, [carregar]);

  async function marcarLido(id: string) {
    setErro('');
    try {
      await api(`/admin/avisos/${id}/lido`, { metodo: 'POST' });
      setAvisos((atuais) => atuais.filter((a) => a.id !== id));
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (avisos.length === 0 && !erro) return null;
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h2 style={{ marginTop: 0 }}>Avisos</h2>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {avisos.map((a) => (
        <div key={a.id} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
          <div>
            <div>{a.mensagem}</div>
            <span className="muted" style={{ fontSize: 13 }}>{new Date(a.criadoEm).toLocaleString('pt-BR')}</span>
          </div>
          <button className="btn btn-secundario" type="button" onClick={() => marcarLido(a.id)}>Marcar como lido</button>
        </div>
      ))}
    </div>
  );
}

export function AdminEmpresas() {
  const [lista, setLista] = useState<Empresa[] | null>(null);
  const [nova, setNova] = useState<Nova | null>(null);
  const [criacaoPeloConta, setCriacaoPeloConta] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [contrato, setContrato] = useState<EdicaoContrato | null>(null);
  const [propostaDe, setPropostaDe] = useState<Empresa | null>(null);
  const [dadosDe, setDadosDe] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await api<{ empresas: Empresa[]; criacaoPeloConta?: boolean }>('/admin/empresas');
      setLista(r.empresas);
      setCriacaoPeloConta(!!r.criacaoPeloConta);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, []);
  useEffect(() => {
    carregar();
  }, [carregar]);

  async function criar(ev: FormEvent) {
    ev.preventDefault();
    if (!nova) return;
    setErro('');
    setAviso('');
    setSalvando(true);
    try {
      await api('/admin/empresas', { corpo: { ...nova, aliquotasDre: {} } });
      setAviso(`${nova.nomeFantasia || nova.razaoSocial} foi cadastrada. Passe o e-mail e a senha inicial ao dono.`);
      setNova(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function salvarContrato(ev: FormEvent) {
    ev.preventDefault();
    if (!contrato) return;
    const obras = lerLimite(contrato.limiteObras);
    const usuarios = lerLimite(contrato.limiteUsuarios);
    if (obras === undefined || usuarios === undefined) {
      setErro('Os limites precisam ser números inteiros maiores que zero (ou vazios, para sem limite).');
      return;
    }
    setErro('');
    setAviso('');
    setSalvando(true);
    try {
      await api(`/admin/empresas/${contrato.id}/contrato`, {
        metodo: 'PUT',
        corpo: { pacote: contrato.pacote, modulos: contrato.pacote === 'personalizado' ? contrato.modulos : undefined, recursos: contrato.recursos, limiteObras: obras, limiteUsuarios: usuarios, testeFim: contrato.testeFim.trim() || null },
      });
      setAviso(`Contrato de ${contrato.nome} salvo. Os novos limites valem a partir de agora.`);
      setContrato(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Construtoras</h1>
          <span className="muted">Empresas clientes do Agrega.</span>
        </div>
        {!nova && criacaoPeloConta && <span className="muted">Empresas e contratos são administrados no Agrega Conta.</span>}
        {!nova && !criacaoPeloConta && (
          <button className="btn btn-primario" type="button" onClick={() => setNova(VAZIA)}>
            Nova construtora
          </button>
        )}
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}
      <AvisosSistema />
      <CartaoAmbienteTeste />
      <BackupsSistema />

      {nova && (
        <form className="card form" onSubmit={criar}>
          <h2>Nova construtora</h2>
          <div className="campos">
            <div className="campo">
              <label htmlFor="ne-razao">Razão social</label>
              <input id="ne-razao" value={nova.razaoSocial} onChange={(e) => setNova({ ...nova, razaoSocial: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="ne-fantasia">Nome fantasia</label>
              <input id="ne-fantasia" value={nova.nomeFantasia} onChange={(e) => setNova({ ...nova, nomeFantasia: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="ne-cnpj">CNPJ</label>
              <input id="ne-cnpj" className="mono" inputMode="numeric" value={nova.cnpj} onChange={(e) => setNova({ ...nova, cnpj: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="ne-regime">Regime tributário</label>
              <select id="ne-regime" value={nova.regimeTributario} onChange={(e) => setNova({ ...nova, regimeTributario: e.target.value as Nova['regimeTributario'] })}>
                {Object.entries(REGIMES).map(([v, r]) => (
                  <option key={v} value={v}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="ne-cidade">Cidade</label>
              <input id="ne-cidade" value={nova.cidade} onChange={(e) => setNova({ ...nova, cidade: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="ne-uf">UF</label>
              <input id="ne-uf" maxLength={2} value={nova.uf} onChange={(e) => setNova({ ...nova, uf: e.target.value.toUpperCase() })} />
            </div>
          </div>
          <h2 style={{ marginTop: 8 }}>Dono da construtora</h2>
          <div className="campos">
            <div className="campo">
              <label htmlFor="ne-dono-nome">Nome</label>
              <input id="ne-dono-nome" value={nova.dono.nome} onChange={(e) => setNova({ ...nova, dono: { ...nova.dono, nome: e.target.value } })} />
            </div>
            <div className="campo">
              <label htmlFor="ne-dono-email">E-mail</label>
              <input id="ne-dono-email" type="email" value={nova.dono.email} onChange={(e) => setNova({ ...nova, dono: { ...nova.dono, email: e.target.value } })} />
            </div>
            <div className="campo">
              <label htmlFor="ne-dono-senha">Senha inicial</label>
              <input id="ne-dono-senha" type="text" autoComplete="new-password" value={nova.dono.senha} onChange={(e) => setNova({ ...nova, dono: { ...nova.dono, senha: e.target.value } })} />
              <span className="ajuda">Mínimo de 8 caracteres.</span>
            </div>
          </div>
          <div className="acoes">
            <button className="btn btn-primario" type="submit" disabled={salvando}>
              {salvando ? 'Cadastrando…' : 'Cadastrar construtora'}
            </button>
            <button className="btn btn-secundario" type="button" onClick={() => setNova(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {propostaDe && (
        <CondicoesProposta
          titulo={`Proposta para ${propostaDe.nomeFantasia || propostaDe.razaoSocial}`}
          aoFechar={() => setPropostaDe(null)}
          aoGerar={(query) => {
            window.open(`/api/admin/empresas/${propostaDe.id}/proposta?${query}`, '_blank', 'noopener');
            setPropostaDe(null);
          }}
        />
      )}

      {contrato && (
        <ContratoEmpresa
          edicao={contrato}
          aoMudar={setContrato}
          aoSalvar={salvarContrato}
          aoFechar={() => setContrato(null)}
          salvando={salvando}
        />
      )}

      {dadosDe && <FichaConstrutora id={dadosDe} aoFechar={() => setDadosDe(null)} />}

      <div className="card tabela-caixa">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : lista.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Nenhuma construtora cadastrada ainda.
          </p>
        ) : (
          <table className="tabela">
            <thead>
              <tr>
                <th>Construtora</th>
                <th>CNPJ</th>
                <th>Cidade</th>
                <th>Regime</th>
                <th>Usuários</th>
                <th>Contrato</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lista.map((e) => (
                <tr key={e.id}>
                  <td>{e.nomeFantasia || e.razaoSocial}</td>
                  <td className="mono small">{formatarCnpj(e.cnpj)}</td>
                  <td>{[e.cidade, e.uf].filter(Boolean).join(' / ') || '—'}</td>
                  <td>{REGIMES[e.regimeTributario]}</td>
                  <td className="mono">{e.totalUsuarios ?? 0}</td>
                  <td>
                    <span className="selo selo-neutro">{e.contrato?.nomePacote ?? e.plano}</span>
                    <div className="ajuda">
                      Obras: {e.contrato?.limiteObras ?? 'sem limite'} · Usuários: {e.contrato?.limiteUsuarios ?? 'sem limite'}
                      {e.contrato?.testeFim && <> · Teste até {e.contrato.testeFim.split('-').reverse().join('/')}</>}
                    </div>
                  </td>
                  <td>
                    {!criacaoPeloConta && (
                      <button className="btn btn-link" type="button" onClick={() => setContrato(editarContrato(e))}>
                        Editar contrato
                      </button>
                    )}
                    <button className="btn btn-link" type="button" onClick={() => setDadosDe(e.id)}>
                      Dados
                    </button>
                    <button className="btn btn-link" type="button" onClick={() => setPropostaDe(e)}>
                      Gerar proposta
                    </button>
                    <button
                      className="btn btn-link"
                      type="button"
                      onClick={async () => {
                        setErro('');
                        setAviso('');
                        try {
                          const r = await api<{ url: string; validadeDias: number; diasTeste: number }>(`/admin/empresas/${e.id}/aceite`, { metodo: 'POST' });
                          setAviso(`Link de aceite do período de testes de ${e.nomeFantasia || e.razaoSocial} (${r.diasTeste} dias de teste, válido por ${r.validadeDias} dias): ${r.url}`);
                        } catch (err) {
                          setErro((err as Error).message);
                        }
                      }}
                    >
                      Link de aceite
                    </button>
                    <button className="btn btn-link" type="button" onClick={() => window.open(`/api/admin/empresas/${e.id}/apresentacao`, '_blank', 'noopener')}>
                      Apresentação
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

type Backup = { id: string; criadoEm: string; tipo: 'automatico' | 'manual'; status: 'ok' | 'erro'; tamanhoBytes: number | null; registros: number | null; tabelas: number | null; erro: string | null };

const formatarTamanho = (b: number | null) => (b === null ? '—' : b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Backup completo do sistema: diário às 03:00 (Brasília), guardado no armazenamento, com retenção de 30 dias. */
function BackupsSistema() {
  const [dados, setDados] = useState<{ armazenamentoConfigurado: boolean; backups: Backup[] } | null>(null);
  const [fazendo, setFazendo] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');

  const carregar = useCallback(() => {
    api<{ armazenamentoConfigurado: boolean; backups: Backup[] }>('/admin/backups')
      .then(setDados)
      .catch((e) => setErro((e as Error).message));
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function fazerAgora() {
    setErro('');
    setAviso('');
    setFazendo(true);
    try {
      const r = await api<{ backup: { registros: number; tabelas: number } }>('/admin/backups', { metodo: 'POST' });
      setAviso(`Backup concluído: ${r.backup.registros} registros em ${r.backup.tabelas} tabelas.`);
      carregar();
    } catch (e) {
      setErro((e as Error).message);
      carregar();
    } finally {
      setFazendo(false);
    }
  }

  return (
    <div className="card">
      <div className="cabecalho" style={{ marginBottom: 8 }}>
        <div className="titulo">
          <h2 style={{ margin: 0 }}>Backup do sistema</h2>
          <span className="muted">Todos os dados de todas as construtoras. Backup automático todo dia às 03:00, mantido por 30 dias.</span>
        </div>
        <button className="btn btn-primario" type="button" onClick={fazerAgora} disabled={fazendo || dados?.armazenamentoConfigurado === false}>
          {fazendo ? 'Gerando backup…' : 'Fazer backup agora'}
        </button>
      </div>
      {dados && !dados.armazenamentoConfigurado && (
        <div className="alerta alerta-erro" role="alert">O armazenamento de backups ainda não está configurado no servidor.</div>
      )}
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}
      {!dados ? (
        <p className="muted">Carregando…</p>
      ) : dados.backups.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>Nenhum backup ainda.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="tabela">
            <thead>
              <tr>
                <th>Data</th>
                <th>Tipo</th>
                <th>Situação</th>
                <th className="num">Registros</th>
                <th className="num">Tamanho</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {dados.backups.map((b) => (
                <tr key={b.id}>
                  <td>{new Date(b.criadoEm).toLocaleString('pt-BR')}</td>
                  <td>{b.tipo === 'automatico' ? 'Automático' : 'Manual'}</td>
                  <td>{b.status === 'ok' ? 'Concluído' : <span title={b.erro ?? ''}>Falhou</span>}</td>
                  <td className="num">{b.registros ?? '—'}</td>
                  <td className="num">{formatarTamanho(b.tamanhoBytes)}</td>
                  <td className="acoes">
                    {b.status === 'ok' && <a className="btn" href={`/api/admin/backups/${b.id}/download`} download>Baixar</a>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
