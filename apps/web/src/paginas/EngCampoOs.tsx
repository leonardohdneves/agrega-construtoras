// OS em campo: o mestre e o engenheiro de obra recebem as ordens de serviço das obras deles, inicia, afere o avanço e devolve.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ErroApi, formatarData } from '../api';
import { NOMES_DESTINO } from '../componentes/CanteiroFluxo';

type Os = {
  id: string; codigo: string; status: 'liberada' | 'em_execucao' | 'concluida'; obraId: string; obra: string; destino: string; eapCodigo: string; servico: string;
  executor: string; contratoNumero: number | null; quantidade: number | null; unidade: string; prazo: string | null; atrasada: boolean;
  aferido: number; materialPct: number | null; semMaterial: boolean; minimoPct: number; exigeMaterial: boolean; materialDoPrestador: boolean; liberacaoMaterial: string | null;
  problema: string | null; conclusaoInformada: boolean; aAferir: boolean; predecessorasPendentes: string[];
};
type Filtro = 'aferir' | 'material' | 'todas';
type Acao = { id: string; tipo: 'aferir' | 'devolver' | 'liberar'; valor: string };

const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
/** "1.234,5" ou "12,5" viram número. */
function lerNumero(t: string): number | null {
  const s = t.trim();
  if (!s) return null;
  const n = Number(s.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function EngCampoOs() {
  const [dados, setDados] = useState<{ os: Os[]; podeLiberar: boolean } | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [escolhido, setFiltro] = useState<Filtro | null>(null);
  const [obra, setObra] = useState('');
  const [acao, setAcao] = useState<Acao | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(() => api<{ os: Os[]; podeLiberar: boolean }>('/eng/campo/os').then(setDados).catch((e) => setErro((e as Error).message)), []);
  useEffect(() => {
    carregar();
  }, [carregar]);

  async function enviar(o: Os, caminho: string, corpo: Record<string, unknown>, ok: string) {
    setErro('');
    setAviso('');
    setOcupado(true);
    try {
      try {
        await api(`/eng/obras/${o.obraId}/campo/os/${o.id}/${caminho}`, { corpo });
      } catch (e) {
        if (!(e instanceof ErroApi && e.dados?.codigo === 'predecessoras_pendentes')) throw e;
        if (!window.confirm(`${e.message}\n\nIniciar mesmo assim?`)) return;
        await api(`/eng/obras/${o.obraId}/campo/os/${o.id}/${caminho}`, { corpo: { ...corpo, confirmarPredecessoras: true } });
      }
      setAcao(null);
      setAviso(ok);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  function confirmar(o: Os) {
    if (!acao) return;
    if (acao.tipo === 'aferir') {
      const q = lerNumero(acao.valor);
      if (o.quantidade !== null && q === null) return setErro('Informe o total executado até hoje.');
      const corpo = o.quantidade === null ? { concluir: true } : { quantidade: q };
      enviar(o, 'aferir', corpo, `Avanço da ${o.codigo} validado.`);
    } else if (acao.tipo === 'devolver') enviar(o, 'devolver', { motivo: acao.valor }, `${o.codigo} devolvida para correção.`);
    else enviar(o, 'liberar-material', { justificativa: acao.valor }, `${o.codigo} liberada para iniciar sem o material mínimo.`);
  }

  if (!dados) return <div className="pagina">{erro ? <div className="alerta alerta-erro" role="alert">{erro}</div> : <p className="muted">Carregando…</p>}</div>;

  const obras = [...new Map(dados.os.map((o) => [o.obraId, o.obra])).entries()];
  const daObra = dados.os.filter((o) => !obra || o.obraId === obra);
  const contagem: Record<Filtro, number> = { aferir: daObra.filter((o) => o.aAferir).length, material: daObra.filter((o) => o.semMaterial).length, todas: daObra.length };
  // Sem escolha, abre no primeiro filtro que tem OS.
  const filtro: Filtro = escolhido ?? (contagem.aferir ? 'aferir' : contagem.material ? 'material' : 'todas');
  const visiveis = daObra.filter((o) => (filtro === 'aferir' ? o.aAferir : filtro === 'material' ? o.semMaterial : true));
  const ROTULOS: Record<Filtro, string> = { aferir: 'A aferir', material: 'Sem material', todas: 'Todas' };

  return (
    <div className="pagina" style={{ maxWidth: 720 }}>
      <header className="cabecalho-pagina">
        <h1>OS em campo</h1>
        <p className="muted">Ordens de serviço das suas obras, próprias e de terceirizados. Valide o que foi executado: a medição só paga o que foi aferido.</p>
      </header>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}
      {obras.length > 1 && (
        <div className="campo" style={{ maxWidth: 360 }}>
          <label htmlFor="co-obra">Obra</label>
          <select id="co-obra" value={obra} onChange={(e) => setObra(e.target.value)}>
            <option value="">Todas as obras</option>
            {obras.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
        </div>
      )}
      <div className="segmentado" role="group" aria-label="Filtro" style={{ marginBottom: 12 }}>
        {(Object.keys(ROTULOS) as Filtro[]).map((f) => (
          <button key={f} type="button" aria-pressed={filtro === f} className={filtro === f ? 'ativo' : ''} onClick={() => setFiltro(f)}>
            {ROTULOS[f]} ({contagem[f]})
          </button>
        ))}
      </div>

      {visiveis.length === 0 ? (
        <p className="muted">{dados.os.length === 0 ? 'Nenhuma OS liberada nas suas obras.' : filtro === 'aferir' ? 'Nada a aferir agora.' : 'Nenhuma OS com este filtro.'}</p>
      ) : (
        visiveis.map((o) => {
          const pct = o.quantidade ? Math.round((o.aferido / o.quantidade) * 100) : null;
          const aberta = acao?.id === o.id ? acao : null;
          return (
            <section className="card" key={o.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span>
                  <span className={`selo ${o.semMaterial ? 'selo-perigo' : o.status === 'em_execucao' ? 'selo-aviso' : o.status === 'concluida' ? 'selo-ok' : 'selo-neutro'}`}>
                    {o.semMaterial ? 'Sem material' : o.status === 'em_execucao' ? 'Em execução' : o.status === 'concluida' ? 'Concluída, falta aferir' : 'Liberada'}
                  </span>{' '}
                  <Link className="mono" to={`/eng/canteiro/${o.obraId}/os/${o.id}`}>{o.codigo}</Link>
                </span>
                <span className="small muted">{NOMES_DESTINO[o.destino] ?? o.destino}{o.prazo ? ` · prazo ${formatarData(o.prazo)}` : ''}{o.atrasada ? ' · atrasada' : ''}</span>
              </div>
              <div style={{ fontWeight: 600, marginTop: 6 }}>{o.eapCodigo} {o.servico}</div>
              <div className="small muted">{o.obra} · {o.executor || 'Sem equipe informada'}{o.contratoNumero !== null ? ` · contrato ${String(o.contratoNumero).padStart(4, '0')}` : ''}</div>

              <dl className="small" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', margin: '8px 0' }}>
                <dt className="muted">Total da OS</dt>
                <dd style={{ margin: 0 }}>{o.quantidade === null ? 'sem quantidade' : `${num(o.quantidade)} ${o.unidade}`}</dd>
                <dt className="muted">Já aferido</dt>
                <dd style={{ margin: 0 }}>{o.quantidade === null ? '—' : `${num(o.aferido)} ${o.unidade} (${pct}%)`}</dd>
                <dt className="muted">Material baixado</dt>
                <dd style={{ margin: 0 }}>
                  {o.materialDoPrestador ? 'por conta do prestador' : o.materialPct === null ? 'serviço sem material no orçamento' : `${num(o.materialPct)}% do previsto`}
                  {o.exigeMaterial && o.status === 'liberada' && o.materialPct !== null && !o.materialDoPrestador && ` (mínimo ${o.minimoPct}%)`}
                </dd>
              </dl>
              {o.quantidade !== null && (
                <div aria-hidden="true" style={{ height: 6, borderRadius: 3, background: 'var(--border, #ddd)', overflow: 'hidden' }}>
                  <div style={{ width: `${Math.min(100, pct ?? 0)}%`, height: '100%', background: 'var(--status-success-ink)' }} />
                </div>
              )}
              {o.liberacaoMaterial && <div className="small muted" style={{ marginTop: 6 }}>Liberada sem o material mínimo: {o.liberacaoMaterial}</div>}
              {o.semMaterial && <div className="alerta alerta-aviso" style={{ marginTop: 8 }}>Baixado {num(o.materialPct ?? 0)}% de {o.minimoPct}% exigidos. Peça ao almoxarife a saída do material para esta OS.</div>}
              {o.predecessorasPendentes.length > 0 && <div className="small muted" style={{ marginTop: 6 }}>Antes dela ainda falta: {o.predecessorasPendentes.join('; ')}</div>}
              {o.problema && <div className="alerta alerta-aviso" style={{ marginTop: 8 }}>{o.problema}</div>}
              {o.conclusaoInformada && <div className="alerta alerta-info" style={{ marginTop: 8 }}>O terceirizado informou que terminou. Confira e valide.</div>}

              {aberta ? (
                <div className="campo" style={{ marginTop: 10 }}>
                  {aberta.tipo === 'aferir' && o.quantidade !== null ? (
                    <>
                      <label htmlFor={`a-${o.id}`}>Executado até hoje ({o.unidade}), de {num(o.quantidade)}</label>
                      <input id={`a-${o.id}`} inputMode="decimal" className="mono" style={{ maxWidth: 180 }} value={aberta.valor} onChange={(e) => setAcao({ ...aberta, valor: e.target.value })} autoFocus />
                      <span className="small muted">Informe o total acumulado, não só o do dia. Chegando ao total, a OS é concluída.</span>
                    </>
                  ) : aberta.tipo === 'aferir' ? (
                    <p style={{ margin: 0 }}>Confirmar que a {o.codigo} foi executada por inteiro?</p>
                  ) : (
                    <>
                      <label htmlFor={`t-${o.id}`}>{aberta.tipo === 'devolver' ? 'O que precisa ser refeito?' : 'Justificativa para iniciar sem o material'}</label>
                      <textarea id={`t-${o.id}`} rows={3} maxLength={aberta.tipo === 'devolver' ? 400 : 500} value={aberta.valor} onChange={(e) => setAcao({ ...aberta, valor: e.target.value })} autoFocus />
                    </>
                  )}
                  <div className="acoes">
                    <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => confirmar(o)}>
                      {aberta.tipo === 'aferir' ? 'Validar avanço' : aberta.tipo === 'devolver' ? 'Devolver' : 'Liberar'}
                    </button>
                    {aberta.tipo === 'aferir' && o.quantidade !== null && (
                      <button className="btn btn-secundario" type="button" disabled={ocupado} onClick={() => enviar(o, 'aferir', { quantidade: lerNumero(aberta.valor) ?? o.aferido, concluir: true }, `${o.codigo} encerrada.`)}>
                        Validar e encerrar a OS
                      </button>
                    )}
                    <button className="btn btn-link" type="button" onClick={() => setAcao(null)}>Cancelar</button>
                  </div>
                </div>
              ) : (
                <div className="acoes" style={{ marginTop: 10 }}>
                  {o.status === 'liberada' && (
                    <button className="btn btn-primario" type="button" disabled={ocupado || o.semMaterial} title={o.semMaterial ? 'Falta material baixado do estoque' : undefined} onClick={() => enviar(o, 'iniciar', {}, `${o.codigo} iniciada.`)}>
                      Iniciar
                    </button>
                  )}
                  {o.semMaterial && dados.podeLiberar && (
                    <button className="btn btn-secundario" type="button" onClick={() => setAcao({ id: o.id, tipo: 'liberar', valor: '' })}>Liberar sem material</button>
                  )}
                  {o.status !== 'liberada' && (
                    <button className="btn btn-primario" type="button" onClick={() => setAcao({ id: o.id, tipo: 'aferir', valor: o.quantidade === null ? '' : num(o.aferido) })}>Validar avanço</button>
                  )}
                  {o.status === 'em_execucao' && (
                    <button className="btn btn-secundario" type="button" onClick={() => setAcao({ id: o.id, tipo: 'devolver', valor: '' })}>Devolver</button>
                  )}
                </div>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
