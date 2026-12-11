import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, ErroApi, NOMES_PERFIL } from '../api';
import { useSessao } from '../sessao';
import { biometriaDisponivel } from '../lib/webauthn';

export function Conta() {
  const { usuario, sair, recarregar, aparelho, ativarAparelho, desativarAparelho } = useSessao();
  const navegar = useNavigate();
  const local = useLocation();
  const pedido = (local.state as { ativarBiometria?: boolean; destino?: string } | null) ?? null;
  const [biometria, setBiometria] = useState<boolean | null>(null);
  const [aparelhoErro, setAparelhoErro] = useState('');
  const [aparelhoOk, setAparelhoOk] = useState('');
  const [aparelhoSalvando, setAparelhoSalvando] = useState(false);
  const [ocultarConvite, setOcultarConvite] = useState(false);
  useEffect(() => {
    biometriaDisponivel().then(setBiometria);
  }, []);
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
      <section className="card form" style={{ maxWidth: 520 }} aria-labelledby="conta-aparelho">
        <h2 id="conta-aparelho">Desbloqueio neste aparelho</h2>
        {pedido?.ativarBiometria && !aparelho.cadastrado && biometria && !ocultarConvite && (
          <div className="alerta alerta-aviso" role="status">
            Recomendado: ative o desbloqueio por Face ID, Touch ID ou PIN deste aparelho. A senha continua valendo como alternativa.
          </div>
        )}
        {aparelhoErro && <div className="alerta alerta-erro" role="alert">{aparelhoErro}</div>}
        {aparelhoOk && <div className="alerta alerta-ok" role="status">{aparelhoOk}</div>}
        {biometria === false && (
          <p className="ajuda">Este navegador ou aparelho não tem desbloqueio por biometria ou PIN disponível.</p>
        )}
        {biometria && aparelho.cadastrado && (
          <p className="ajuda">
            Ativo neste aparelho. Depois de 30 minutos sem uso, o Agrega pede o desbloqueio ao reabrir. A senha continua valendo.
          </p>
        )}
        {biometria && !aparelho.cadastrado && (
          <p className="ajuda">Não ativo neste aparelho. Quando ativo, o Agrega pede o desbloqueio ao reabrir depois de 30 minutos sem uso.</p>
        )}
        <div className="acoes">
          {biometria && !aparelho.cadastrado && (
            <button
              className="btn btn-primario"
              type="button"
              disabled={aparelhoSalvando}
              onClick={async () => {
                setAparelhoErro('');
                setAparelhoOk('');
                setAparelhoSalvando(true);
                try {
                  await ativarAparelho();
                  setAparelhoOk('Desbloqueio ativado neste aparelho.');
                  if (pedido?.destino) navegar(pedido.destino, { replace: true });
                } catch (e) {
                  setAparelhoErro(
                    e instanceof ErroApi ? e.message : 'Não foi possível ativar agora. Tente de novo, ou continue usando a senha.',
                  );
                } finally {
                  setAparelhoSalvando(false);
                }
              }}
            >
              {aparelhoSalvando ? 'Aguardando o aparelho…' : 'Ativar neste aparelho'}
            </button>
          )}
          {aparelho.cadastrado && (
            <button
              className="btn btn-secundario"
              type="button"
              disabled={aparelhoSalvando}
              onClick={async () => {
                setAparelhoErro('');
                setAparelhoOk('');
                setAparelhoSalvando(true);
                try {
                  await desativarAparelho();
                  setAparelhoOk('Desbloqueio desativado neste aparelho.');
                } catch (e) {
                  setAparelhoErro(e instanceof ErroApi ? e.message : 'Não foi possível desativar agora.');
                } finally {
                  setAparelhoSalvando(false);
                }
              }}
            >
              Desativar neste aparelho
            </button>
          )}
          {pedido?.ativarBiometria && !aparelho.cadastrado && (
            <button className="btn btn-secundario" type="button" onClick={() => { setOcultarConvite(true); if (pedido.destino) navegar(pedido.destino, { replace: true }); }}>
              Agora não
            </button>
          )}
        </div>
      </section>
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
