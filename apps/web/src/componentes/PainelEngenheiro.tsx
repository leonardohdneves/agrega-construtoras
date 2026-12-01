// Painel do engenheiro de obra: solicitações e contratos dele e o avanço físico (previsto x realizado) das obras dele.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatarData } from '../api';
import { numeroDoc, SELO_CONTRATO, SELO_SOLICITACAO, Selo, type StatusContrato, type StatusSolicitacao } from './Suprimentos';

type Solicitacao = { id: string; numero: number; tipo: 'insumo' | 'servico'; status: StatusSolicitacao; data: string; obra: string | null; resumo: string | null };
type Contrato = { id: string; numero: number; status: StatusContrato; objeto: string; solicitacaoId: string | null; fornecedor: string };
type Resumo = { solicitacoes: Solicitacao[]; contratos: Contrato[] };
const ORDEM: StatusSolicitacao[] = ['aberta', 'finalizada', 'em_cotacao', 'atendida', 'cancelada'];
const recorte = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

function Contagem({ lista }: { lista: Solicitacao[] }) {
  return (
    <div className="acoes" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
      {ORDEM.map((st) => {
        const n = lista.filter((s) => s.status === st).length;
        return n ? <span key={st} className={`selo ${SELO_SOLICITACAO[st].classe}`}>{SELO_SOLICITACAO[st].texto}: {n}</span> : null;
      })}
    </div>
  );
}

