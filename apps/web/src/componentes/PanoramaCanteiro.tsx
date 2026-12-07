// Painel do gestor, aba Canteiro de obra: as ordens de serviço de todas as obras, a carga de cada quadro e os avisos.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatarData } from '../api';
import { NOMES_DESTINO } from './CanteiroFluxo';

type Os = {
  id: string; codigo: string; status: 'liberada' | 'em_execucao' | 'concluida'; destino: string; servico: string; obraId: string; obra: string;
  executor: string; contratoNumero: number | null; quantidade: number | null; unidade: string; prazo: string | null; atrasada: boolean;
  aMedir: boolean; medida: boolean; problema: string | null; conclusaoInformada: boolean; visualizada: boolean; terceirizado: boolean;
  aferido: number; medido: number; materialPct: number | null; semMaterial: boolean; materialDoPrestador: boolean; liberacaoMaterial: string | null;
};

/** Material baixado × executado aferido × medido de cada OS, em % da OS. */
function cruzamento(o: Os): { material: number | null; executado: number | null; medido: number | null; selo: string; texto: string; detalhe: string } {
  const pct = (n: number) => (o.quantidade ? Math.round((n / o.quantidade) * 100) : null);
  const executado = pct(o.aferido);
  const medido = pct(o.medido);
  const material = o.materialDoPrestador ? null : o.materialPct;
  const base = { material, executado, medido };
  if (o.semMaterial) return { ...base, selo: 'selo-perigo', texto: 'Travada', detalhe: 'sem o material mínimo' };
  if (medido !== null && executado !== null && medido > executado + 0.5) return { ...base, selo: 'selo-perigo', texto: 'Medido acima', detalhe: 'mediu mais que o aferido' };
  if (o.liberacaoMaterial) return { ...base, selo: 'selo-aviso', texto: 'Exceção', detalhe: o.liberacaoMaterial };
  if (material !== null && executado !== null && o.status !== 'liberada') {
    if (material + 10 < executado) return { ...base, selo: 'selo-aviso', texto: 'Falta baixa', detalhe: 'executou mais do que saiu do estoque' };
    if (executado > 0 && material > executado + 25) return { ...base, selo: 'selo-aviso', texto: 'Consumo alto', detalhe: 'saiu mais material que o executado' };
  }
  return { ...base, selo: 'selo-ok', texto: 'Coerente', detalhe: '' };
}
const pctTexto = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('pt-BR')}%`);
type Aviso = { gravidade: 'perigo' | 'aviso' | 'info'; titulo: string; obra: string; obraId: string };

type Grupo = 'liberada' | 'em_execucao' | 'atrasada' | 'concluida' | 'a_medir';
const GRUPOS: { id: Grupo; rotulo: string; detalhe: string; cor?: string; vale: (o: Os) => boolean }[] = [
  { id: 'liberada', rotulo: 'Liberadas', detalhe: 'a iniciar', cor: 'var(--action)', vale: (o) => o.status === 'liberada' },
  { id: 'em_execucao', rotulo: 'Em execução', detalhe: 'em andamento', cor: 'var(--status-warning-ink)', vale: (o) => o.status === 'em_execucao' },
  { id: 'atrasada', rotulo: 'Atrasadas', detalhe: 'prazo vencido', cor: 'var(--status-danger-ink)', vale: (o) => o.atrasada },
  { id: 'concluida', rotulo: 'Concluídas', detalhe: 'últimos 120 dias', cor: 'var(--status-success-ink)', vale: (o) => o.status === 'concluida' },
  { id: 'a_medir', rotulo: 'A medir', detalhe: 'terceirizados', vale: (o) => o.aMedir },
];
const SELOS_AVISO = { perigo: ['selo-perigo', 'Conflito'], aviso: ['selo-aviso', 'Atenção'], info: ['selo-neutro', 'Informação'] } as const;

/** Situação em palavras; a cor só reforça. */
function situacao(o: Os): { selo: string; texto: string; detalhe: string } {
  if (o.status === 'concluida') return { selo: 'selo-ok', texto: 'Concluída', detalhe: o.aMedir ? 'a medir' : o.medida ? 'medida' : '' };
  const detalhe = o.problema ? `Problema: ${o.problema}` : o.conclusaoInformada ? 'terceirizado informou que terminou' : o.status === 'liberada' && o.terceirizado && !o.visualizada ? 'ainda não visualizada' : '';
  if (o.atrasada) return { selo: 'selo-perigo', texto: 'Atrasada', detalhe };
  if (o.status === 'em_execucao') return { selo: 'selo-aviso', texto: 'Em execução', detalhe };
  return { selo: 'selo-neutro', texto: 'Liberada', detalhe };
}
const etapa = (o: Os) => (o.medida ? 4 : o.status === 'concluida' ? 3 : o.status === 'em_execucao' ? 2 : 1);

export function PanoramaCanteiro() {
  const navegar = useNavigate();
  const [dados, setDados] = useState<{ os: Os[]; avisos: Aviso[]; planejadas: number } | null>(null);
  const [erro, setErro] = useState('');
  const [grupo, setGrupo] = useState<Grupo | ''>('');
  const [obra, setObra] = useState('');
  const [destino, setDestino] = useState('');
  const [executor, setExecutor] = useState('');

  useEffect(() => {
    api<{ os: Os[]; avisos: Aviso[]; planejadas: number }>('/eng/canteiro/panorama').then(setDados).catch((e) => setErro((e as Error).message));
  }, []);
  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!dados) return <p className="muted">Carregando…</p>;

  const nome = (o: Os) => o.executor || 'Sem equipe informada';
  const obras = [...new Map([...dados.os, ...dados.avisos].map((x) => [x.obraId, x.obra])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const executores = [...new Set(dados.os.map(nome))].sort((a, b) => a.localeCompare(b));
  // Os cartões contam o que os filtros de obra, quadro e executor deixam passar.
  const filtradas = dados.os.filter((o) => (!obra || o.obraId === obra) && (!destino || o.destino === destino) && (!executor || nome(o) === executor));
  const visiveis = grupo ? filtradas.filter(GRUPOS.find((g) => g.id === grupo)!.vale) : filtradas;
  const avisos = dados.avisos.filter((a) => !obra || a.obraId === obra).slice(0, 8);
  const abertas = filtradas.filter((o) => o.status !== 'concluida');
  const quadros = Object.entries(NOMES_DESTINO).map(([id, rotulo]) => ({ id, rotulo, os: abertas.filter((o) => o.destino === id) })).filter((q) => q.os.length);
  const maior = Math.max(1, ...quadros.map((q) => q.os.length));

  const filtros: [string, string, string, (v: string) => void, [string, string][]][] = [
    ['pc-obra', 'Obra', obra, setObra, [['', 'Todas as obras'], ...obras]],
    ['pc-quadro', 'Quadro', destino, setDestino, [['', 'Todos os quadros'], ...Object.entries(NOMES_DESTINO)]],
    ['pc-exec', 'Executor', executor, setExecutor, [['', 'Todos os executores'], ...executores.map((x): [string, string] => [x, x])]],
  ];

  return (
    <>
      <div className="grade">
        <div className="kpi">
          <span className="kpi-rotulo">Planejadas</span>
          <span className="kpi-valor">{dados.planejadas}</span>
          <span className="kpi-detalhe">sem OS, todas as obras</span>
        </div>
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
            <span className="kpi-valor" style={{ color: g.cor }}>{filtradas.filter(g.vale).length}</span>
            <span className="kpi-detalhe">{g.detalhe}</span>
          </button>
        ))}
      </div>

      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))' }}>
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Carga por quadro</h2>
          {quadros.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>Nenhuma OS em aberto.</p>
          ) : (
            quadros.map((q) => {
              const atrasadas = q.os.filter((o) => o.atrasada).length;
              const execucao = q.os.filter((o) => o.status === 'em_execucao' && !o.atrasada).length;
              const liberadas = q.os.length - atrasadas - execucao;
              return (
                <div key={q.id} style={{ marginBottom: 10 }}>
                  <div className="small">{q.rotulo}: {liberadas} liberada(s), {execucao} em execução, {atrasadas} atrasada(s)</div>
                  <div aria-hidden="true" style={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', width: `${(q.os.length / maior) * 100}%` }}>
                    <span style={{ flex: liberadas, background: 'var(--action)' }} />
                    <span style={{ flex: execucao, background: 'var(--status-warning-ink)' }} />
                    <span style={{ flex: atrasadas, background: 'var(--status-danger-ink)' }} />
                  </div>
                </div>
              );
            })
          )}
        </section>
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Avisos de fluxo</h2>
          {avisos.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>Nenhum conflito encontrado.</p>
          ) : (
            avisos.map((a, i) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <span className={`selo ${SELOS_AVISO[a.gravidade][0]}`}>{SELOS_AVISO[a.gravidade][1]}</span>{' '}
                <Link to={`/eng/campo-relatorios?obra=${a.obraId}&aba=analise`}>{a.titulo}</Link>
                <div className="small muted">{a.obra}</div>
              </div>
            ))
          )}
        </section>
      </div>

      <section className="card">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
          {filtros.map(([id, rotulo, valor, definir, opcoes]) => (
            <div className="campo" key={id} style={{ margin: 0, flex: '1 1 180px' }}>
              <label htmlFor={id}>{rotulo}</label>
              <select id={id} value={valor} onChange={(e) => definir(e.target.value)}>
                {opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </div>
          ))}
        </div>
        {visiveis.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {dados.os.length === 0 ? <>Nenhuma OS ainda. <Link to="/eng/canteiro">Abrir o canteiro de obra</Link></> : 'Nenhuma OS com estes filtros.'}
          </p>
        ) : (
          <div className="tabela-caixa">
            <table className="tabela" style={{ minWidth: 760 }}>
              <thead>
                <tr><th>OS</th><th>Serviço</th><th>Executor</th><th>Prazo</th><th>Etapa atual</th></tr>
              </thead>
              <tbody>
                {visiveis.map((o) => {
                  const s = situacao(o);
                  const destinoOs = `/eng/canteiro/${o.obraId}/os/${o.id}`;
                  return (
                    <tr key={o.id} style={{ cursor: 'pointer' }} onClick={() => navegar(destinoOs)}>
                      <td>
                        <Link className="mono" to={destinoOs} onClick={(e) => e.stopPropagation()}>{o.codigo}</Link>
                        <div className="small muted">{NOMES_DESTINO[o.destino]}</div>
                      </td>
                      <td style={{ maxWidth: 360 }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={o.servico}>{o.servico}</div>
                        <div className="small muted">{o.obra}</div>
                      </td>
                      <td>{nome(o)}{o.contratoNumero !== null && <div className="small muted">contrato {String(o.contratoNumero).padStart(4, '0')}</div>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{o.prazo ? formatarData(o.prazo) : <span className="muted">—</span>}</td>
                      <td>
                        <span className={`selo ${s.selo}`}>{s.texto}</span>
                        {s.detalhe && <div className="small muted">{s.detalhe}</div>}
                        <div role="img" aria-label={`${etapa(o)} de 4 etapas`} style={{ display: 'flex', gap: 3, marginTop: 4, width: 110 }}>
                          {[1, 2, 3, 4].map((n) => (
                            <span key={n} style={{ flex: 1, height: 5, borderRadius: 3, background: 'currentColor', opacity: n <= etapa(o) ? 0.75 : 0.15 }} />
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted" style={{ marginBottom: 0 }}>Barra de etapas: liberada, em execução, concluída, medida. Canceladas não aparecem.</p>
      </section>

      <section className="card">
        <h2 style={{ marginTop: 0 }}>Cruzamento: estoque, campo e medição</h2>
        <p className="small muted" style={{ marginTop: 0 }}>Para cada OS: quanto do material previsto saiu do estoque, quanto o mestre ou o engenheiro de obra aferiu e quanto já foi medido.</p>
        {(() => {
          const linhas = filtradas.filter((o) => o.status !== 'liberada' || o.semMaterial).map((o) => ({ o, c: cruzamento(o) }));
          const ordem: Record<string, number> = { Travada: 0, 'Medido acima': 1, 'Falta baixa': 2, 'Consumo alto': 3, Exceção: 4, Coerente: 5 };
          linhas.sort((a, b) => ordem[a.c.texto] - ordem[b.c.texto]);
          if (!linhas.length) return <p className="muted" style={{ margin: 0 }}>Nenhuma OS iniciada com estes filtros.</p>;
          return (
            <div className="tabela-caixa">
              <table className="tabela" style={{ minWidth: 720 }}>
                <thead>
                  <tr><th>Serviço e OS</th><th style={{ textAlign: 'right' }}>Material baixado</th><th style={{ textAlign: 'right' }}>Executado aferido</th><th style={{ textAlign: 'right' }}>Medido</th><th>Situação</th></tr>
                </thead>
                <tbody>
                  {linhas.map(({ o, c }) => (
                    <tr key={o.id}>
                      <td style={{ maxWidth: 340 }}>
                        <Link className="mono" to={`/eng/canteiro/${o.obraId}/os/${o.id}`}>{o.codigo}</Link>{' '}
                        <span title={o.servico}>{o.servico.length > 60 ? `${o.servico.slice(0, 60)}…` : o.servico}</span>
                        <div className="small muted">{o.obra}</div>
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>{o.materialDoPrestador ? <span className="small muted">do prestador</span> : pctTexto(c.material)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{pctTexto(c.executado)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{o.terceirizado ? pctTexto(c.medido) : <span className="small muted">equipe própria</span>}</td>
                      <td>
                        <span className={`selo ${c.selo}`}>{c.texto}</span>
                        {c.detalhe && <div className="small muted">{c.detalhe}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </section>
    </>
  );
}
