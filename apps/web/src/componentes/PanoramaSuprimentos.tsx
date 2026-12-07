// Painel do gestor, aba Suprimentos: a situação de todas as solicitações de insumos e de serviços.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatarData, formatarMoeda } from '../api';
import { numeroDoc } from './Suprimentos';

type Grupo = 'sem_cotacao' | 'em_cotacao' | 'para_aprovar' | 'em_andamento' | 'concluida';
type Linha = {
  id: string; numero: number; tipo: 'insumo' | 'servico'; resumo: string; itens: number;
  obra: { id: string; codigo: string; nome: string } | null; solicitante: string | null;
  necessidade: string | null; diasPrazo: number | null; grupo: Grupo; situacao: string; tom: 'ok' | 'aviso' | 'perigo' | 'neutro';
  detalhe: string; etapa: number; valor: number | null; valorTipo: string | null; destino: string;
};

const GRUPOS: { id: Grupo; rotulo: string; detalhe: string }[] = [
  { id: 'sem_cotacao', rotulo: 'Sem cotação', detalhe: 'aguardando o comprador' },
  { id: 'em_cotacao', rotulo: 'Em cotação', detalhe: 'preços ou escolha' },
  { id: 'para_aprovar', rotulo: 'Para aprovar', detalhe: 'pedido, contrato ou medição' },
  { id: 'em_andamento', rotulo: 'Em andamento', detalhe: 'entrega ou execução' },
  { id: 'concluida', rotulo: 'Concluídas', detalhe: 'últimos 120 dias' },
];

const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const dias = (n: number) => (n === 1 ? '1 dia' : `${n} dias`);

function Prazo({ l }: { l: Linha }) {
  if (!l.necessidade) return <span className="muted">—</span>;
  const d = l.diasPrazo;
  return (
    <>
      {formatarData(l.necessidade)}
      {d !== null && (
        <div className="small" style={{ color: d < 0 ? 'var(--status-danger-ink)' : undefined }}>
          {d < 0 ? `atrasada ${dias(-d)}` : d === 0 ? 'é hoje' : `em ${dias(d)}`}
        </div>
      )}
    </>
  );
}

export function PanoramaSuprimentos() {
  const navegar = useNavigate();
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [temMais, setTemMais] = useState(false);
  const [erro, setErro] = useState('');
  const [grupo, setGrupo] = useState<Grupo | ''>('');
  const [tipo, setTipo] = useState('');
  const [obra, setObra] = useState('');
  const [busca, setBusca] = useState('');

  useEffect(() => {
    api<{ solicitacoes: Linha[]; temMais: boolean }>('/sup/panorama')
      .then((r) => { setLinhas(r.solicitacoes); setTemMais(r.temMais); })
      .catch((e) => setErro((e as Error).message));
  }, []);

  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!linhas) return <p className="muted">Carregando…</p>;

  const obras = [...new Map(linhas.flatMap((l) => (l.obra ? [[l.obra.id, l.obra] as const] : []))).values()].sort((a, b) => a.codigo.localeCompare(b.codigo));
  const termo = semAcento(busca.trim());
  // Os cartões contam o que os filtros de tipo, obra e busca deixam passar.
  const filtradas = linhas.filter(
    (l) => (!tipo || l.tipo === tipo) && (!obra || l.obra?.id === obra) && (!termo || semAcento(`${numeroDoc(l.numero)} ${l.resumo}`).includes(termo)),
  );
  const visiveis = grupo ? filtradas.filter((l) => l.grupo === grupo) : filtradas;

  return (
    <>
      <div className="grade">
        {GRUPOS.map((g) => (
          <button
            key={g.id}
            type="button"
            className="kpi"
            aria-pressed={grupo === g.id}
            onClick={() => setGrupo(grupo === g.id ? '' : g.id)}
            style={{ textAlign: 'left', font: 'inherit', color: 'inherit', cursor: 'pointer', outline: grupo === g.id ? '2px solid currentColor' : undefined }}
          >
            <span className="kpi-rotulo">{g.rotulo}</span>
            <span className="kpi-valor">{filtradas.filter((l) => l.grupo === g.id).length}</span>
            <span className="kpi-detalhe">{g.detalhe}</span>
          </button>
        ))}
      </div>

      <section className="card">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
          <div className="campo" style={{ margin: 0, flex: '1 1 180px' }}>
            <label htmlFor="pan-tipo">Tipo</label>
            <select id="pan-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="">Insumos e serviços</option>
              <option value="insumo">Só insumos</option>
              <option value="servico">Só serviços</option>
            </select>
          </div>
          <div className="campo" style={{ margin: 0, flex: '1 1 180px' }}>
            <label htmlFor="pan-obra">Obra</label>
            <select id="pan-obra" value={obra} onChange={(e) => setObra(e.target.value)}>
              <option value="">Todas as obras</option>
              {obras.map((o) => <option key={o.id} value={o.id}>{o.codigo} · {o.nome}</option>)}
            </select>
          </div>
          <div className="campo" style={{ margin: 0, flex: '2 1 220px' }}>
            <label htmlFor="pan-buscar">Buscar número ou item</label>
            <input id="pan-buscar" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} />
          </div>
        </div>

        {visiveis.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {linhas.length === 0 ? <>Nenhuma solicitação ainda. <Link to="/sup/solicitacoes/nova">Criar solicitação</Link></> : 'Nenhuma solicitação com estes filtros.'}
          </p>
        ) : (
          <div className="tabela-caixa">
            <table className="tabela" style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th>Nº</th>
                  <th>Solicitação</th>
                  <th>Precisa até</th>
                  <th>Etapa atual</th>
                  <th className="num">Valor</th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((l) => (
                  <tr key={l.id} style={{ cursor: 'pointer' }} onClick={() => navegar(l.destino)}>
                    <td>
                      <Link className="mono" to={l.destino} onClick={(e) => e.stopPropagation()}>{numeroDoc(l.numero)}</Link>
                      <div className="small muted">{l.tipo === 'servico' ? 'Serviço' : 'Insumo'}</div>
                    </td>
                    <td style={{ maxWidth: 360 }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.resumo}>{l.resumo}</div>
                      <div className="small muted">{[l.obra ? `${l.obra.codigo} · ${l.obra.nome}` : null, l.solicitante].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}><Prazo l={l} /></td>
                    <td>
                      <span className={`selo selo-${l.tom}`}>{l.situacao}</span>
                      <div className="small muted">{l.detalhe}</div>
                      <div role="img" aria-label={`${l.etapa} de 5 etapas cumpridas`} style={{ display: 'flex', gap: 3, marginTop: 4, width: 130 }}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <span key={n} style={{ flex: 1, height: 5, borderRadius: 3, background: 'currentColor', opacity: n <= l.etapa ? 0.75 : 0.15 }} />
                        ))}
                      </div>
                    </td>
                    <td className="num">
                      {l.valor === null ? <span className="muted">—</span> : <>{formatarMoeda(l.valor)}<div className="small muted">{l.valorTipo}</div></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted" style={{ marginBottom: 0 }}>
          Barra de etapas: solicitação, cotação, aprovação, pedido ou contrato, entrega ou medição. Canceladas não aparecem.
          {temMais && ' Mostrando as 500 solicitações mais recentes.'}
        </p>
      </section>
    </>
  );
}
