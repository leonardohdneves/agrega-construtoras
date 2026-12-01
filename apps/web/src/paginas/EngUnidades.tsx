import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { esquecerUnidades, type Unidade } from '../componentes/SelectUnidade';

type Edicao = { id: string | null; sigla: string; nome: string; apelidos: string; ativo: boolean };
const VAZIA: Edicao = { id: null, sigla: '', nome: '', apelidos: '', ativo: true };
const lista = (t: string) => t.split(',').map((x) => x.trim()).filter(Boolean);

/** Cadastro de unidades: referência das listas de unidade em todo o sistema. */
export function EngUnidades() {
  const [unidades, setUnidades] = useState<Unidade[] | null>(null);
  const [semCadastro, setSemCadastro] = useState<{ sigla: string; usos: number }[]>([]);
  const [nova, setNova] = useState<Edicao>(VAZIA);
  const [editando, setEditando] = useState<Edicao | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  function carregar() {
    esquecerUnidades();
    api<{ unidades: Unidade[]; semCadastro: { sigla: string; usos: number }[] }>('/eng/unidades')
      .then((r) => {
        setUnidades(r.unidades);
        setSemCadastro(r.semCadastro);
      })
      .catch((e) => setErro((e as Error).message));
  }
  useEffect(carregar, []);

  async function executar(fn: () => Promise<unknown>, msg: string): Promise<boolean> {
    setErro('');
    setAviso('');
    setOcupado(true);
    try {
      await fn();
      setAviso(msg);
      carregar();
      return true;
    } catch (e) {
      setErro((e as Error).message);
      return false;
    } finally {
      setOcupado(false);
    }
  }

  const corpo = (e: Edicao) => ({ sigla: e.sigla, nome: e.nome, apelidos: lista(e.apelidos), ativo: e.ativo });

  async function adicionar(e: FormEvent) {
    e.preventDefault();
    if (await executar(() => api('/eng/unidades', { metodo: 'POST', corpo: corpo(nova) }), `Unidade "${nova.sigla}" criada.`)) setNova(VAZIA);
  }

  async function salvar() {
    if (!editando) return;
    const antiga = unidades?.find((u) => u.id === editando.id);
    if (antiga && antiga.sigla !== editando.sigla && antiga.usos && !window.confirm(`Mudar a sigla "${antiga.sigla}" para "${editando.sigla}"? Os insumos das obras e das tabelas próprias passam a usar a nova sigla.`)) return;
    if (await executar(() => api(`/eng/unidades/${editando.id}`, { metodo: 'PUT', corpo: corpo(editando) }), 'Unidade atualizada.')) setEditando(null);
  }

  async function excluir(u: Unidade) {
    if (!window.confirm(`Excluir a unidade "${u.sigla}"?`)) return;
    await executar(() => api(`/eng/unidades/${u.id}`, { metodo: 'DELETE' }), `Unidade "${u.sigla}" excluída.`);
  }

  return (
    <div className="pagina">
      <h1>Unidades</h1>
      <p className="small muted">Referência das listas de unidade do sistema. Em "apelidos", outras grafias da mesma unidade, separadas por vírgula.</p>

      <form onSubmit={adicionar} className="row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', marginBottom: 16 }}>
        <label><span className="small muted">Sigla</span><input value={nova.sigla} maxLength={20} placeholder="Ex.: m³" onChange={(e) => setNova({ ...nova, sigla: e.target.value })} /></label>
        <label style={{ flex: '1 1 220px' }}><span className="small muted">Nome</span><input value={nova.nome} maxLength={60} placeholder="Ex.: Metro cúbico" onChange={(e) => setNova({ ...nova, nome: e.target.value })} /></label>
        <label style={{ flex: '1 1 220px' }}><span className="small muted">Apelidos</span><input value={nova.apelidos} placeholder="Ex.: m3, mc" onChange={(e) => setNova({ ...nova, apelidos: e.target.value })} /></label>
        <button className="btn btn-primario" type="submit" disabled={ocupado || !nova.sigla.trim()}>Criar unidade</button>
      </form>

      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}
      {unidades === null && !erro && <p className="muted">Carregando…</p>}

      {unidades && (
        <div className="tabela-wrap">
          <table className="tabela">
            <thead>
              <tr><th>Sigla</th><th>Nome</th><th>Apelidos</th><th className="n">Itens que usam</th><th>Situação</th><th /></tr>
            </thead>
            <tbody>
              {unidades.map((u) =>
                editando?.id === u.id ? (
                  <tr key={u.id}>
                    <td><input aria-label="Sigla" value={editando.sigla} maxLength={20} onChange={(e) => setEditando({ ...editando, sigla: e.target.value })} /></td>
                    <td><input aria-label="Nome" value={editando.nome} maxLength={60} onChange={(e) => setEditando({ ...editando, nome: e.target.value })} /></td>
                    <td><input aria-label="Apelidos" value={editando.apelidos} onChange={(e) => setEditando({ ...editando, apelidos: e.target.value })} /></td>
                    <td className="n">{u.usos}</td>
                    <td>
                      <label className="marcar"><input type="checkbox" checked={editando.ativo} onChange={(e) => setEditando({ ...editando, ativo: e.target.checked })} /><span>Ativa</span></label>
                    </td>
                    <td className="acoes">
                      <button className="btn btn-primario" type="button" disabled={ocupado || !editando.sigla.trim()} onClick={salvar}>Salvar</button>
                      <button className="btn" type="button" onClick={() => setEditando(null)}>Cancelar</button>
                    </td>
                  </tr>
                ) : (
                  <tr key={u.id}>
                    <td><b>{u.sigla}</b></td>
                    <td>{u.nome}</td>
                    <td className="small muted">{u.apelidos.join(', ')}</td>
                    <td className="n">{u.usos}</td>
                    <td>{u.ativo ? 'Ativa' : 'Inativa'}</td>
                    <td className="acoes">
                      <button className="btn" type="button" onClick={() => setEditando({ id: u.id, sigla: u.sigla, nome: u.nome, apelidos: u.apelidos.join(', '), ativo: u.ativo })}>Editar</button>
                      <button className="btn" type="button" disabled={ocupado || u.usos > 0} title={u.usos ? 'Em uso: inative em vez de excluir' : undefined} onClick={() => excluir(u)}>Excluir</button>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}

      {semCadastro.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Usadas nos itens e fora do cadastro</h2>
          <p className="small muted">Vieram de importações. Cadastre a unidade ou inclua a grafia como apelido de uma existente.</p>
          <div className="acoes" style={{ flexWrap: 'wrap' }}>
            {semCadastro.map((x) => (
              <button key={x.sigla} className="btn" type="button" onClick={() => { setNova({ ...VAZIA, sigla: x.sigla.slice(0, 20) }); window.scrollTo({ top: 0 }); }}>
                {x.sigla} ({x.usos})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
