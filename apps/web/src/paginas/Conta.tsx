import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, formatarData, NOMES_PERFIL } from '../api';
import { cadastrarChaveDeAcesso, chaveDeAcessoDisponivel } from '../componentes/chaveAcesso';
import { useSessao } from '../sessao';

type ChaveAcesso = { id: string; nome: string; criadoEm: string; ultimoUso: string | null };

/** Chaves de acesso da pessoa: entrar com biometria, PIN ou chave do aparelho, sem digitar a senha. */
function ChavesDeAcesso() {
  const [chaves, setChaves] = useState<ChaveAcesso[] | null>(null);
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const carregar = useCallback(() => {
    api<{ chaves: ChaveAcesso[] }>('/auth/passkeys').then((r) => setChaves(r.chaves)).catch((e) => setErro((e as Error).message));
  }, []);
  useEffect(carregar, [carregar]);

  async function cadastrar() {
    setErro('');
    setOk('');
    setOcupado(true);
    try {
      await cadastrarChaveDeAcesso(nome.trim());
      setNome('');
      setOk('Chave de acesso cadastrada. Na próxima vez, use "Entrar com biometria ou chave de acesso".');
      carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function remover(c: ChaveAcesso) {
    if (!window.confirm(`Remover a chave "${c.nome}"? Esse aparelho deixa de entrar com biometria; a senha continua valendo.`)) return;
    setErro('');
    setOk('');
    try {
      await api(`/auth/passkeys/${c.id}`, { metodo: 'DELETE' });
      carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <section className="card form" style={{ maxWidth: 520 }}>
      <h2>Entrar com biometria</h2>
      <p className="small muted" style={{ margin: 0 }}>Cadastre este aparelho para entrar com a digital, o rosto ou o PIN do celular, sem digitar e-mail e senha. A senha continua valendo.</p>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {ok && <div className="alerta alerta-ok" role="status">{ok}</div>}
      {chaves !== null && chaves.length === 0 && <p className="small muted">Nenhuma chave cadastrada.</p>}
      {chaves !== null && chaves.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
          {chaves.map((c) => (
            <li key={c.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
              <span>
                {c.nome}
                <span className="small muted" style={{ display: 'block' }}>Cadastrada em {formatarData(c.criadoEm.slice(0, 10))}{c.ultimoUso ? ` · último uso em ${formatarData(c.ultimoUso.slice(0, 10))}` : ' · ainda não usada'}</span>
              </span>
              <button className="btn btn-link" type="button" onClick={() => remover(c)}>Remover</button>
            </li>
          ))}
        </ul>
      )}
      {chaveDeAcessoDisponivel() ? (
        <>
          <div className="campo">
            <label htmlFor="chave-nome">Nome do aparelho (opcional)</label>
            <input id="chave-nome" maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Celular da obra" />
          </div>
          <div className="acoes">
            <button className="btn btn-primario" type="button" onClick={cadastrar} disabled={ocupado}>{ocupado ? 'Aguardando o aparelho…' : 'Cadastrar este aparelho'}</button>
          </div>
        </>
      ) : (
        <p className="small muted">Este navegador não oferece chave de acesso. Abra o Agrega no celular, pelo Chrome ou Safari.</p>
      )}
    </section>
  );
}

export function Conta() {
  const { usuario, sair, recarregar } = useSessao();
  const navegar = useNavigate();
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [salvando, setSalvando] = useState(false);
  if (!usuario) return null;

  async function trocar(ev: FormEvent) {
    ev.preventDefault();
    setErro('');
    setOk('');
    setSalvando(true);
    try {
      const eraProvisoria = !!usuario?.senhaProvisoria;
      await api('/auth/senha', { metodo: 'PUT', corpo: { senhaAtual: atual, novaSenha: nova } });
      setAtual('');
      setNova('');
      setOk('Senha alterada.');
      await recarregar();
      if (eraProvisoria) navegar('/');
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
          <h1>Minha conta</h1>
          <span className="muted">
            {usuario.nome} · {usuario.email} · {NOMES_PERFIL[usuario.perfil]}
          </span>
        </div>
      </div>
      <form className="card form" onSubmit={trocar} style={{ maxWidth: 520 }}>
        <h2>Trocar senha</h2>
        {usuario.senhaProvisoria && (
          <div className="alerta alerta-aviso" role="alert">
            Este é o seu primeiro acesso. Troque a senha inicial para continuar usando o Agrega.
          </div>
        )}
        {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
        {ok && <div className="alerta alerta-ok" role="status">{ok}</div>}
        <div className="campo">
          <label htmlFor="conta-atual">Senha atual</label>
          <input id="conta-atual" type="password" autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} />
        </div>
        <div className="campo">
          <label htmlFor="conta-nova">Nova senha</label>
          <input id="conta-nova" type="password" autoComplete="new-password" value={nova} onChange={(e) => setNova(e.target.value)} />
          <span className="ajuda">Mínimo de 8 caracteres.</span>
        </div>
        <div className="acoes">
          <button className="btn btn-primario" type="submit" disabled={salvando || !atual || !nova}>
            {salvando ? 'Salvando…' : 'Trocar senha'}
          </button>
        </div>
      </form>
      <ChavesDeAcesso />
      <div>
        <button
          className="btn btn-secundario"
          type="button"
          onClick={async () => {
            await sair();
            navegar('/entrar');
          }}
        >
          Sair do Agrega
        </button>
      </div>
    </>
  );
}
