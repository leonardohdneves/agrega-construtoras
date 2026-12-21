// Depois de entrar com a senha no celular: oferece ativar o rosto ou a digital para as próximas vezes.
import { useEffect, useState } from 'react';
import { useSessao } from '../sessao';
import { cadastrarChaveDeAcesso, encerrarOferta, oferecerAtivarAgora, prepararCadastro } from './chaveAcesso';

export function OfertaBiometria() {
  const { usuario, termosPendente } = useSessao();
  const [aberta, setAberta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [pronto, setPronto] = useState(false);

  useEffect(() => {
    if (!usuario || termosPendente) return;
    let ativo = true;
    oferecerAtivarAgora().then((sim) => {
      if (!ativo || !sim) return;
      setAberta(true);
      prepararCadastro().catch(() => {});
    });
    return () => {
      ativo = false;
    };
  }, [usuario, termosPendente]);

  if (!aberta || !usuario) return null;

  async function ativar() {
    setErro('');
    setOcupado(true);
    try {
      await cadastrarChaveDeAcesso('');
      encerrarOferta(false);
      setPronto(true);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  function fechar(dispensou: boolean) {
    encerrarOferta(dispensou);
    setAberta(false);
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="titulo-biometria" style={{ position: 'fixed', inset: 0, zIndex: 99998, background: 'rgba(20,23,28,.6)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div className="cartao" style={{ background: '#fff', color: '#1F2328', borderRadius: 16, maxWidth: 420, padding: 24 }}>
        <h2 id="titulo-biometria" style={{ margin: '0 0 8px' }}>Entrar com o rosto ou a digital?</h2>
        {pronto ? (
          <>
            <p>Pronto. Na próxima vez, toque em <b>Entrar com biometria</b> na tela de entrada.</p>
            <button type="button" className="btn btn-primario" onClick={() => setAberta(false)}>Fechar</button>
          </>
        ) : (
          <>
            <p>Ative a biometria neste aparelho para não digitar a senha nas próximas vezes. A senha continua valendo.</p>
            {erro && <p role="alert" style={{ color: '#B42323' }}>{erro}</p>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primario" disabled={ocupado} onClick={ativar}>{ocupado ? 'Aguardando o aparelho…' : 'Ativar biometria'}</button>
              <button type="button" className="btn" disabled={ocupado} onClick={() => fechar(true)}>Agora não</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
