import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Logo } from '../componentes/Logo';

/** "Esqueci a senha": 1) e-mail, 2) código de 6 dígitos + nova senha. */
export function EsqueciSenha() {
  const navegar = useNavigate();
  const [passo, setPasso] = useState<1 | 2>(1);
  const [email, setEmail] = useState('');
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  const [repita, setRepita] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function pedir(e?: FormEvent) {
    e?.preventDefault();
    setErro('');
    setAviso('');
    setEnviando(true);
    try {
      await api('/api/auth/esqueci', { metodo: 'POST', corpo: { email: email.trim().toLowerCase() } });
      setPasso(2);
      setAviso('Se o e-mail estiver cadastrado, enviamos um código de 6 números. Ele vale por 15 minutos.');
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  async function trocar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    if (senha !== repita) return setErro('As senhas não são iguais.');
    setEnviando(true);
    try {
      await api('/api/auth/redefinir', { metodo: 'POST', corpo: { email: email.trim().toLowerCase(), codigo, novaSenha: senha } });
      navegar('/entrar', { replace: true });
    } catch (err) {
      setErro((err as Error).message);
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
        <form className="card form" onSubmit={passo === 1 ? pedir : trocar} noValidate>
          <h1 style={{ fontSize: 26 }}>Esqueci a senha</h1>
          {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
          {aviso && <div className="alerta" role="status">{aviso}</div>}
          <div className="campo">
            <label htmlFor="esq-email">E-mail</label>
            <input id="esq-email" type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={passo === 2} required />
          </div>
          {passo === 2 && (
            <>
              <div className="campo">
                <label htmlFor="esq-codigo">Código de 6 números</label>
                <input id="esq-codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} required />
              </div>
              <div className="campo">
                <label htmlFor="esq-senha">Nova senha</label>
                <input id="esq-senha" type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} required />
              </div>
              <div className="campo">
                <label htmlFor="esq-repita">Repita a nova senha</label>
                <input id="esq-repita" type="password" autoComplete="new-password" value={repita} onChange={(e) => setRepita(e.target.value)} required />
              </div>
            </>
          )}
          <button className="btn btn-primario btn-bloco" type="submit" disabled={enviando || !email || (passo === 2 && (codigo.length !== 6 || !senha || !repita))}>
            {enviando ? 'Aguarde…' : passo === 1 ? 'Enviar código' : 'Trocar a senha'}
          </button>
          {passo === 2 && (
            <button className="btn btn-secundario btn-bloco" type="button" onClick={() => pedir()} disabled={enviando}>Reenviar código</button>
          )}
          <Link className="small" to="/entrar">Voltar para o login</Link>
        </form>
      </div>
    </div>
  );
}
