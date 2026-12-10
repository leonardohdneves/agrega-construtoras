import { useEffect, useState } from 'react';
import { api, formatarData, formatarMoeda, lerNumero, type NotaFiscal } from '../api';
import { campoNumero, numeroDoc, ordinalMedicao, qtd } from './Suprimentos';

type Candidato = {
  id: string;
  numero: number;
  objeto: string;
  pagamentoSugerido: 'nota' | 'autorizacao';
  itens: { id: string; descricao: string; unidade: string; preco: number; saldo: number; sugestao: number }[];
  autorizacoes: { id: string; numero: number; valor: number; vencimento: string }[];
  medicoes: {
    id: string; numero: number; sequencia: number | null; periodoInicio: string; periodoFim: string; valor: number;
    autorizacao: { id: string; numero: number; status: 'aguardando_aprovacao' | 'aprovada'; liquido: number } | null;
  }[];
};

/** Nota de fornecedor com contrato: liga os dois e diz qual gera a conta a pagar, para não pagar duas vezes. */
export function ContratoDaNota({ nota, aoMudar, medicaoSugerida = null }: { nota: NotaFiscal; aoMudar: () => void; medicaoSugerida?: string | null }) {
  const [contratos, setContratos] = useState<Candidato[]>([]);
  const [contratoId, setContratoId] = useState(nota.contrato?.id ?? '');
  const [pagamento, setPagamento] = useState<'nota' | 'autorizacao'>(nota.contrato?.pagamento ?? 'autorizacao');
  const [medicaoId, setMedicaoId] = useState('');
  const [qs, setQs] = useState<Record<string, string>>(() => Object.fromEntries((nota.contrato?.itens ?? []).map((i) => [i.contratoItemId, campoNumero(i.quantidade)])));
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    api<{ contratos: Candidato[] }>(`/fin/notas/${nota.id}/contratos`)
      .then((r) => {
        setContratos(r.contratos);
        // Nota já ligada a uma autorização: mostra a medição dela escolhida.
        const apId = nota.contrato?.autorizacao?.id;
        const k = r.contratos.find((x) => x.id === nota.contrato?.id);
        const m = apId ? k?.medicoes.find((x) => x.autorizacao?.id === apId) : undefined;
        if (m) setMedicaoId(m.id);
        // Veio de uma medição: escolhe o contrato dela e a própria medição (quem confere salva).
        if (medicaoSugerida && !nota.contrato) {
          const dona = r.contratos.find((x) => x.medicoes.some((y) => y.id === medicaoSugerida));
          if (dona) {
            setContratoId(dona.id);
            setPagamento('autorizacao');
            setMedicaoId(medicaoSugerida);
            setAviso('Medição escolhida a partir da fila do financeiro. Confira e salve o contrato para ligar a nota.');
          } else {
            setErro('Esta nota não é do prestador da medição escolhida, ou a medição já tem nota. Confira o fornecedor da nota.');
          }
        }
      })
      .catch(() => setContratos([]));
  }, [nota.id, nota.fornecedorId]);

  if (!contratos.length && !nota.contrato) return medicaoSugerida && erro ? <div className="alerta alerta-erro" role="alert" style={{ marginBottom: 12 }}>{erro}</div> : null;
  const k = contratos.find((x) => x.id === contratoId);

  function escolher(id: string) {
    const novo = contratos.find((x) => x.id === id);
    setContratoId(id);
    setAviso('');
    setErro('');
    setPagamento(novo?.pagamentoSugerido ?? 'autorizacao');
    // A medição de valor igual ao da nota já vem escolhida (a nota é o recebimento dela).
    setMedicaoId(novo?.medicoes.find((m) => Math.abs((m.autorizacao?.liquido ?? m.valor) - nota.totais.total) < 0.01 || Math.abs(m.valor - nota.totais.total) < 0.01)?.id ?? '');
    setQs(Object.fromEntries((novo?.itens ?? []).filter((i) => i.sugestao > 0).map((i) => [i.id, campoNumero(i.sugestao)])));
  }

  async function salvar() {
    setErro('');
    setAviso('');
    setOcupado(true);
    try {
      await api(`/fin/notas/${nota.id}/contrato`, {
        metodo: 'PUT',
        corpo: {
          contratoId: contratoId || null,
          pagamento,
          medicaoId: pagamento === 'autorizacao' ? medicaoId || null : null,
          itens: (k?.itens ?? []).map((i) => ({ contratoItemId: i.id, quantidade: lerNumero(qs[i.id] ?? '') ?? 0 })).filter((i) => i.quantidade > 0),
        },
      });
      setAviso(contratoId ? 'Contrato ligado à nota.' : 'Nota sem contrato.');
      aoMudar();
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }

  return (
    <div className="card form" style={{ marginBottom: 12 }}>
      <h3 style={{ margin: 0 }}>Contrato deste fornecedor</h3>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {!nota.contrato && <div className="alerta alerta-aviso">Há contrato vigente. Se a nota é dele, ligue aqui para não pagar duas vezes.</div>}
      <div className="campos">
        <div className="campo">
          <label htmlFor="nc-ct">Contrato</label>
          <select id="nc-ct" value={contratoId} onChange={(e) => escolher(e.target.value)}>
            <option value="">Nota sem contrato</option>
            {contratos.map((x) => <option key={x.id} value={x.id}>{numeroDoc(x.numero)} · {x.objeto}</option>)}
          </select>
        </div>
        {k && (
          <div className="campo">
            <label htmlFor="nc-pg">Quem gera a conta a pagar</label>
            <select id="nc-pg" value={pagamento} onChange={(e) => setPagamento(e.target.value as 'nota' | 'autorizacao')}>
              <option value="nota">Esta nota (material)</option>
              <option value="autorizacao">A autorização (serviço)</option>
            </select>
          </div>
        )}
        {k && pagamento === 'autorizacao' && (
          <div className="campo">
            <label htmlFor="nc-me">Medição que esta nota recebe</label>
            <select id="nc-me" value={medicaoId} onChange={(e) => setMedicaoId(e.target.value)}>
              <option value="">Escolha a medição aprovada</option>
              {k.medicoes.map((m) => (
                <option key={m.id} value={m.id}>
                  {numeroDoc(m.numero)} · {ordinalMedicao(m)} · {formatarData(m.periodoInicio)} a {formatarData(m.periodoFim)} · {formatarMoeda(m.valor)}
                  {m.autorizacao ? ` · AP ${numeroDoc(m.autorizacao.numero)} ${m.autorizacao.status === 'aprovada' ? 'aprovada' : 'aguardando o gestor'}` : ''}
                </option>
              ))}
            </select>
            {!k.medicoes.length && <span className="small tom-aviso">Nenhuma medição aprovada esperando nota. Lance e aprove a medição em Suprimentos antes.</span>}
          </div>
        )}
      </div>
      {k && pagamento === 'nota' && k.itens.length > 0 && (
        <div className="tabela-caixa">
          <table className="tabela tabela-compacta medir-linhas">
            <thead><tr><th>Item do contrato</th><th style={{ textAlign: 'right' }}>Saldo</th><th style={{ textAlign: 'right' }}>Entregue nesta nota</th></tr></thead>
            <tbody>
              {k.itens.map((i) => (
                <tr key={i.id}>
                  <td>{i.descricao}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.saldo, i.unidade)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <input aria-label={`Entregue de ${i.descricao}`} className="mono" inputMode="decimal" style={{ width: 110 }} value={qs[i.id] ?? ''} onChange={(e) => setQs({ ...qs, [i.id]: e.target.value })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {k && (
        <span className="small muted">
          {pagamento === 'nota' ? 'Ao confirmar, a nota gera a conta a pagar e a entrega entra como medição aprovada do contrato.' : 'Ao salvar, a autorização de pagamento da medição é pedida pela alçada da empresa: abaixo do limite já fica aprovada; acima dele o gestor aprova. A nota só é confirmada depois da aprovação; ao confirmar, nasce a conta a pagar da autorização (líquido e impostos retidos).'}
        </span>
      )}
      <div className="acoes">
        <button type="button" className="btn btn-secundario" disabled={ocupado} onClick={salvar}>Salvar contrato</button>
        {aviso && <span className="small" role="status">{aviso}</span>}
      </div>
    </div>
  );
}
