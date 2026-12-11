import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSessao } from '../sessao';
import { ErroApi } from '../api';
import { Logo } from '../componentes/Logo';

/** Tela mostrada quando o aparelho está bloqueado. A senha continua como alternativa. */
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
      const msg = e instanceof ErroApi ? e.message : 'Não foi possível confirmar pelo aparelho. Tente de novo ou entre com a senha.';
      setErro(msg);
    } finally {
      setEnviando(false);
    }
  }

  async function entrarComSenha() {
    await sair();
    navegar('/entrar', { replace: true });
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 16px' }}>
      <div className="card" style={{ width: '100%', maxWidth: 360, display: 'grid', gap: 16, textAlign: 'center' }}>
        <Logo />
        <div>
          <h1 style={{ fontSize: '1.25rem', margin: 0 }}>Desbloqueie o Agrega</h1>
          {usuario && <span className="muted">{usuario.nome}</span>}
        </div>
        {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
        <button className="btn btn-primario" type="button" onClick={aoDesbloquear} disabled={enviando} autoFocus>
          {enviando ? 'Aguardando o aparelho…' : 'Desbloquear'}
        </button>
        <button className="btn btn-secundario" type="button" onClick={entrarComSenha}>
          Entrar com senha
        </button>
      </div>
    </div>
  );
}
