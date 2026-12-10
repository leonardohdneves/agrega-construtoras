import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FormBaixa } from '../componentes/FormBaixa';
import { CabecalhoImpresso } from '../componentes/FolhaImpressa';
import { api, formatarData, formatarMoeda, hojeLocal, NOMES_FORMA, SELO_PARCELA, somarDias, type ContaFinanceira, type Parcela, type TipoLanc } from '../api';

type Situacao = 'vencidas' | 'hoje' | 'semana' | 'mes' | 'abertas' | 'pagas';
const FILTROS: { id: Situacao; texto: string }[] = [
  { id: 'vencidas', texto: 'Vencidas' },
  { id: 'hoje', texto: 'Hoje' },
  { id: 'semana', texto: 'Próximos 7 dias' },
  { id: 'mes', texto: 'Este mês' },
  { id: 'abertas', texto: 'Todas em aberto' },
  { id: 'pagas', texto: 'Pagas no mês' },
];

type Mostrar = 'abertas' | 'pagas' | 'todas';
const MOSTRAR: { id: Mostrar; texto: string }[] = [
  { id: 'abertas', texto: 'Em aberto' },
  { id: 'pagas', texto: 'Pagas' },
  { id: 'todas', texto: 'Todas as parcelas' },
];
type Folha = { tipo: TipoLanc; mostrar: Mostrar; de: string; ate: string; parcelas: Parcela[] };

/** Primeiro e último dia do mês de hoje: período sugerido na impressão. */
function mesAtual(): { de: string; ate: string } {
  const de = `${hojeLocal().slice(0, 7)}-01`;
  return { de, ate: somarDias(`${somarDias(de, 32).slice(0, 7)}-01`, -1) };
}

