// Canteiro de obra: avisos de fluxo (centrais, Obra e subida vertical) e destino das atividades, com sugestão da IA.
import { useEffect, useState } from 'react';
import { api } from '../api';

export type Aviso = { gravidade: 'perigo' | 'aviso' | 'info'; area: string; titulo: string; detalhe: string };

export const NOMES_DESTINO: Record<string, string> = { obra: 'Obra', argamassa: 'Argamassa', carpintaria: 'Carpintaria', armacao: 'Armação', almoxarifado: 'Almoxarifado' };
export const CENTRAIS_PREPARO = ['argamassa', 'carpintaria', 'armacao', 'almoxarifado'];
const SELOS = { perigo: ['selo-perigo', 'Conflito'], aviso: ['selo-aviso', 'Atenção'], info: ['selo-neutro', 'Informação'] } as const;

export function ListaAvisos({ avisos }: { avisos: Aviso[] }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
      {avisos.map((a, i) => (
        <li key={i}>
          <span className={`selo ${SELOS[a.gravidade][0]}`}>{SELOS[a.gravidade][1]}</span> <b>{a.titulo}</b>
          <div className="small muted">{a.detalhe}</div>
        </li>
      ))}
    </ul>
  );
}

/** Avisos calculados sobre o planejamento da obra. `versao` muda quando o planejamento é alterado. */
export function AvisosFluxo({ obraId, versao, sempre }: { obraId: string; versao?: unknown; sempre?: boolean }) {
  const [avisos, setAvisos] = useState<Aviso[] | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    setErro('');
    api<{ avisos: Aviso[] }>(`/eng/obras/${obraId}/canteiro/analise`).then((r) => setAvisos(r.avisos)).catch((e) => setErro((e as Error).message));
  }, [obraId, versao]);
  if (erro) return sempre ? <div className="alerta alerta-erro" role="alert">{erro}</div> : null;
  if (!avisos) return sempre ? <p className="muted">Carregando…</p> : null;
  if (!avisos.length) return sempre ? <p className="muted">Nenhum conflito encontrado pelas regras do sistema.</p> : null;
  const graves = avisos.filter((a) => a.gravidade !== 'info').length;
  if (sempre) return <ListaAvisos avisos={avisos} />;
  return (
    <details className="card nao-imprimir" open={graves > 0}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Avisos do canteiro ({avisos.length})</summary>
      <div style={{ marginTop: 10 }}><ListaAvisos avisos={avisos} /></div>
    </details>
  );
}

export type Destino = { eapNoId: string; central: string | null; obra: boolean };

export function CampoDestino({ valor, rotulo, aoMudar, desativado }: { valor: Destino; rotulo: string; aoMudar: (d: Destino) => void; desativado?: boolean }) {
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', whiteSpace: 'nowrap' }}>
      <select className="campo-tabela" aria-label={`Central de ${rotulo}`} value={valor.central ?? ''} disabled={desativado} onChange={(e) => aoMudar({ ...valor, central: e.target.value || null })}>
        <option value="">Sem central</option>
        {CENTRAIS_PREPARO.map((c) => <option key={c} value={c}>{NOMES_DESTINO[c]}</option>)}
      </select>
      <label className="small" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
        <input type="checkbox" checked={valor.obra} disabled={desativado} aria-label={`Obra: ${rotulo}`} onChange={(e) => aoMudar({ ...valor, obra: e.target.checked })} />
        Obra
      </label>
    </span>
  );
}

type Sugestao = Destino & { motivo: string; aceita: boolean };

/** Botão de sugestão com IA: mostra as recomendações e só grava o que o usuário confirmar. */
export function SugestaoDestinos({ obraId, nomeDe, aoGravar }: { obraId: string; nomeDe: (eapNoId: string) => string; aoGravar: () => Promise<void> | void }) {
  const [lista, setLista] = useState<Sugestao[] | null>(null);
  const [restantes, setRestantes] = useState(0);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  async function executar(fn: () => Promise<void>) {
    setErro('');
    setOcupado(true);
    try {
      await fn();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }
  const sugerir = () =>
    executar(async () => {
      const r = await api<{ sugestoes: Omit<Sugestao, 'aceita'>[]; restantes: number }>(`/eng/obras/${obraId}/canteiro/destinos/sugerir-ia`, { metodo: 'POST' });
      setLista(r.sugestoes.map((s) => ({ ...s, aceita: true })));
      setRestantes(r.restantes);
    });
  const confirmar = () =>
    executar(async () => {
      const destinos = lista!.filter((s) => s.aceita).map(({ eapNoId, central, obra }) => ({ eapNoId, central, obra }));
      await api(`/eng/obras/${obraId}/canteiro/destinos`, { metodo: 'PUT', corpo: { destinos } });
      setLista(null);
      await aoGravar();
    });
  const marcadas = lista?.filter((s) => s.aceita).length ?? 0;

  return (
    <div className="nao-imprimir" style={{ marginTop: 8 }}>
      <button className="btn btn-secundario" type="button" onClick={sugerir} disabled={ocupado}>{ocupado && !lista ? 'Analisando o planejamento…' : 'Sugerir destino com IA'}</button>
      {erro && <div className="alerta alerta-erro" role="alert" style={{ marginTop: 8 }}>{erro}</div>}
      {lista && lista.length === 0 && <p className="small muted">Todas as atividades já têm destino, ou a IA não encontrou o que sugerir.</p>}
      {lista && lista.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div className="tabela-caixa" style={{ maxHeight: 360, overflowY: 'auto' }}>
            <table className="tabela tabela-compacta">
              <thead><tr><th>Aceitar</th><th>Serviço</th><th>Destino sugerido</th><th>Motivo</th></tr></thead>
              <tbody>
                {lista.map((s, i) => (
                  <tr key={s.eapNoId}>
                    <td><input type="checkbox" checked={s.aceita} aria-label={`Aceitar sugestão de ${nomeDe(s.eapNoId)}`} onChange={(e) => setLista(lista.map((x, n) => (n === i ? { ...x, aceita: e.target.checked } : x)))} /></td>
                    <td>{nomeDe(s.eapNoId)}</td>
                    <td><CampoDestino valor={s} rotulo={nomeDe(s.eapNoId)} aoMudar={(d) => setLista(lista.map((x, n) => (n === i ? { ...x, ...d } : x)))} /></td>
                    <td className="small muted">{s.motivo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {restantes > 0 && <p className="small muted">Faltam {restantes} atividades: confirme estas e peça de novo.</p>}
          <div className="acoes" style={{ marginTop: 8 }}>
            <button className="btn btn-primario" type="button" onClick={confirmar} disabled={ocupado || !marcadas}>Confirmar {marcadas} sugestão(ões)</button>
            <button className="btn" type="button" onClick={() => setLista(null)}>Descartar</button>
          </div>
        </div>
      )}
    </div>
  );
}
