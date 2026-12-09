// Painel do comprador: pedidos de compra esperando entrega, com os atrasados primeiro, e os que esperam aprovação do gestor.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatarData, formatarMoeda } from '../api';
import { numeroDoc } from './Suprimentos';

type PedidoEntrega = {
  id: string; numero: number; status: string; previsaoEntrega: string | null; atrasado: boolean; diasAtraso: number;
  total: number | null; fornecedor: string; resumo: string | null;
};

const STATUS: Record<string, string> = { aprovado: 'Aprovado', enviado: 'Enviado ao fornecedor', parcial: 'Entrega parcial' };

/** Resumo de compras que o painel usa nos avisos das abas. */
export async function resumoCompras(): Promise<{ cotar: number; atrasados: number }> {
  const [sol, ped] = await Promise.all([
    api<{ solicitacoes: unknown[] }>('/sup/solicitacoes?status=finalizada').then((r) => r.solicitacoes.length).catch(() => 0),
    api<{ pedidos: PedidoEntrega[] }>('/sup/pedidos?status=atrasados').then((r) => r.pedidos.length).catch(() => 0),
  ]);
  return { cotar: sol, atrasados: ped };
}

export function CardEntregas() {
  const [lista, setLista] = useState<PedidoEntrega[] | null>(null);
  const [aprovacao, setAprovacao] = useState(0);
  const [erro, setErro] = useState('');
  useEffect(() => {
    const carregar = () => {
      api<{ pedidos: PedidoEntrega[] }>('/sup/pedidos?status=receber')
        .then((r) => { setLista(r.pedidos); setErro(''); })
        .catch((e) => setErro((e as Error).message));
      api<{ pedidos: unknown[] }>('/sup/pedidos?status=aprovacao').then((r) => setAprovacao(r.pedidos.length)).catch(() => setAprovacao(0));
    };
    carregar();
    window.addEventListener('focus', carregar);
    return () => window.removeEventListener('focus', carregar);
  }, []);

  // Atrasados primeiro, do mais antigo ao mais recente; depois pela previsão de entrega (sem previsão por último).
  const ordenada = [...(lista ?? [])].sort((a, b) => {
    if (a.atrasado !== b.atrasado) return a.atrasado ? -1 : 1;
    if (a.atrasado) return b.diasAtraso - a.diasAtraso;
    return (a.previsaoEntrega ?? '9999').localeCompare(b.previsaoEntrega ?? '9999');
  });
  const atrasados = ordenada.filter((p) => p.atrasado).length;

  return (
    <section className="card cartao-aprovacoes">
      <div className="cartao-topo">
        <h2>
          Pedidos aguardando entrega
          {!!lista?.length && <span className="selo selo-neutro" style={{ marginLeft: 8 }}>{lista.length}</span>}
          {atrasados > 0 && <span className="selo selo-perigo" style={{ marginLeft: 8 }}>{atrasados} em atraso</span>}
        </h2>
        <Link to="/sup/pedidos" className="small">Ver pedidos</Link>
      </div>
      {aprovacao > 0 && (
        <Link to="/sup/pedidos?status=aprovacao" className="alerta alerta-aviso" style={{ textDecoration: 'none' }}>
          {aprovacao === 1 ? '1 pedido aguardando a aprovação do gestor ›' : `${aprovacao} pedidos aguardando a aprovação do gestor ›`}
        </Link>
      )}
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {!lista ? (
        !erro && <p className="muted" style={{ margin: 0 }}>Carregando…</p>
      ) : ordenada.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>Nenhum pedido esperando entrega.</p>
      ) : (
        <ul className="lista-aprovacoes">
          {ordenada.map((p) => (
            <li key={p.id}>
              <div className="aprov-texto">
                <Link to={`/sup/pedidos/${p.id}`}><b>Pedido nº {numeroDoc(p.numero)}</b></Link> · {p.fornecedor}
                {p.atrasado && <span className="selo selo-perigo" style={{ marginLeft: 8 }}>{p.diasAtraso} {p.diasAtraso === 1 ? 'dia' : 'dias'} de atraso</span>}
                <div className="small muted">
                  {p.resumo ? `${p.resumo.length > 90 ? `${p.resumo.slice(0, 90)}…` : p.resumo} · ` : ''}
                  {STATUS[p.status] ?? p.status}
                  {p.previsaoEntrega ? ` · previsto para ${formatarData(p.previsaoEntrega)}` : ' · sem previsão de entrega'}
                  {p.total !== null ? ` · ${formatarMoeda(p.total)}` : ''}
                </div>
              </div>
              <div className="aprov-acoes">
                <Link className="btn btn-secundario" to={`/sup/pedidos/${p.id}`}>Abrir</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
