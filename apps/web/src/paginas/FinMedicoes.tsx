// Financeiro: medições de serviço aprovadas que ainda não viraram pagamento com nota, na ordem do fluxo
// (pedir a autorização ao gestor, o gestor decidir, lançar a nota). Mesma ideia da fila de pedidos de insumos.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatarData, formatarMoeda } from '../api';
import { temPerfil } from '../acesso';
import { useSessao } from '../sessao';
import { numeroDoc, ordinalMedicao } from '../componentes/Suprimentos';

type Etapa = 'pedir_autorizacao' | 'aguardando_gestor' | 'aguardando_nota';
type Linha = {
  id: string; numero: number; sequencia: number | null; periodoInicio: string; periodoFim: string; valor: number;
  contratoNumero: number; objeto: string; fornecedor: string; etapa: Etapa;
  autorizacao: { id: string; numero: number; liquido: number; vencimento: string } | null;
};

const ETAPAS: { id: Etapa | ''; texto: string }[] = [
  { id: '', texto: 'Todas' },
  { id: 'pedir_autorizacao', texto: 'Falta pedir autorização' },
  { id: 'aguardando_gestor', texto: 'Aguardando o gestor' },
  { id: 'aguardando_nota', texto: 'Conta gerada · falta a nota' },
];
const SELO: Record<Etapa, { texto: string; classe: string }> = {
  pedir_autorizacao: { texto: 'Falta pedir autorização', classe: 'selo-neutro' },
  aguardando_gestor: { texto: 'Aguardando o gestor', classe: 'selo-aviso' },
  aguardando_nota: { texto: 'Conta gerada · falta a nota', classe: 'selo-ok' },
};

export function FinMedicoes() {
  const { usuario } = useSessao();
  const gestao = temPerfil(usuario, 'dono', 'gestor');
  const [lista, setLista] = useState<Linha[] | null>(null);
  const [erro, setErro] = useState('');
  const [etapa, setEtapa] = useState<Etapa | ''>('');
  const [pedindo, setPedindo] = useState<string | null>(null);
  const [aviso, setAviso] = useState('');
  const carregar = () => api<{ medicoes: Linha[] }>('/fin/medicoes-aprovadas').then((r) => setLista(r.medicoes)).catch((e) => setErro((e as Error).message));
  useEffect(() => {
    void carregar();
  }, []);
  // O financeiro pede a autorização; a alçada da empresa decide se ela já nasce aprovada ou vai ao gestor.
  async function pedir(m: Linha) {
    setErro('');
    setAviso('');
    setPedindo(m.id);
    try {
      const r = await api<{ autorizacao: { numero: number; status: string } }>(`/fin/medicoes-aprovadas/${m.id}/pedir-autorizacao`, { corpo: {} });
      setAviso(r.autorizacao.status === 'aprovada' ? `AP nº ${numeroDoc(r.autorizacao.numero)} aprovada pela alçada: lance a nota.` : `AP nº ${numeroDoc(r.autorizacao.numero)} enviada ao gestor para aprovar.`);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setPedindo(null);
    }
  }
  const visiveis = (lista ?? []).filter((m) => !etapa || m.etapa === etapa);
  const conta = (e: Etapa | '') => (lista ?? []).filter((m) => !e || m.etapa === e).length;

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Medições aprovadas</h1>
          <span className="muted">Serviços aprovados pelo gestor. O financeiro pede a autorização de pagamento; o gestor aprova conforme a alçada; depois sai a nota.</span>
        </div>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta" role="status">{aviso}</div>}
      <div className="abas" role="tablist">
        {ETAPAS.map((e) => (
          <button key={e.id} type="button" role="tab" aria-selected={etapa === e.id} className={etapa === e.id ? 'ativa' : ''} onClick={() => setEtapa(e.id)}>
            {e.texto} {lista && <span className="mono muted">{conta(e.id)}</span>}
          </button>
        ))}
      </div>
      <div className="card tabela-caixa">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : visiveis.length === 0 ? (
          <p className="muted">Nenhuma medição esperando nesta etapa.</p>
        ) : (
          <table className="tabela">
            <thead>
              <tr><th>Nº</th><th>Prestador</th><th>Período</th><th style={{ textAlign: 'right' }}>Valor medido</th><th>Etapa</th><th>Próximo passo</th></tr>
            </thead>
            <tbody>
              {visiveis.map((m) => (
                <tr key={m.id}>
                  <td className="mono">{gestao ? <Link to={`/sup/medicoes/${m.id}`}>{numeroDoc(m.numero)}</Link> : numeroDoc(m.numero)}</td>
                  <td>
                    <b>{m.fornecedor}</b> <span className="small muted">· contrato {numeroDoc(m.contratoNumero)} · {ordinalMedicao(m)}</span>
                    <div className="small">{m.objeto}</div>
                  </td>
                  <td>{formatarData(m.periodoInicio)} a {formatarData(m.periodoFim)}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(m.valor)}</td>
                  <td><span className={`selo ${SELO[m.etapa].classe}`}>{SELO[m.etapa].texto}</span></td>
                  <td className="small">
                    {m.etapa === 'pedir_autorizacao' && (
                      <button type="button" className="btn btn-secundario" disabled={pedindo === m.id} onClick={() => void pedir(m)}>{pedindo === m.id ? 'Pedindo…' : 'Pedir autorização de pagamento'}</button>
                    )}
                    {m.etapa === 'aguardando_gestor' && m.autorizacao && (gestao ? <Link to={`/sup/autorizacoes/${m.autorizacao.id}`}>AP nº {numeroDoc(m.autorizacao.numero)}: aprovar</Link> : `AP nº ${numeroDoc(m.autorizacao.numero)} espera a aprovação do gestor.`)}
                    {m.etapa === 'aguardando_nota' && m.autorizacao && (
                      <>
                        AP nº {numeroDoc(m.autorizacao.numero)} · líquido {formatarMoeda(m.autorizacao.liquido)} · vence {formatarData(m.autorizacao.vencimento)}
                        <div><Link className="btn btn-secundario" to={`/fin/lancamentos?aba=notas&medicao=${m.id}`}>Receber com Nota Fiscal</Link></div>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="small muted">Na nota do prestador, escolha o contrato e a medição aprovada: a autorização de pagamento é pedida pela alçada da empresa, o pagamento sai dela e a nota fica anexada.</p>
    </>
  );
}
