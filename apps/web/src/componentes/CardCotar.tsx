// Painel do comprador: solicitações finalizadas (insumos e serviços) que esperam cotação. Saem quando a cotação é criada.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatarData, formatarDataHora } from '../api';
import { numeroDoc, type SolicitacaoResumo } from './Suprimentos';

export function CardCotar() {
  const [lista, setLista] = useState<SolicitacaoResumo[] | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    const carregar = () =>
      api<{ solicitacoes: SolicitacaoResumo[] }>('/sup/solicitacoes?status=finalizada')
        .then((r) => { setLista(r.solicitacoes); setErro(''); })
        .catch((e) => setErro((e as Error).message));
    carregar();
    // Quem deixa o app aberto vê o aviso novo ao voltar para a janela.
    window.addEventListener('focus', carregar);
    return () => window.removeEventListener('focus', carregar);
  }, []);

  return (
    <section className="card cartao-aprovacoes">
      <div className="cartao-topo">
        <h2>
          Solicitações para cotar
          {!!lista?.length && <span className="selo selo-aviso" style={{ marginLeft: 8 }}>{lista.length}</span>}
        </h2>
        <Link to="/sup/cotacoes" className="small">Ver cotações</Link>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {!lista ? (
        !erro && <p className="muted" style={{ margin: 0 }}>Carregando…</p>
      ) : lista.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>Nada aguardando cotação.</p>
      ) : (
        <ul className="lista-aprovacoes">
          {lista.map((s) => (
            <li key={s.id}>
              <div className="aprov-texto">
                <Link to={`/sup/solicitacoes/${s.id}`}><b>{s.tipo === 'servico' ? 'Serviços' : 'Insumos'} nº {numeroDoc(s.numero)}</b></Link>
                {s.obra ? ` · ${s.obra.codigo} · ${s.obra.nome}` : ''}
                {s.urgente && <span className="selo selo-aviso" style={{ marginLeft: 8 }}>Urgente</span>}
                <div className="small muted">
                  {s.solicitante ? `por ${s.solicitante} · ` : ''}
                  {s.finalizadaEm ? `finalizada ${formatarDataHora(s.finalizadaEm)}` : ''}
                  {s.necessidade ? ` · precisa até ${formatarData(s.necessidade)}` : ''}
                </div>
              </div>
              <div className="aprov-acoes">
                <Link className="btn btn-primario" to={`/sup/solicitacoes/${s.id}?cotar=1`}>Cotações e Mapa</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