export function ContasPagarReceber() {
  const [params, setParams] = useSearchParams();
  const tipo: TipoLanc = params.get('tipo') === 'receita' ? 'receita' : 'despesa';
  const situacao = (FILTROS.some((f) => f.id === params.get('situacao')) ? params.get('situacao') : 'abertas') as Situacao;
  // Filtro por fornecedor (a pagar) ou cliente (a receber), guardado na própria URL.
  const pessoaId = /^[0-9a-f-]{36}$/i.test(params.get('pessoa') ?? '') ? (params.get('pessoa') as string) : '';
  const [lista, setLista] = useState<{ parcelas: Parcela[]; total: number; pessoas: { id: string; nome: string }[] } | null>(null);
  const [contas, setContas] = useState<ContaFinanceira[]>([]);
  const [baixando, setBaixando] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [imprimindo, setImprimindo] = useState(false);
  const [painelImpressao, setPainelImpressao] = useState(false);
  const [periodo, setPeriodo] = useState(mesAtual);
  const [mostrar, setMostrar] = useState<Mostrar>('abertas');
  const [folha, setFolha] = useState<Folha | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await api<{ parcelas: Parcela[]; total: number; pessoas: { id: string; nome: string }[] }>(`/fin/parcelas?tipo=${tipo}&situacao=${situacao}${pessoaId ? `&pessoaId=${pessoaId}` : ''}`);
      setLista(r);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, [tipo, situacao, pessoaId]);

  useEffect(() => {
    setLista(null);
    setBaixando(null);
    carregar();
  }, [carregar]);
  useEffect(() => {
    api<{ contas: ContaFinanceira[] }>('/fin/contas').then((r) => setContas(r.contas)).catch(() => {});
  }, []);

  function mudar(p: Record<string, string>) {
    setAviso('');
    setErro('');
    const novo: Record<string, string> = { tipo, situacao, ...(pessoaId ? { pessoa: pessoaId } : {}), ...p };
    // Ao trocar entre pagar e receber, o filtro de pessoa (fornecedor ou cliente) não vale mais.
    if ('tipo' in p) delete novo.pessoa;
    if (!novo.pessoa) delete novo.pessoa;
    setParams(novo, { replace: true });
  }

  async function estornar(p: Parcela) {
    setErro('');
    setOcupado(true);
    try {
      await api(`/fin/parcelas/${p.id}/estornar`, { metodo: 'POST' });
      setAviso(`${tipo === 'despesa' ? 'Pagamento' : 'Recebimento'} de "${p.descricao}" estornado. A parcela voltou para em aberto.`);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  // A folha só existe na tela durante a impressão: depois de montada, abre o diálogo e some ao terminar.
  useEffect(() => {
    if (!folha) return;
    const limpar = () => setFolha(null);
    window.addEventListener('afterprint', limpar, { once: true });
    const t = setTimeout(() => window.print(), 300);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', limpar);
    };
  }, [folha]);

  async function imprimir() {
    setErro('');
    setAviso('');
    if (!periodo.de || !periodo.ate) return setErro('Preencha as duas datas do período.');
    if (periodo.de > periodo.ate) return setErro('A data inicial não pode ser depois da final.');
    setImprimindo(true);
    try {
      const r = await api<{ parcelas: Parcela[]; temMais: boolean }>(`/fin/parcelas?tipo=${tipo}&situacao=${mostrar}&de=${periodo.de}&ate=${periodo.ate}${pessoaId ? `&pessoaId=${pessoaId}` : ''}`);
      if (r.temMais) return setErro('O período tem mais de 2.000 parcelas. Reduza o intervalo de datas para imprimir.');
      if (r.parcelas.length === 0) return setErro('Nenhuma parcela neste período. Ajuste as datas ou a opção "Mostrar".');
      setFolha({ tipo, mostrar, de: periodo.de, ate: periodo.ate, parcelas: r.parcelas });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setImprimindo(false);
    }
  }

  const pagas = situacao === 'pagas';
  const verbo = tipo === 'despesa' ? 'Pagar' : 'Receber';

  return (
    <>
      {folha && <FolhaContas folha={folha} />}
      <div className="cabecalho nao-imprimir">
        <div className="titulo">
          <h1>Contas a pagar e a receber</h1>
          <span className="muted">Cada parcela tem vencimento; ao dar baixa, o valor sai (pagamento) ou entra (recebimento) no saldo da conta escolhida.</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secundario" aria-expanded={painelImpressao} onClick={() => setPainelImpressao(!painelImpressao)}>
            Imprimir
          </button>
          <Link className="btn btn-primario" to={`/fin/lancamentos/novo?tipo=${tipo}`}>
            {tipo === 'despesa' ? 'Nova despesa' : 'Nova receita'}
          </Link>
        </div>
      </div>

      {painelImpressao && (
        <div className="card nao-imprimir" role="group" aria-label="Imprimir contas">
          <h2 style={{ margin: '0 0 12px' }}>Imprimir contas {tipo === 'despesa' ? 'a pagar' : 'a receber'}</h2>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="campo">
              <label htmlFor="imp-de">De</label>
              <input id="imp-de" type="date" value={periodo.de} onChange={(e) => setPeriodo({ ...periodo, de: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="imp-ate">Até</label>
              <input id="imp-ate" type="date" value={periodo.ate} onChange={(e) => setPeriodo({ ...periodo, ate: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="imp-mostrar">Mostrar</label>
              <select id="imp-mostrar" value={mostrar} onChange={(e) => setMostrar(e.target.value as Mostrar)}>
                {MOSTRAR.map((m) => (
                  <option key={m.id} value={m.id}>{m.id === 'pagas' && tipo === 'receita' ? 'Recebidas' : m.texto}</option>
                ))}
              </select>
            </div>
            <button type="button" className="btn btn-primario" disabled={imprimindo} onClick={imprimir}>
              {imprimindo ? 'Preparando…' : 'Imprimir'}
            </button>
            <button type="button" className="btn btn-link" onClick={() => setPainelImpressao(false)}>
              Cancelar
            </button>
          </div>
          <p className="small muted" style={{ margin: '8px 0 0' }}>
            O período vale para o vencimento{mostrar === 'pagas' ? ` (nas ${tipo === 'despesa' ? 'pagas' : 'recebidas'}, para a data de ${tipo === 'despesa' ? 'pagamento' : 'recebimento'})` : ''}. A impressão segue a aba escolhida: {tipo === 'despesa' ? 'a pagar' : 'a receber'}.
          </p>
        </div>
      )}

      <div className="abas nao-imprimir" role="tablist">
        <button type="button" role="tab" aria-selected={tipo === 'despesa'} className={tipo === 'despesa' ? 'ativa' : ''} onClick={() => mudar({ tipo: 'despesa' })}>
          A pagar
        </button>
        <button type="button" role="tab" aria-selected={tipo === 'receita'} className={tipo === 'receita' ? 'ativa' : ''} onClick={() => mudar({ tipo: 'receita' })}>
          A receber
        </button>
      </div>

      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}

      <div className="filtros nao-imprimir">
        {FILTROS.map((f) => (
          <button key={f.id} type="button" className={`chip ${situacao === f.id ? 'chip-ativo' : ''}`} aria-pressed={situacao === f.id} onClick={() => mudar({ situacao: f.id })}>
            {f.id === 'pagas' && tipo === 'receita' ? 'Recebidas no mês' : f.texto}
          </button>
        ))}
        <div className="campo-inline" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <label htmlFor="filtro-pessoa" className="small muted">{tipo === 'despesa' ? 'Fornecedor' : 'Cliente'}</label>
          <select id="filtro-pessoa" value={pessoaId} onChange={(e) => mudar({ pessoa: e.target.value })} style={{ maxWidth: 260 }}>
            <option value="">{tipo === 'despesa' ? 'Todos os fornecedores' : 'Todos os clientes'}</option>
            {pessoaId && !(lista?.pessoas ?? []).some((x) => x.id === pessoaId) && <option value={pessoaId}>Selecionado (sem contas neste filtro)</option>}
            {(lista?.pessoas ?? []).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
          {pessoaId && <button type="button" className="btn btn-link" onClick={() => mudar({ pessoa: '' })}>Limpar</button>}
        </div>
      </div>

      <div className="card tabela-caixa nao-imprimir">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : lista.parcelas.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {pagas ? 'Nada foi baixado neste mês.' : situacao === 'vencidas' ? 'Nenhuma conta vencida.' : 'Nenhuma conta neste período.'}
          </p>
        ) : (
          <table className="tabela cartoes-celular">
            <thead>
              <tr>
                <th>{pagas ? (tipo === 'despesa' ? 'Pago em' : 'Recebido em') : 'Vencimento'}</th>
                <th>Descrição</th>
                <th>{tipo === 'despesa' ? 'Fornecedor / credor' : 'Cliente'}</th>
                <th>Categoria</th>
                <th>Situação</th>
                <th style={{ textAlign: 'right' }}>Valor</th>
                <th><span style={{ position: 'absolute', left: -9999 }}>Ações</span></th>
              </tr>
            </thead>
            <tbody>
              {lista.parcelas.map((p) => (
                <FilaParcela
                  key={p.id}
                  p={p}
                  pagas={pagas}
                  verbo={verbo}
                  ocupado={ocupado}
                  baixando={baixando === p.id}
                  aoBaixar={() => setBaixando(baixando === p.id ? null : p.id)}
                  aoEstornar={() => estornar(p)}
                >
                  <FormBaixa
                    parcela={p}
                    tipo={tipo}
                    contas={contas}
                    aoCancelar={() => setBaixando(null)}
                    aoConcluir={() => {
                      setBaixando(null);
                      setAviso(`"${p.descricao}" ${tipo === 'despesa' ? 'paga' : 'recebida'}.`);
                      carregar();
                    }}
                  />
                </FilaParcela>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5} className="small muted">
                  {lista.parcelas.length} {lista.parcelas.length === 1 ? 'parcela' : 'parcelas'}
                </td>
                <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>{formatarMoeda(lista.total)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </>
  );
}

/** Folha impressa: cabeçalho da empresa, resumo, lista por data e total. */
function FolhaContas({ folha }: { folha: Folha }) {
  const { tipo, mostrar, de, ate, parcelas } = folha;
  const pagasFolha = mostrar === 'pagas';
  const aPagar = tipo === 'despesa';
  const valorDe = (p: Parcela) => (pagasFolha ? p.valorPago ?? 0 : p.valor);
  const total = parcelas.reduce((s, p) => s + valorDe(p), 0);
  const vencidas = parcelas.filter((p) => p.situacao === 'vencida').reduce((s, p) => s + p.valor, 0);
  const titulo = {
    abertas: aPagar ? 'Contas a pagar em aberto' : 'Contas a receber em aberto',
    pagas: aPagar ? 'Contas pagas' : 'Contas recebidas',
    todas: aPagar ? 'Contas a pagar: todas as parcelas' : 'Contas a receber: todas as parcelas',
  }[mostrar];
  const dataRotulo = pagasFolha ? (aPagar ? 'Pago em' : 'Recebido em') : 'Vencimento';
  return (
    <div className="rel-doc rel-contas so-imprimir">
      <CabecalhoImpresso
        tipo={aPagar ? 'Contas a pagar' : 'Contas a receber'}
        numero={`${formatarData(de)} a ${formatarData(ate)}`}
        data={`Emitido em ${formatarData(hojeLocal())}`}
        titulo={titulo}
        sub={pagasFolha ? `Período pela data de ${aPagar ? 'pagamento' : 'recebimento'}` : 'Período pelo vencimento'}
        resumo={[
          [pagasFolha ? (aPagar ? 'Total pago' : 'Total recebido') : 'Total no período', formatarMoeda(total)],
          ['Parcelas', String(parcelas.length)],
          ...(pagasFolha ? [] : ([['Vencidas', formatarMoeda(vencidas)]] as [string, string][])),
        ]}
      />
      <div className="card">
        <table className="tabela">
          <thead>
            <tr>
              <th>{dataRotulo}</th>
              <th>Descrição</th>
              <th>{aPagar ? 'Fornecedor / credor' : 'Cliente'}</th>
              <th>Situação</th>
              <th style={{ textAlign: 'right' }}>Valor</th>
            </tr>
          </thead>
          <tbody>
            {parcelas.map((p) => (
              <tr key={p.id}>
                <td className="mono">{formatarData(pagasFolha ? p.dataPagamento : p.vencimento)}</td>
                <td>
                  {p.descricao}
                  <div className="small muted">
                    {p.totalParcelas && p.totalParcelas > 1 ? `Parcela ${p.numero} de ${p.totalParcelas}` : 'Parcela única'}
                    {p.documento ? ` · ${p.documento}` : ''}
                    {pagasFolha && p.contaNome ? ` · ${p.contaNome}` : ''}
                  </div>
                </td>
                <td>{p.pessoa ?? '—'}</td>
                <td>{SELO_PARCELA[p.situacao].texto}</td>
                <td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(valorDe(p))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>{parcelas.length} {parcelas.length === 1 ? 'parcela' : 'parcelas'}</td>
              <td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function FilaParcela({
  p,
  pagas,
  verbo,
  ocupado,
  baixando,
  aoBaixar,
  aoEstornar,
  children,
}: {
  p: Parcela;
  pagas: boolean;
  verbo: string;
  ocupado: boolean;
  baixando: boolean;
  aoBaixar: () => void;
  aoEstornar: () => void;
  children: ReactNode;
}) {
  const s = SELO_PARCELA[p.situacao];
  return (
    <>
      <tr>
        <td className="mono small">{formatarData(pagas ? p.dataPagamento : p.vencimento)}</td>
        <td>
          <Link to={`/fin/lancamentos/${p.lancamentoId}`} style={{ fontWeight: 500 }}>
            {p.descricao}
          </Link>
          <div className="small muted">
            {p.totalParcelas && p.totalParcelas > 1 ? `Parcela ${p.numero} de ${p.totalParcelas}` : 'Parcela única'}
            {p.documento ? ` · ${p.documento}` : ''}
            {pagas && p.contaNome ? ` · ${p.contaNome}${p.forma ? ` · ${NOMES_FORMA[p.forma]}` : ''}` : ''}
          </div>
        </td>
        <td className="small">{p.pessoa ?? '—'}</td>
        <td className="small">{p.categorias ?? '—'}</td>
        <td>
          <span className={`selo ${s.classe}`}>{s.texto}</span>
        </td>
        <td className="mono" style={{ textAlign: 'right' }}>
          {formatarMoeda(pagas ? p.valorPago : p.valor)}
          {pagas && (p.juros > 0 || p.desconto > 0) && (
            <div className="small muted">
              {p.juros > 0 ? `+${formatarMoeda(p.juros)} juros` : ''} {p.desconto > 0 ? `−${formatarMoeda(p.desconto)} desc.` : ''}
            </div>
          )}
        </td>
        <td>
          {p.status === 'aberta' ? (
            <button className="btn btn-link" type="button" onClick={aoBaixar} aria-expanded={baixando}>
              {baixando ? 'Fechar' : verbo}
            </button>
          ) : p.status === 'paga' ? (
            <button className="btn btn-link" type="button" disabled={ocupado} onClick={aoEstornar}>
              Estornar
            </button>
          ) : null}
        </td>
      </tr>
      {baixando && (
        <tr className="linha-form">
          <td colSpan={7}>{children}</td>
        </tr>
      )}
    </>
  );
}
