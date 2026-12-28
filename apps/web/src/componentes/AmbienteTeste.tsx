// Ambiente de teste do Agrega: o cartão do painel do administrador do sistema e a faixa que fica no alto enquanto se está dentro.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

/** Entrar e sair trocam a empresa e o perfil da sessão: a página recomeça do zero, sem nada da outra na memória. */
const recomecar = () => window.location.assign('/');

export function FaixaTeste({ podeSair }: { podeSair: boolean }) {
  const [erro, setErro] = useState('');
  async function sairDoTeste() {
    try {
      await api('/ambiente-teste/sair', { metodo: 'POST' });
      recomecar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }
  return (
    <div className="faixa-teste nao-imprimir" role="status">
      <span>
        <strong>Ambiente de teste</strong>
        <span className="resto">. Nada é cobrado e nenhuma mensagem sai.</span>
        {erro && ` ${erro}`}
      </span>
      {podeSair && <button type="button" onClick={sairDoTeste}>Sair do teste</button>}
    </div>
  );
}

export function CartaoAmbienteTeste() {
  const [situacao, setSituacao] = useState<{ criado: boolean; ligado: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');

  const carregar = useCallback(() => {
    api<{ criado: boolean; ligado: boolean }>('/ambiente-teste').then(setSituacao).catch((e) => setErro((e as Error).message));
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function fazer(acao: 'entrar' | 'ligar' | 'desligar') {
    if (acao === 'desligar' && !window.confirm('Desligar o ambiente de teste? Quem está nele sai agora. Os dados ficam guardados, e você pode ligar de novo quando quiser.')) return;
    setErro('');
    setOcupado(true);
    try {
      await api(`/ambiente-teste/${acao}`, { metodo: 'POST' });
      if (acao === 'entrar') return recomecar();
      carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }

  return (
    <div className="card">
      <div className="cabecalho">
        <div className="titulo">
          <h2 style={{ margin: 0 }}>Ambiente de teste</h2>
          <span className="muted">
            Experimente o ERP inteiro sem empresa contratada: obras, compras, financeiro e relatórios. Nada é cobrado, nenhuma mensagem sai e, lá dentro, os clientes não aparecem.
          </span>
        </div>
        <div className="acoes">
          {situacao?.criado && situacao.ligado && <button className="btn btn-secundario" type="button" disabled={ocupado} onClick={() => fazer('desligar')}>Desligar</button>}
          {situacao && (situacao.ligado
            ? <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => fazer('entrar')}>Entrar no ambiente de teste</button>
            : <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => fazer('ligar')}>Ligar</button>)}
        </div>
      </div>
      {situacao && !situacao.ligado && <p style={{ margin: '10px 0 0' }}><strong>Desligado.</strong> Os dados estão guardados e ninguém entra.</p>}
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
    </div>
  );
}
