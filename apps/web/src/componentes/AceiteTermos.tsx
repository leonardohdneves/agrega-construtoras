// Tela de aceite dos Termos de Uso e da Política de Privacidade: aparece até a pessoa aceitar a versão em vigor.
import { useState } from 'react';
import { api } from '../api';
import { useSessao } from '../sessao';

export function AceiteTermos() {
  const { usuario, termosPendente, recarregar } = useSessao();
  const [aceito, setAceito] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  if (!usuario || !termosPendente) return null;
  async function continuar() {
    setEnviando(true);
    setErro('');
    try {
      await api('/auth/aceitar-termos', { corpo: { aceite: true } });
      await recarregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível registrar o aceite.');
      setEnviando(false);
    }
  }
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="titulo-termos" style={{ position: 'fixed', inset: 0, zIndex: 99999, background: 'rgba(20,23,28,.6)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div className="cartao" style={{ background: '#fff', color: '#1F2328', borderRadius: 16, maxWidth: 460, padding: 28 }}>
        <h2 id="titulo-termos" style={{ margin: '0 0 8px' }}>Termos de Uso e Privacidade</h2>
        <p>
          Para continuar, leia e aceite os{' '}
          <a href="https://agregaerp.com.br/termos" target="_blank" rel="noopener noreferrer">Termos de Uso</a> e a{' '}
          <a href="https://agregaerp.com.br/privacidade" target="_blank" rel="noopener noreferrer">Política de Privacidade</a>.
        </p>
        <label style={{ display: 'flex', gap: 10, margin: '14px 0', alignItems: 'flex-start' }}>
          <input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} style={{ marginTop: 3 }} />
          <span>Li e aceito.</span>
        </label>
        {erro && <p role="alert" style={{ color: '#B42323' }}>{erro}</p>}
        <button type="button" className="btn btn-primario" disabled={!aceito || enviando} onClick={continuar}>Continuar</button>
      </div>
    </div>
  );
}
