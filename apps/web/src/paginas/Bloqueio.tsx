import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSessao } from '../sessao';
import { ErroApi } from '../api';
import { Logo } from '../componentes/Logo';

/** Tela mostrada quando o aparelho está bloqueado (passaram 30 min sem desbloqueio). A senha continua como alternativa. */
export function Bloqueio() {
  const { usuario, desbloquear, sair } = useSessao();
  const navegar = useNavigate();
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function aoDesbloquear() {
    setErro('');
    setEnviando(true);
    try {
      await desbloquear();
    } catch (e) {
      setErro(e instanceof ErroApi || e instanceof Error ? e.message : 'Não foi possível desbloquear. Tente de novo ou entre com a senha.');
    } finally {
      setEnviando(false);
    }
  }

  async function entrarComSenha() {
    await sair();
    navegar('/entrar', { replace: true });
  }

  return (
    <div className="tela-entrar">
      <div className="caixa">
        <Logo />
        <h1 style={{ fontSize: '1.25rem', margin: '8px 0 0' }}>Desbloqueie o Agrega</h1>
        {usuario && <span className="muted">{usuario.nome}</span>}
        {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
        <button className="btn btn-primario btn-bloco" type="button" onClick={aoDesbloquear} disabled={enviando} autoFocus>
          {enviando ? 'Aguardando o aparelho…' : 'Desbloquear com biometria'}
        </button>
        <button className="btn btn-secundario btn-bloco" type="button" onClick={entrarComSenha}>
          Entrar com senha
        </button>
      </div>
    </div>
  );
}
