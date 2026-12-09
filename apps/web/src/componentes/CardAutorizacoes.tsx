// Painel do dono e do gestor: autorizações de pagamento que pedem ação (aguardando aprovação) ou que já foram
// aprovadas e ainda não foram pagas. O resto fica na tela de Autorizações de pagamento.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatarData, formatarMoeda } from '../api';
import { SELO_AUTORIZACAO, numeroDoc, type AutorizacaoResumo } from './Suprimentos';

export function CardAutorizacoes() {
  const [itens, setItens] = useState<AutorizacaoResumo[] | null>(null);
  const [semNota, setSemNota] = useState(0);
  useEffect(() => {
    api<{ autorizacoes: AutorizacaoResumo[] }>('/sup/autorizacoes')
      .then((r) => setItens(r.autorizacoes.filter((a) => a.status === 'aguardando_aprovacao' || (a.status === 'aprovada' && !a.pago))))
      .catch(() => setItens(null));
    // Medições aprovadas que esperam a nota e o pedido de autorização do pagamento.
    api<{ medicoes: unknown[] }>('/sup/medicoes?status=autorizar').then((r) => setSemNota(r.medicoes.length)).catch(() => setSemNota(0));
  }, []);
  if (!itens) return null;
  const aprovar = itens.filter((a) => a.status === 'aguardando_aprovacao');
  const pagar = itens.filter((a) => a.status === 'aprovada');
  const soma = (l: AutorizacaoResumo[]) => l.reduce((s, a) => s + a.liquido, 0);
  return (
    <section className="card cartao-aprovacoes">
      <div className="cartao-topo">
        <h2>
          Autorizações de pagamento
          {itens.length > 0 && <span className="selo selo-aviso" style={{ marginLeft: 8 }}>{itens.length}</span>}
        </h2>
        <Link to="/sup/autorizacoes" className="small">Ver todas</Link>
      </div>
      {semNota > 0 && (
        <p className="small" style={{ marginTop: 0 }}>
          <Link to="/sup/medicoes?status=autorizar"><b>{semNota} medição{semNota > 1 ? 'ões aprovadas aguardam' : ' aprovada aguarda'} nota e pedido de autorização de pagamento</b></Link>
        </p>
      )}
      {itens.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>Nenhuma autorização esperando aprovação ou pagamento.</p>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>
            {aprovar.length > 0 && `${aprovar.length} para aprovar (${formatarMoeda(soma(aprovar))})`}
            {aprovar.length > 0 && pagar.length > 0 && ' · '}
            {pagar.length > 0 && `${pagar.length} aprovada${pagar.length > 1 ? 's' : ''} a pagar (${formatarMoeda(soma(pagar))})`}
          </p>
          <ul className="lista-simples" style={{ margin: 0, paddingLeft: 0, listStyle: 'none' }}>
            {itens.slice(0, 5).map((a) => (
              <li key={a.id} style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'baseline', padding: '6px 0', borderTop: '1px solid var(--border)' }}>
                <span>
                  <Link to={`/sup/autorizacoes/${a.id}`}><b>Nº {numeroDoc(a.numero)}</b></Link> · {a.fornecedor}
                  <span className="muted small"> · vence {formatarData(a.vencimento)}</span>
                </span>
                <span style={{ whiteSpace: 'nowrap' }}>
                  <span className="mono">{formatarMoeda(a.liquido)}</span> <span className={`selo ${SELO_AUTORIZACAO[a.status].classe}`}>{SELO_AUTORIZACAO[a.status].texto}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
