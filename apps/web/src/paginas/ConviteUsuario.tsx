import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useSessao } from '../sessao';
import { Logo } from '../componentes/Logo';
import { BotaoDerrubar, loginEmUso } from '../componentes/DerrubarAcesso';

/** Convite por e-mail: a pessoa vê quem a convidou, cria a própria senha e já entra. */
export function ConviteUsuario() {
  const { token = '' } = useParams();
  const navegar = useNavigate();
  const { entrar, recarregar } = useSessao();
  const [convite, setConvite] = useState<{ nome: string; email: string; empresa: string } | null>(null);
  const [senha, setSenha] = useState('');
  const [repita, setRepita] = useState('');
  const [erro, setErro] = useState('');
  const [invalido, setInvalido] = useState('');
  const [emUso, setEmUso] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    api<{ convite: { nome: string; email: string; empresa: string } }>(`/auth/convite/${encodeURIComponent(token)}`)
      .then((r) => setConvite(r.convite))
      .catch((e) => setInvalido((e as Error).message));
  }, [token]);

  async function criar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setEmUso(false);
    if (senha !== repita) return setErro('As senhas não são iguais.');
    setEnviando(true);
    try {
      await api(`/auth/convite/${encodeURIComponent(token)}/aceitar`, { metodo: 'POST', corpo: { senha } });
      await recarregar();
      navegar('/', { replace: true });
    } catch (err) {
      setErro((err as Error).message);
      setEmUso(loginEmUso(err));
    } finally {
      setEnviando(false);
    }
  }

  function mudarSenha(nova: string) {
    if (emUso) {
      setErro('');
      setEmUso(false);
    }
    setSenha(nova);
  }

  // O convite já foi gasto e a senha, criada: derrubar o outro acesso é uma entrada com o e-mail e a senha nova.
  async function derrubar() {
    setEnviando(true);
    try {
      await entrar(convite!.email, senha, true);
      navegar('/', { replace: true });
    } catch (e) {
      setErro((e as Error).message);
      setEmUso(loginEmUso(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="tela-entrar">
      <div className="caixa">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Logo tamanho={36} />
          <span className="muted">ERP para construtoras</span>
        </div>
        {invalido ? (
          <div className="card form">
            <h1 style={{ fontSize: 26 }}>Convite indisponível</h1>
            <div className="alerta alerta-erro" role="alert">{invalido}</div>
            <a className="btn btn-secundario btn-bloco" href="/entrar">Ir para a entrada</a>
          </div>
        ) : !convite ? (
          <p className="muted">Carregando convite…</p>
        ) : (
          <form className="card form" onSubmit={criar} noValidate>
            <h1 style={{ fontSize: 26 }}>Crie sua senha</h1>
            <p className="muted">
              Olá, {convite.nome.split(' ')[0]}. Você foi convidado(a) para o Agrega{convite.empresa ? ` da ${convite.empresa}` : ''}. Escolha uma senha para entrar.
            </p>
            {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
            {emUso && <BotaoDerrubar aoTocar={() => void derrubar()} desabilitado={enviando} />}
            <div className="campo">
              <label htmlFor="cv-email">E-mail</label>
              <input id="cv-email" type="email" value={convite.email} readOnly autoComplete="username" />
            </div>
            <div className="campo">
              <label htmlFor="cv-senha">Senha</label>
              <input id="cv-senha" type="password" autoComplete="new-password" value={senha} onChange={(e) => mudarSenha(e.target.value)} required />
              <span className="ajuda">Mínimo de 8 caracteres.</span>
            </div>
            <div className="campo">
              <label htmlFor="cv-repita">Repita a senha</label>
              <input id="cv-repita" type="password" autoComplete="new-password" value={repita} onChange={(e) => setRepita(e.target.value)} required />
            </div>
            <button className="btn btn-primario btn-bloco" type="submit" disabled={enviando || !senha || !repita}>
              {enviando ? 'Entrando…' : 'Criar senha e entrar'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