export function PainelEngenheiro() {
  const [r, setR] = useState<Resumo | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api<Resumo>('/eng/meu-resumo').then(setR).catch((e) => setErro((e as Error).message));
  }, []);

  const insumos = r?.solicitacoes.filter((s) => s.tipo !== 'servico') ?? [];
  const servicos = r?.solicitacoes.filter((s) => s.tipo === 'servico') ?? [];
  const diretos = r?.contratos.filter((c) => !servicos.some((s) => s.id === c.solicitacaoId)) ?? [];
  const linhaContrato = (c: Contrato) => (
    <div key={c.id} className="small">
      <Link to={`/sup/contratos/${c.id}`}>Contrato nº {numeroDoc(c.numero)}</Link> · {c.fornecedor} <Selo s={SELO_CONTRATO[c.status]} />
    </div>
  );

  return (
    <>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <div className="grade-larga">
        <section className="card cartao-aprovacoes">
          <div className="cartao-topo">
            <h2>Minhas solicitações de insumos</h2>
            <Link to="/sup/solicitacoes" className="small">Ver todas</Link>
          </div>
          {!r ? <p className="muted">Carregando…</p> : insumos.length === 0 ? <p className="muted" style={{ margin: 0 }}>Você ainda não fez solicitações.</p> : (
            <>
              <Contagem lista={insumos} />
              <ul className="lista-aprovacoes">
                {insumos.slice(0, 5).map((s) => (
                  <li key={s.id}>
                    <div className="aprov-texto">
                      <Link to={`/sup/solicitacoes/${s.id}`}><b>Nº {numeroDoc(s.numero)}</b></Link> · {s.obra ?? '—'} · {formatarData(s.data)} <Selo s={SELO_SOLICITACAO[s.status]} />
                      <span className="small muted" style={recorte}>{s.resumo}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="card cartao-aprovacoes">
          <div className="cartao-topo">
            <h2>Contratos que solicitei</h2>
            <Link to="/sup/contratos" className="small">Ver contratos</Link>
          </div>
          {!r ? <p className="muted">Carregando…</p> : servicos.length + diretos.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum contrato solicitado.</p> : (
            <>
              <Contagem lista={servicos} />
              <ul className="lista-aprovacoes">
                {servicos.slice(0, 5).map((s) => (
                  <li key={s.id}>
                    <div className="aprov-texto">
                      <Link to={`/sup/solicitacoes/${s.id}`}><b>Serviço nº {numeroDoc(s.numero)}</b></Link> · {s.obra ?? '—'} <Selo s={SELO_SOLICITACAO[s.status]} />
                      <span className="small muted" style={recorte}>{s.resumo}</span>
                      {r.contratos.filter((c) => c.solicitacaoId === s.id).map(linhaContrato)}
                    </div>
                  </li>
                ))}
                {diretos.slice(0, 5).map((c) => (
                  <li key={c.id}>
                    <div className="aprov-texto">
                      {linhaContrato(c)}
                      <span className="small muted" style={recorte}>{c.objeto}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
      <AvancoFisico />
    </>
  );
}

type Obra = { id: string; codigo: string; nome: string };
type Curva = { pontos: { data: string; previsto: number; executado: number | null }[]; hoje: string; custoTotal: number; dataUltimaMedicao: string | null; vazio?: string };

function AvancoFisico() {
  const [obras, setObras] = useState<Obra[] | null>(null);
  const [obraId, setObraId] = useState('');
  const [curva, setCurva] = useState<Curva | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api<{ obras: (Obra & { tipo?: string })[] }>('/eng/obras')
      .then((r) => {
        const lista = r.obras.filter((o) => o.tipo !== 'acompanhamento');
        setObras(lista);
        setObraId(lista[0]?.id ?? '');
      })
      .catch((e) => setErro((e as Error).message));
  }, []);
  useEffect(() => {
    setCurva(null);
    setErro('');
    if (!obraId) return;
    let vale = true;
    api<Curva>(`/eng/obras/${obraId}/relatorios-gerenciais/curva-s`)
      .then((c) => vale && setCurva(c))
      .catch((e) => vale && setErro((e as Error).message));
    return () => { vale = false; };
  }, [obraId]);

  return (
    <section className="card">
      <div className="cartao-topo">
        <h2>Medição física: previsto x realizado</h2>
        {!!obras?.length && (
          <select aria-label="Obra" value={obraId} onChange={(e) => setObraId(e.target.value)} style={{ maxWidth: 320 }}>
            {obras.map((o) => <option key={o.id} value={o.id}>{o.codigo} · {o.nome}</option>)}
          </select>
        )}
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {obras?.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>Nenhuma obra atribuída a você.</p>
      ) : !curva ? (
        !erro && <p className="muted" style={{ margin: 0 }}>Carregando…</p>
      ) : curva.vazio || curva.pontos.length < 2 || !curva.custoTotal ? (
        <p className="muted" style={{ margin: 0 }}>{curva.vazio ?? 'Ainda não há planejamento e orçamento suficientes para o gráfico.'}</p>
      ) : (
        <Grafico curva={curva} />
      )}
    </section>
  );
}

/** Avanço físico acumulado em % (valor das medições sobre o custo orçado da obra). */
function Grafico({ curva }: { curva: Curva }) {
  const W = 640, H = 240, P = { t: 12, r: 12, b: 28, l: 44 };
  const pct = (v: number) => (v / curva.custoTotal) * 100;
  const pontos = curva.pontos;
  const n = pontos.length;
  const max = Math.max(100, ...pontos.map((p) => pct(Math.max(p.previsto, p.executado ?? 0))));
  const x = (i: number) => P.l + (i / (n - 1)) * (W - P.l - P.r);
  const y = (v: number) => H - P.b - (v / max) * (H - P.t - P.b);
  const linha = (get: (p: Curva['pontos'][number]) => number | null) => {
    let d = '';
    pontos.forEach((p, i) => {
      const v = get(p);
      if (v !== null) d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(pct(v)).toFixed(1)}`;
    });
    return d;
  };
  // Comparação na data da última medição (sem medição, o previsto até hoje).
  const ref = curva.dataUltimaMedicao ?? curva.hoje;
  const ate = pontos.filter((p) => p.data <= ref);
  const previsto = pct(ate[ate.length - 1]?.previsto ?? 0);
  const realizado = curva.dataUltimaMedicao ? pct([...ate].reverse().find((p) => p.executado !== null)?.executado ?? 0) : 0;
  const fmt = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const idxHoje = pontos.findIndex((p) => p.data >= curva.hoje);
  return (
    <>
      <div className="acoes" style={{ gap: 20, flexWrap: 'wrap', marginBottom: 8 }}>
        <span><b style={{ color: '#2563eb' }}>━</b> Previsto: <b>{fmt(previsto)}</b></span>
        <span><b style={{ color: '#059669' }}>━</b> Realizado: <b>{fmt(realizado)}</b></span>
        <span className="small muted">{curva.dataUltimaMedicao ? `na medição de ${formatarData(curva.dataUltimaMedicao)}` : 'sem medições registradas'}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Avanço físico: previsto ${fmt(previsto)}, realizado ${fmt(realizado)}`} style={{ width: '100%', maxWidth: 900, height: 'auto' }}>
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.12} />
            <text x={P.l - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="currentColor" opacity={0.7}>{v}%</text>
          </g>
        ))}
        {idxHoje > 0 && <line x1={x(idxHoje)} x2={x(idxHoje)} y1={P.t} y2={H - P.b} stroke="currentColor" strokeDasharray="4 4" opacity={0.4} />}
        <path d={linha((p) => p.previsto)} fill="none" stroke="#2563eb" strokeWidth={2.5} />
        <path d={linha((p) => p.executado)} fill="none" stroke="#059669" strokeWidth={2.5} />
        {[0, Math.floor((n - 1) / 2), n - 1].map((i, k) => (
          <text key={k} x={x(i)} y={H - 8} textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'} fontSize={11} fill="currentColor" opacity={0.7}>{formatarData(pontos[i].data)}</text>
        ))}
      </svg>
    </>
  );
}
