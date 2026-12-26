import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { useSessao } from '../sessao';
import { Logo } from '../componentes/Logo';
import { BotaoDerrubar, loginEmUso } from '../componentes/DerrubarAcesso';
import { biometriaCadastradaAqui, chaveDeAcessoDisponivel, prepararEntrada } from '../componentes/chaveAcesso';
import { acaoDoBotaoBiometria, PASSOS_ATIVAR } from '../componentes/biometriaRegras';

export function Entrar() {
  const { usuario, avisoEncerrado, entrar, entrarComChave } = useSessao();
  const navegar = useNavigate();
  const local = useLocation();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  /** Por onde a entrada foi barrada por login em uso: o botão de derrubar refaz a entrada por ali. */
  const [emUso, setEmUso] = useState<'senha' | 'biometria' | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [comChave, setComChave] = useState(false);
  const [verPassos, setVerPassos] = useState(false);
  const comBiometria = chaveDeAcessoDisponivel();
  const cadastradaAqui = comBiometria && biometriaCadastradaAqui();

  // Busca as opções antes do toque: no iPhone, o rosto ou a digital só abre se o pedido sair direto do toque.
  useEffect(() => {
    if (cadastradaAqui) prepararEntrada().catch(() => {});
  }, [cadastradaAqui]);

  if (usuario) return <Navigate to="/" replace />;

  function limparAviso() {
    setErro('');
    setEmUso(null);
  }

  /** O botão de derrubar vale para o e-mail e a senha que foram barrados: mudou, ele some com a mensagem. */
  function aoMudarCredencial() {
    if (emUso) limparAviso();
  }

  function aoEnviar(e: FormEvent) {
    e.preventDefault();
    limparAviso();
    void entrarComSenha(false);
  }

  async function entrarComSenha(derrubar: boolean) {
    setEnviando(true);
    try {
      await entrar(email, senha, derrubar);
      const destino = (local.state as { de?: string } | null)?.de ?? '/';
      navegar(destino, { replace: true });
    } catch (err) {
      setErro((err as Error).message);
      setEmUso(loginEmUso(err) ? 'senha' : null);
    } finally {
      setEnviando(false);
    }
  }

  // Sem biometria ativada neste aparelho, o botão mostra os passos: abrir a janela do iPhone só diria que não há chave-senha.
  function aoTocarBiometria() {
    if (acaoDoBotaoBiometria({ cadastradaAqui }) === 'entrar') return void aoEntrarComChave();
    limparAviso();
    const abrir = !verPassos;
    setVerPassos(abrir);
    if (abrir) prepararEntrada().catch(() => {});
  }

  async function aoEntrarComChave(derrubar = false) {
    if (!derrubar) limparAviso();
    setComChave(true);
    try {
      await entrarComChave(derrubar);
      navegar((local.state as { de?: string } | null)?.de ?? '/', { replace: true });
    } catch (err) {
      setErro((err as Error).message);
      setEmUso(loginEmUso(err) ? 'biometria' : null);
    } finally {
      setComChave(false);
    }
  }

  return (
    <div className="tela-entrar com-resumo">
      <section className="resumo">
        <Logo tamanho={42} letra={28} />
        <span className="resumo-produto">ERP para construtoras</span>
        <h2>A obra, o orçamento e o financeiro conversando entre si.</h2>
        <p>Planejamento e cronograma, orçamento integrado (orçado x realizado), medições físicas e diário de obra, com o financeiro no mesmo sistema.</p>
      </section>
      <div className="caixa">
        <form className="card form" onSubmit={aoEnviar} noValidate>
          <h1 className="titulo-entrar">Entrar</h1>
          {erro && (
            <div className="alerta alerta-erro" role="alert">
              {erro}
            </div>
          )}
          {emUso && <BotaoDerrubar aoTocar={() => void (emUso === 'senha' ? entrarComSenha(true) : aoEntrarComChave(true))} desabilitado={enviando || comChave} />}
          {!erro && avisoEncerrado && <div className="alerta alerta-info" role="status">{avisoEncerrado}</div>}
          <div className="campo">
            <label htmlFor="entrar-email">E-mail</label>
            <input id="entrar-email" type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => { aoMudarCredencial(); setEmail(e.target.value); }} required />
          </div>
          <div className="campo">
            <label htmlFor="entrar-senha">Senha</label>
            <input id="entrar-senha" type="password" autoComplete="current-password" value={senha} onChange={(e) => { aoMudarCredencial(); setSenha(e.target.value); }} required />
          </div>
          <button className="btn btn-primario btn-bloco" type="submit" disabled={enviando || !email || !senha}>
            {enviando ? 'Entrando…' : 'Entrar'}
          </button>
          {comBiometria && (
            <>
              <button className="btn btn-secundario btn-bloco" type="button" onClick={aoTocarBiometria} disabled={enviando || comChave} aria-expanded={cadastradaAqui ? undefined : verPassos}>
                {comChave ? 'Aguardando o aparelho…' : 'Entrar com biometria'}
              </button>
              {cadastradaAqui ? (
                <span className="small muted">Use a digital ou o rosto do celular.</span>
              ) : verPassos ? (
                <div className="alerta alerta-info passos-biometria" role="region" aria-label="Ative a biometria neste aparelho">
                  <b>Ative a biometria neste aparelho</b>
                  <ol>
                    {PASSOS_ATIVAR.map((p) => <li key={p}>{p}</li>)}
                  </ol>
                  <button type="button" className="btn btn-link small" onClick={() => void aoEntrarComChave()} disabled={comChave}>
                    Já ativei neste aparelho
                  </button>
                </div>
              ) : (
                <span className="small muted">Ainda não ativada neste aparelho.</span>
              )}
            </>
          )}
          <Link className="small" to="/esqueci">Esqueci minha senha</Link>
        </form>
      </div>
    </div>
  );
}
