import { LeituraIa, type DadosLidos } from '../componentes/LeituraIa';
import { CabecalhoImpresso } from '../componentes/FolhaImpressa';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useSessao } from '../sessao';
import { api, ErroApi, formatarData, formatarDataHora, formatarDocumento, formatarMoeda, hojeLocal, lerNumero, moedaCampo, NOMES_FORMA, somarDias, type FormaPagamento, type PlanoConta } from '../api';
import { CabecalhoDocumento } from '../componentes/Documento';
import { BotoesFoto, FotosAEnviar, RegistroFotografico, enviarFotosMedicao, type FotoNova } from '../componentes/FotosMedicao';
import {
  Assinatura,
  campoNumero,
  numeroDoc,
  ordinalMedicao,
  precoUn,
  qtd,
  Selo,
  SELO_AUTORIZACAO,
  SELO_MEDICAO,
  textoRetencoes,
  type Contrato,
  type ContratoResumo,
  type Medicao,
  type MedicaoResumo,
  type Retencoes,
} from '../componentes/Suprimentos';

/** Categorias de despesa que um desconto pode abater. */
function usePlanosDespesa(): PlanoConta[] {
  const [planos, setPlanos] = useState<PlanoConta[]>([]);
  useEffect(() => {
    api<{ contas: PlanoConta[] }>('/fin/plano-contas').then((r) => setPlanos(r.contas.filter((p) => p.tipo === 'despesa' && p.aceitaLancamento && p.ativo))).catch(() => {});
  }, []);
  return planos;
}

/** Escolha da categoria do desconto; a categoria já gravada aparece mesmo se saiu da lista. */
function CategoriaDesconto({ rotulo, valor, nome, planos, aoMudar }: { rotulo: string; valor: string; nome?: string | null; planos: PlanoConta[]; aoMudar: (v: string) => void }) {
  return (
    <select aria-label={rotulo} style={{ flex: '1 1 220px', maxWidth: 340 }} value={valor} onChange={(e) => aoMudar(e.target.value)}>
      <option value="">Sem categoria (só reduz o serviço)</option>
      {valor && !planos.some((p) => p.id === valor) && <option value={valor}>{nome ?? 'Categoria atual'}</option>}
      {planos.map((p) => <option key={p.id} value={p.id}>{p.codigo} {p.nome}</option>)}
    </select>
  );
}

/** Na medição já lançada: define a categoria dos descontos enquanto a conta a pagar não existe. */
function CategoriasDosDescontos({ medicao, aoSalvar }: { medicao: Medicao; aoSalvar: (m: Medicao) => void }) {
  const planos = usePlanosDespesa();
  const [cats, setCats] = useState<Record<string, string>>(() => Object.fromEntries(medicao.descontos.map((x) => [x.id, x.planoContaId ?? ''])));
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const mudou = medicao.descontos.some((x) => (cats[x.id] ?? '') !== (x.planoContaId ?? ''));
  async function salvar() {
    setErro('');
    setOcupado(true);
    try {
      const r = await api<{ medicao: Medicao }>(`/sup/medicoes/${medicao.id}/descontos-categorias`, { corpo: { descontos: medicao.descontos.map((x) => ({ id: x.id, planoContaId: cats[x.id] || null })) } });
      aoSalvar(r.medicao);
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }
  return (
    <div className="nao-imprimir" style={{ marginBottom: 12 }}>
      <b className="small">Categoria dos descontos</b>
      <div className="small muted">Escolha a categoria em que esse gasto foi lançado. No recebimento, o serviço entra sem o desconto e essa categoria é abatida. O valor a pagar não muda.</div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {medicao.descontos.map((x) => (
        <div key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
          <span style={{ flex: '1 1 220px' }}>{x.descricao} <span className="mono">{formatarMoeda(x.valor)}</span></span>
          <CategoriaDesconto rotulo={`Categoria do desconto ${x.descricao}`} valor={cats[x.id] ?? ''} nome={x.planoConta} planos={planos} aoMudar={(v) => setCats({ ...cats, [x.id]: v })} />
        </div>
      ))}
      <button type="button" className="btn btn-secundario" style={{ marginTop: 8 }} disabled={!mudou || ocupado} onClick={() => void salvar()}>{ocupado ? 'Salvando…' : 'Salvar categorias'}</button>
    </div>
  );
}

const FILTROS = [
  { id: '', texto: 'Recentes' },
  { id: 'aprovacao', texto: 'Para aprovar' },
  { id: 'autorizar', texto: 'Aguardando nota e autorização' },
  { id: 'aprovadas', texto: 'Aprovadas' },
  { id: 'canceladas', texto: 'Reprovadas e canceladas' },
];
const pctTxt = (n: number) => `${(n * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

export function SupMedicoes() {
  const [params, setParams] = useSearchParams();
  const filtro = params.get('status') ?? '';
  const [lista, setLista] = useState<MedicaoResumo[] | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    setLista(null);
    api<{ medicoes: MedicaoResumo[] }>(`/sup/medicoes${filtro ? `?status=${filtro}` : ''}`)
      .then((r) => setLista(r.medicoes))
      .catch((e) => setErro((e as Error).message));
  }, [filtro]);
  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Medições</h1>
          <span className="muted">O que cada prestador executou no período. Aprovada, a medição vira autorização de pagamento.</span>
        </div>
        <Link className="btn btn-primario" to="/sup/medicoes/nova">Nova medição</Link>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <div className="abas" role="tablist">
        {FILTROS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filtro === f.id} className={filtro === f.id ? 'ativa' : ''} onClick={() => setParams(f.id ? { status: f.id } : {}, { replace: true })}>
            {f.texto}
          </button>
        ))}
      </div>
      <div className="card tabela-caixa">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : lista.length === 0 ? (
          <p className="muted">Nenhuma medição aqui.</p>
        ) : (
          <table className="tabela">
            <thead><tr><th>Nº</th><th>Contrato</th><th>Período</th><th style={{ textAlign: 'right' }}>Valor</th><th>Situação</th><th>Pagamento</th></tr></thead>
            <tbody>
              {lista.map((m) => (
                <tr key={m.id}>
                  <td className="mono"><Link to={`/sup/medicoes/${m.id}`}>{numeroDoc(m.numero)}</Link></td>
                  <td>
                    <b>{m.fornecedor}</b> <span className="small muted">· contrato {numeroDoc(m.contratoNumero)} · {ordinalMedicao(m)}</span>
                    <div className="small">{m.objeto}</div>
                  </td>
                  <td>{formatarData(m.periodoInicio)} a {formatarData(m.periodoFim)}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(m.valor)}</td>
                  <td><Selo s={SELO_MEDICAO[m.status]} /></td>
                  <td className="small">
                    {m.notaId ? <Link to={`/fin/notas/${m.notaId}`}>pela nota fiscal</Link> : m.autorizacao ? <Link to={`/sup/autorizacoes/${m.autorizacao.id}`}>AP nº {numeroDoc(m.autorizacao.numero)}</Link> : m.status === 'aprovada' ? <span className="tom-aviso">falta autorizar</span> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ---------- Formulário ----------
function FormMedicao({ contrato, inicial, aoSalvar, aoCancelar }: { contrato: Contrato; inicial?: Medicao; aoSalvar: (m: Medicao, erroFotos?: string) => void; aoCancelar?: () => void }) {
  const ultima = [...contrato.medicoes].filter((m) => m.status !== 'cancelada' && m.id !== inicial?.id).sort((a, b) => (b.sequencia ?? 0) - (a.sequencia ?? 0))[0];
  const [f, setF] = useState({
    periodoInicio: inicial?.periodoInicio ?? (ultima ? somarDias(ultima.periodoFim, 1) : contrato.inicio),
    periodoFim: inicial?.periodoFim ?? hojeLocal(),
    data: inicial?.data ?? hojeLocal(),
    observacao: inicial?.observacao ?? '',
  });
  const [fotos, setFotos] = useState<FotoNova[]>([]);
  const [qs, setQs] = useState<Record<string, string>>(() => Object.fromEntries((inicial?.itens ?? []).map((i) => [i.contratoItemId, i.atual ? campoNumero(i.atual) : ''])));
  // Global com planilha mede por quantitativos, valor ou %; sem planilha, só valor ou %.
  const temPlanilha = contrato.itens.length > 0;
  const [modoGlobal, setModoGlobal] = useState<'quantidades' | 'valor' | 'percentual'>(inicial ? (inicial.base === 'quantidades' ? 'quantidades' : 'valor') : temPlanilha ? 'quantidades' : 'valor');
  const porItens = contrato.tipo === 'itens' || (temPlanilha && modoGlobal === 'quantidades');
  const [valorGlobal, setValorGlobal] = useState(inicial && contrato.tipo === 'global' ? moedaCampo(inicial.valor) : '');
  // Em cada linha vale a quantidade; digitando o % ou o valor, ela é calculada. Guarda o texto do campo em edição.
  const [edicao, setEdicao] = useState<{ chave: string; texto: string } | null>(null);
  // Valor digitado (ou calculado do %) que vale exatamente: a quantidade tem só 3 casas e não reproduz o centavo.
  const [exatos, setExatos] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      (inicial?.itens ?? [])
        .filter((x) => x.atual > 0 && Math.abs(x.valorAtual - x.atual * x.precoUnitario) > 0.005)
        .map((x) => [x.contratoItemId, x.valorAtual]),
    ),
  );
  const [pctTodos, setPctTodos] = useState('');
  const [ds, setDs] = useState<{ descricao: string; valor: string; plano: string; planoNome?: string | null }[]>(() => (inicial?.descontos ?? []).map((x) => ({ descricao: x.descricao, valor: moedaCampo(x.valor), plano: x.planoContaId ?? '', planoNome: x.planoConta })));
  const planos = usePlanosDespesa();
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const { usuario } = useSessao();
  const liberaSemAfericao = usuario?.perfil === 'dono' || usuario?.perfil === 'gestor';
  // A obra só mede o aferido e a medição passou: o gestor pode seguir com justificativa.
  const [semAfericao, setSemAfericao] = useState<string | null>(null);
  // OS de campo concluídas e ainda não medidas: preenchem as quantidades sem redigitar.
  const [osPendentes, setOsPendentes] = useState<{ id: string; codigo: string; contratoItemId: string; quantidade: number; unidade: string; servico: string }[]>([]);
  const [osUsadas, setOsUsadas] = useState<string[]>([]);
  useEffect(() => {
    if (inicial || !temPlanilha) return;
    api<{ os: typeof osPendentes }>(`/sup/contratos/${contrato.id}/os-a-medir`).then((r) => setOsPendentes(r.os)).catch(() => setOsPendentes([]));
  }, [contrato.id]);

  function usarOs() {
    const somas = new Map<string, number>();
    for (const o of osPendentes) somas.set(o.contratoItemId, (somas.get(o.contratoItemId) ?? 0) + o.quantidade);
    setModoGlobal('quantidades');
    setQs(Object.fromEntries([...somas].map(([item, q]) => [item, campoNumero(Math.round(q * 1000) / 1000)])));
    setOsUsadas(osPendentes.map((o) => o.id));
    setExatos({});
  }

  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const qtdItem = (i: { id: string }) => r3(lerNumero(qs[i.id] ?? '') ?? 0);
  const valorItem = (i: { id: string; precoUnitario: number }) => exatos[i.id] ?? Math.round(qtdItem(i) * i.precoUnitario * 100) / 100;
  const pctItem = (i: { id: string; quantidade: number; precoUnitario: number }) => (i.quantidade * i.precoUnitario > 0 ? (valorItem(i) / (i.quantidade * i.precoUnitario)) * 100 : (qtdItem(i) / i.quantidade) * 100);
  // Saldo disponível para esta medição = saldo aprovado − pendentes de outras medições.
  const disponivelItem = (i: Contrato['itens'][number]) => r3(i.saldo - i.pendente + (inicial?.itens.find((x) => x.contratoItemId === i.id)?.atual ?? 0));
  const preencher = (q: (i: Contrato['itens'][number]) => number) => {
    setEdicao(null);
    setExatos({});
    setQs(Object.fromEntries(contrato.itens.map((i) => { const n = r3(Math.max(0, q(i))); return [i.id, n ? campoNumero(n) : '']; })));
  };
  function aplicarPct() {
    const p = lerNumero(pctTodos);
    if (!p || p <= 0) return setErro('Informe o percentual para preencher os itens.');
    setErro('');
    preencher((i) => Math.min((i.quantidade * p) / 100, disponivelItem(i)));
  }
  function digitar(chave: string, texto: string, item: string, paraQuantidade: (n: number) => number, paraValor: (n: number) => number) {
    setEdicao({ chave, texto });
    const n = lerNumero(texto);
    setQs({ ...qs, [item]: n === null ? '' : campoNumero(r3(paraQuantidade(n))) });
    const { [item]: _antigo, ...resto } = exatos;
    setExatos(n === null ? resto : { ...resto, [item]: Math.round(paraValor(n) * 100) / 100 });
  }
  const totalDescontos = ds.reduce((s, x) => s + (lerNumero(x.valor) ?? 0), 0);
  const total =
    porItens
      ? contrato.itens.reduce((s, i) => s + valorItem(i), 0)
      : modoGlobal === 'valor'
        ? lerNumero(valorGlobal) ?? 0
        : ((lerNumero(valorGlobal) ?? 0) * (contrato.valorGlobal ?? 0)) / 100;

  // Retenções do contrato sobre o valor medido (percentuais do contrato; o servidor arredonda em centavos, linha a linha).
  const retencoesLinhas = (contrato
    ? ([['caucao', 'Caução'], ['iss', 'ISS'], ['inss', 'INSS'], ['ir', 'IR'], ['pcc', 'PIS/COFINS/CSLL']] as const)
        .map(([k, rotulo]) => ({ rotulo, pct: Number(contrato.retencoes[k] ?? 0), valor: Math.round(total * 100 * Number(contrato.retencoes[k] ?? 0) / 100) / 100 }))
        .filter((r) => r.pct > 0)
    : []);
  const liquidoAPagar = Math.round((total - retencoesLinhas.reduce((t, r) => t + r.valor, 0) - totalDescontos) * 100) / 100;

  const pendenteOutras = Math.max(0, contrato.resumo.pendente - (inicial && inicial.status !== 'reprovada' ? inicial.valor : 0));
  const acumulado = contrato.resumo.medido + pendenteOutras + total;

  function atualizarDesconto(n: number, campo: 'descricao' | 'valor' | 'plano', v: string) {
    setDs(ds.map((x, i) => (i === n ? { ...x, [campo]: v } : x)));
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    try {
      const corpo: Record<string, unknown> = { contratoId: contrato.id, ...f, observacao: f.observacao || null };
      if (porItens) {
        corpo.itens = contrato.itens.map((i) => ({ contratoItemId: i.id, quantidade: qtdItem(i), ...(exatos[i.id] !== undefined ? { valor: exatos[i.id] } : {}) })).filter((x) => x.quantidade > 0);
        if (!(corpo.itens as unknown[]).length) throw new Error('Informe a quantidade executada de pelo menos um item.');
      } else {
        const v = lerNumero(valorGlobal);
        if (!v || v <= 0) throw new Error(modoGlobal === 'valor' ? 'Informe o valor executado.' : 'Informe o percentual executado.');
        corpo[modoGlobal] = v;
      }
      const descontos = [];
      for (const x of ds) {
        if (!x.descricao.trim() && !x.valor.trim()) continue;
        if (!x.descricao.trim()) throw new Error('Informe o que é cada desconto (ex.: adiantamento, alimentação, EPI).');
        const v = lerNumero(x.valor);
        if (!v || v <= 0) throw new Error(`Valor inválido para o desconto "${x.descricao.trim()}".`);
        descontos.push({ descricao: x.descricao.trim(), valor: v, planoContaId: x.plano || null });
      }
      corpo.descontos = descontos;
      if (semAfericao !== null) corpo.justificativaSemAfericao = semAfericao.trim();
      if (!inicial && osUsadas.length && porItens) corpo.osIds = osUsadas;
      setOcupado(true);
      const r = inicial
        ? await api<{ medicao: Medicao }>(`/sup/medicoes/${inicial.id}`, { metodo: 'PUT', corpo })
        : await api<{ medicao: Medicao }>('/sup/medicoes', { corpo });
      // As fotos vão depois da medição salva: se alguma falhar, a medição continua lançada e a tela avisa.
      const envio = fotos.length ? await enviarFotosMedicao(r.medicao.id, fotos) : null;
      aoSalvar(envio?.medicao ?? r.medicao, envio?.erro);
    } catch (err) {
      setErro((err as Error).message);
      if (err instanceof ErroApi && err.dados?.codigo === 'sem_afericao' && liberaSemAfericao && semAfericao === null) setSemAfericao('');
      setOcupado(false);
    }
  }

  return (
    <form className="card form" onSubmit={salvar}>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {semAfericao !== null && (
        <div className="campo">
          <label htmlFor="md-sem-afericao">Justificativa para medir acima do aferido</label>
          <input id="md-sem-afericao" maxLength={500} value={semAfericao} onChange={(e) => setSemAfericao(e.target.value)} placeholder="Ex.: serviço conferido pela diretoria em visita" />
          <span className="small muted">Fica registrada na medição e aparece no cruzamento do painel.</span>
        </div>
      )}
      <div className="campos">
        <div className="campo">
          <label htmlFor="md-ini">Período de</label>
          <input id="md-ini" type="date" value={f.periodoInicio} onChange={(e) => setF({ ...f, periodoInicio: e.target.value })} required />
        </div>
        <div className="campo">
          <label htmlFor="md-fim">até</label>
          <input id="md-fim" type="date" value={f.periodoFim} onChange={(e) => setF({ ...f, periodoFim: e.target.value })} required />
        </div>
        <div className="campo">
          <label htmlFor="md-data">Data da medição</label>
          <input id="md-data" type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} />
        </div>
      </div>
      {osPendentes.length > 0 && (
        <div className="alerta alerta-aviso">
          {osPendentes.length} OS de campo com quantidade aferida a medir: {osPendentes.map((o) => `${o.codigo} (${qtd(o.quantidade, o.unidade)})`).join(', ')}.{' '}
          {osUsadas.length ? <b>Quantidades preenchidas. Confira antes de salvar.</b> : <button type="button" className="btn btn-secundario" onClick={usarOs}>Preencher com as OS</button>}
        </div>
      )}
      {contrato.tipo === 'global' && (
        <div className="campos">
          <div className="campo">
            <span className="rotulo" id="md-modo">Informar</span>
            <div className="segmentado" role="group" aria-labelledby="md-modo">
              {(['quantidades', 'valor', 'percentual'] as const).filter((t) => t !== 'quantidades' || temPlanilha).map((t) => (
                <button key={t} type="button" aria-pressed={modoGlobal === t} className={modoGlobal === t ? 'ativo' : ''} onClick={() => setModoGlobal(t)}>
                  {t === 'quantidades' ? 'Quantitativos' : t === 'valor' ? 'Valor (R$)' : '% do contrato'}
                </button>
              ))}
            </div>
            {!temPlanilha && <span className="small muted">Para medir por quantitativos, cadastre a planilha no contrato (Editar).</span>}
          </div>
          {!porItens && (
            <div className="campo">
              <label htmlFor="md-val">{modoGlobal === 'valor' ? 'Valor executado (R$)' : 'Percentual executado (%)'}</label>
              <input id="md-val" className="mono" inputMode="decimal" value={valorGlobal} onChange={(e) => setValorGlobal(e.target.value)} />
              <span className="small muted">Contrato {formatarMoeda(contrato.valorGlobal)} · saldo {formatarMoeda(contrato.resumo.saldo - pendenteOutras)}</span>
            </div>
          )}
        </div>
      )}
      {porItens && (
        <>
          <div className="medir-linhas medir-todos" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span className="small muted">Preencher todos os itens:</span>
            <input aria-label="Percentual para todos os itens" className="mono" inputMode="decimal" placeholder="%" style={{ width: 90 }} value={pctTodos} onChange={(e) => setPctTodos(e.target.value)} />
            <button type="button" className="btn btn-secundario" onClick={aplicarPct}>Aplicar %</button>
            <button type="button" className="btn btn-secundario" onClick={() => preencher(disponivelItem)}>Medir todo o saldo</button>
            <button type="button" className="btn btn-link" onClick={() => { preencher(() => 0); setPctTodos(''); }}>Limpar</button>
          </div>
          <div className="tabela-caixa">
            <table className="tabela tabela-compacta medir-linhas" style={{ minWidth: 500 }}>
              <thead>
                <tr><th>Item do contrato</th><th style={{ textAlign: 'right' }}>Saldo</th><th style={{ textAlign: 'right' }}>Quantidade</th><th style={{ textAlign: 'right' }}>% do item</th><th style={{ textAlign: 'right' }}>Valor (R$)</th></tr>
              </thead>
              <tbody>
                {contrato.itens.map((i) => {
                  const q = qtdItem(i);
                  const disponivel = disponivelItem(i);
                  const chaveP = `p-${i.id}`;
                  const chaveV = `v-${i.id}`;
                  return (
                    <tr key={i.id}>
                      <td>
                        {i.descricao}
                        <div className="small muted">contratado {qtd(i.quantidade, i.unidade)} · {precoUn(i.precoUnitario)}</div>
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {qtd(disponivel, i.unidade)}
                        {q > disponivel + 0.0005 && <div className="small tom-perigo">passa do saldo</div>}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <input aria-label={`Quantidade de ${i.descricao}`} className="mono" inputMode="decimal" style={{ width: 90 }} value={qs[i.id] ?? ''} onChange={(e) => { setEdicao(null); setQs({ ...qs, [i.id]: e.target.value }); const { [i.id]: _antigo, ...resto } = exatos; setExatos(resto); }} />
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <input aria-label={`Percentual de ${i.descricao}`} className="mono" inputMode="decimal" style={{ width: 72 }} disabled={!i.quantidade}
                          value={edicao?.chave === chaveP ? edicao.texto : q ? campoNumero(pctItem(i), 4) : ''}
                          onChange={(e) => digitar(chaveP, e.target.value, i.id, (n) => (i.quantidade * n) / 100, (n) => (i.quantidade * i.precoUnitario * n) / 100)} onBlur={() => setEdicao(null)} />
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <input aria-label={`Valor de ${i.descricao}`} className="mono" inputMode="decimal" style={{ width: 100 }} disabled={!i.precoUnitario}
                          value={edicao?.chave === chaveV ? edicao.texto : q ? moedaCampo(valorItem(i)) : ''}
                          onChange={(e) => digitar(chaveV, e.target.value, i.id, (n) => n / i.precoUnitario, (n) => n)} onBlur={() => setEdicao(null)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <span className="small muted">Digite em qualquer uma das três colunas; as outras duas se calculam. O percentual aceita até 4 casas. A quantidade tem até 3 casas; o valor que você digita (ou que sai do %) é gravado exatamente como está.</span>
        </>
      )}
      <div className="campo">
        <span className="rotulo">Descontos a deduzir do pagamento</span>
        <span className="small muted">Adiantamentos, alimentação, EPI e outros valores que a obra desconta do terceiro. Se o gasto já foi lançado no financeiro, escolha a categoria dele: ela é abatida e o serviço aparece pelo custo cheio.</span>
        {ds.map((x, n) => (
          <div key={n} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
            <input aria-label={`Descrição do desconto ${n + 1}`} style={{ flex: '1 1 220px' }} maxLength={120} value={x.descricao} placeholder="Ex.: adiantamento, alimentação, EPI" onChange={(e) => atualizarDesconto(n, 'descricao', e.target.value)} />
            <input aria-label={`Valor do desconto ${n + 1}`} className="mono" inputMode="decimal" style={{ maxWidth: 140 }} value={x.valor} placeholder="0,00" onChange={(e) => atualizarDesconto(n, 'valor', e.target.value)} />
            <CategoriaDesconto rotulo={`Categoria do desconto ${n + 1}`} valor={x.plano} nome={x.planoNome} planos={planos} aoMudar={(v) => atualizarDesconto(n, 'plano', v)} />
            <button type="button" className="btn btn-link" onClick={() => setDs(ds.filter((_, i) => i !== n))}>Remover</button>
          </div>
        ))}
        <div>
          <button type="button" className="btn btn-link" style={{ paddingLeft: 0 }} onClick={() => setDs([...ds, { descricao: '', valor: '', plano: '' }])}>+ Adicionar desconto</button>
        </div>
        {totalDescontos > 0 && (
          <span className="small">Total de descontos: <b className="mono">{formatarMoeda(totalDescontos)}</b> · sai do valor a pagar ao fornecedor</span>
        )}
      </div>
      <div className="campos">
        <div className="campo"><span className="small muted">Esta medição</span><b className="mono">{formatarMoeda(total)}</b></div>
        <div className="campo"><span className="small muted">Acumulado do contrato{pendenteOutras > 0 ? ' (com pendentes)' : ''}</span><b className="mono">{contrato.resumo.valorContrato > 0 ? pctTxt(acumulado / contrato.resumo.valorContrato) : '—'}</b></div>
        <div className="campo"><span className="small muted">Saldo depois</span><b className={`mono ${contrato.resumo.valorContrato - acumulado < -0.004 ? 'tom-perigo' : ''}`}>{formatarMoeda(contrato.resumo.valorContrato - acumulado)}</b></div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Retenções do contrato: {textoRetencoes(contrato.retencoes)}</p>
      {/* Totalização depois dos descontos: do valor medido ao líquido a pagar, com as retenções do contrato. */}
      <div className="card" style={{ background: 'var(--superficie-2, transparent)' }}>
        <b>Totalização da medição</b>
        <table className="tabela tabela-compacta" style={{ marginTop: 6 }}>
          <tbody>
            <tr><td>Valor medido</td><td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(total)}</td></tr>
            {retencoesLinhas.map((r) => (
              <tr key={r.rotulo}><td className="muted">(−) {r.rotulo} ({r.pct.toLocaleString('pt-BR')}%)</td><td className="mono muted" style={{ textAlign: 'right' }}>{formatarMoeda(r.valor)}</td></tr>
            ))}
            {totalDescontos > 0 && <tr><td className="muted">(−) Descontos</td><td className="mono muted" style={{ textAlign: 'right' }}>{formatarMoeda(totalDescontos)}</td></tr>}
            <tr><td className="forte">Líquido a pagar ao fornecedor</td><td className={`mono forte ${liquidoAPagar < 0 ? 'tom-perigo' : ''}`} style={{ textAlign: 'right' }}>{formatarMoeda(liquidoAPagar)}</td></tr>
          </tbody>
        </table>
        {liquidoAPagar <= 0 && total > 0 && <span className="small tom-perigo">Os descontos e as retenções não podem somar o valor todo da medição.</span>}
      </div>
      <div className="campo">
        <label htmlFor="md-obs">Observação</label>
        <textarea id="md-obs" rows={2} maxLength={1000} value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} placeholder="Frentes de serviço, ocorrências…" />
      </div>
      <div className="campo">
        <span className="rotulo">Fotos da medição</span>
        <span className="small muted">{inicial?.fotos.length ? `Esta medição já tem ${inicial.fotos.length} ${inicial.fotos.length === 1 ? 'foto' : 'fotos'}. As novas entram junto.` : 'Tire a foto na hora ou escolha as que já estão no aparelho. O gestor vê as fotos ao conferir, e elas saem no boletim.'}</span>
        <BotoesFoto ocupado={ocupado} aoEscolher={(novas) => setFotos((x) => [...x, ...novas])} />
        <FotosAEnviar fotos={fotos} aoMudar={setFotos} />
      </div>
      <div className="acoes">
        <button className="btn btn-primario" type="submit" disabled={ocupado}>{ocupado ? (fotos.length ? 'Salvando e enviando fotos…' : 'Salvando…') : inicial ? 'Salvar e enviar ao gestor' : 'Lançar e enviar ao gestor'}</button>
        {aoCancelar && <button className="btn btn-secundario" type="button" onClick={aoCancelar}>Cancelar</button>}
      </div>
    </form>
  );
}

export function NovaMedicao() {
  const navegar = useNavigate();
  const [params, setParams] = useSearchParams();
  const contratoId = params.get('contrato') ?? '';
  const [vigentes, setVigentes] = useState<ContratoResumo[]>([]);
  const [contrato, setContrato] = useState<Contrato | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api<{ contratos: ContratoResumo[] }>('/sup/contratos?status=vigente').then((r) => setVigentes(r.contratos)).catch((e) => setErro((e as Error).message));
  }, []);
  useEffect(() => {
    setContrato(null);
    if (contratoId) api<{ contrato: Contrato }>(`/sup/contratos/${contratoId}`).then((r) => setContrato(r.contrato)).catch((e) => setErro((e as Error).message));
  }, [contratoId]);
  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <Link to="/sup/medicoes" className="small">← Medições</Link>
          <h1>Nova medição</h1>
        </div>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <div className="card form">
        <div className="campo">
          <label htmlFor="nm-ct">Contrato</label>
          <select id="nm-ct" value={contratoId} onChange={(e) => setParams(e.target.value ? { contrato: e.target.value } : {}, { replace: true })}>
            <option value="">Escolha o contrato vigente</option>
            {vigentes.map((k) => <option key={k.id} value={k.id}>{numeroDoc(k.numero)} · {k.fornecedor} · {k.objeto}</option>)}
          </select>
        </div>
      </div>
      {contrato && contrato.status !== 'vigente' && <div className="alerta alerta-erro">Este contrato não está vigente.</div>}
      {contrato && contrato.status === 'vigente' && <FormMedicao contrato={contrato} aoSalvar={(m, erroFotos) => navegar(`/sup/medicoes/${m.id}`, { replace: true, state: erroFotos ? { erroFotos } : null })} />}
    </>
  );
}

// ---------- Autorização a partir da medição ----------
function FormAutorizacao({ m, aoCriar, aoFechar }: { m: Medicao; aoCriar: (id: string) => void; aoFechar: () => void }) {
  const [f, setF] = useState({
    vencimento: somarDias(hojeLocal(), m.contrato.prazoPagamentoDias),
    documento: '',
    formaPagamento: m.contrato.formaPagamento ?? '',
    observacao: '',
  });
  const [ret, setRet] = useState<Record<keyof Retencoes, string>>(() =>
    Object.fromEntries((['caucao', 'iss', 'inss', 'ir', 'pcc'] as const).map((k) => [k, moedaCampo(m.retencoesPrevistas[k])])) as Record<keyof Retencoes, string>,
  );
  const [erro, setErro] = useState('');
  const [avisoLeitura, setAvisoLeitura] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const somaRet = (Object.keys(ret) as (keyof Retencoes)[]).reduce((s, k) => s + (lerNumero(ret[k]) ?? 0), 0);
  const liquido = Math.round((m.valor - somaRet - (m.totalDescontos ?? 0)) * 100) / 100;

  // Leitura da nota de serviço por IA: só preenche o formulário; o usuário confere e emite.
  function aplicarLeitura(d: DadosLidos) {
    setAvisoLeitura('');
    setF((x) => ({
      ...x,
      documento: typeof d.documento === 'string' ? d.documento : x.documento,
      vencimento: typeof d.vencimento === 'string' ? d.vencimento : x.vencimento,
      formaPagamento: typeof d.formaPagamento === 'string' && d.formaPagamento in NOMES_FORMA ? d.formaPagamento : x.formaPagamento,
      observacao: typeof d.observacao === 'string' ? d.observacao : x.observacao,
    }));
    // Só troca a retenção que a nota informa (0 inclusive); a que a nota não traz fica com a % do contrato.
    setRet((x) => {
      const n = { ...x };
      for (const k of ['iss', 'inss', 'ir', 'pcc'] as const) if (typeof d[k] === 'number') n[k] = moedaCampo(d[k] as number);
      return n;
    });
    if (typeof d.valorBruto === 'number' && Math.abs(d.valorBruto - m.valor) > 0.009) {
      setAvisoLeitura(`O valor da nota (${formatarMoeda(d.valorBruto)}) é diferente da medição (${formatarMoeda(m.valor)}). Confira antes de emitir.`);
    }
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setOcupado(true);
    try {
      const r = await api<{ autorizacao: { id: string } }>('/sup/autorizacoes', {
        corpo: {
          medicaoId: m.id,
          vencimento: f.vencimento,
          documento: f.documento || null,
          formaPagamento: f.formaPagamento || null,
          observacao: f.observacao || null,
          retencoes: Object.fromEntries((Object.keys(ret) as (keyof Retencoes)[]).map((k) => [k, lerNumero(ret[k]) ?? 0])),
        },
      });
      aoCriar(r.autorizacao.id);
    } catch (err) {
      setErro((err as Error).message);
      setOcupado(false);
    }
  }

  return (
    <form className="card form nao-imprimir" onSubmit={salvar}>
      <h2>Autorização de pagamento</h2>
      <span className="small muted">As retenções vêm das % do contrato. Ajuste se a nota de serviço trouxer valores diferentes.</span>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {(m.contrato.escopo === 'mat' || m.contrato.escopo === 'mat_eq') && (
        <div className="alerta alerta-aviso">Contrato de fornecimento: o normal é pagar pela nota fiscal (ligue a nota ao contrato). Emitir aqui e lançar a nota solta paga duas vezes.</div>
      )}
      <LeituraIa caminhoLeitura="/sup/autorizacoes/leitura" rotulo="Preencher pela nota de serviço (foto ou PDF)" aoLer={aplicarLeitura} />
      {avisoLeitura && <div className="alerta" role="status">{avisoLeitura}</div>}
      <div className="campos">
        <div className="campo">
          <label htmlFor="ap-doc">Nota de serviço / documento</label>
          <input id="ap-doc" maxLength={80} value={f.documento} onChange={(e) => setF({ ...f, documento: e.target.value })} placeholder="Ex.: NFS-e 1234" />
        </div>
        <div className="campo">
          <label htmlFor="ap-venc">Vencimento</label>
          <input id="ap-venc" type="date" value={f.vencimento} onChange={(e) => setF({ ...f, vencimento: e.target.value })} required />
        </div>
        <div className="campo">
          <label htmlFor="ap-forma">Forma de pagamento</label>
          <select id="ap-forma" value={f.formaPagamento} onChange={(e) => setF({ ...f, formaPagamento: e.target.value })}>
            <option value="">A combinar</option>
            {(Object.keys(NOMES_FORMA) as FormaPagamento[]).map((k) => <option key={k} value={k}>{NOMES_FORMA[k]}</option>)}
          </select>
        </div>
      </div>
      <div className="campos">
        {(['caucao', 'iss', 'inss', 'ir', 'pcc'] as const).map((k) => (
          <div className="campo" key={k}>
            <label htmlFor={`ap-${k}`}>{{ caucao: 'Caução', iss: 'ISS', inss: 'INSS', ir: 'IR', pcc: 'PIS/COFINS/CSLL' }[k]} (R$){m.contrato.retencoes[k] ? ` · ${m.contrato.retencoes[k].toLocaleString('pt-BR')}%` : ''}</label>
            <input id={`ap-${k}`} className="mono" inputMode="decimal" value={ret[k]} onChange={(e) => setRet({ ...ret, [k]: e.target.value })} />
          </div>
        ))}
      </div>
      <p style={{ margin: 0 }}>
        Bruto <b className="mono">{formatarMoeda(m.valor)}</b> − retenções <b className="mono">{formatarMoeda(somaRet)}</b>{m.totalDescontos > 0 && <> − descontos <b className="mono">{formatarMoeda(m.totalDescontos)}</b></>} = líquido a pagar <b className="mono">{formatarMoeda(liquido)}</b>
      </p>
      <div className="campo">
        <label htmlFor="ap-obs">Observação</label>
        <input id="ap-obs" maxLength={500} value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} placeholder="Dados bancários, instruções…" />
      </div>
      <div className="acoes">
        <button className="btn btn-primario" type="submit" disabled={ocupado || liquido <= 0}>Emitir autorização</button>
        <button className="btn btn-secundario" type="button" onClick={aoFechar}>Fechar</button>
      </div>
    </form>
  );
}

// ---------- Detalhe: boletim de medição ----------
export function MedicaoDetalhe() {
  const { usuario } = useSessao();
  const liberaSemAfericao = usuario?.perfil === 'dono' || usuario?.perfil === 'gestor';
  const { id } = useParams();
  const navegar = useNavigate();
  const [m, setM] = useState<Medicao | null>(null);
  const [contrato, setContrato] = useState<Contrato | null>(null);
  // Vindo da medição nova, quando alguma foto não foi enviada.
  const { state } = useLocation() as { state: { erroFotos?: string } | null };
  const [erro, setErro] = useState(state?.erroFotos ?? '');
  const [aviso, setAviso] = useState('');
  const [modo, setModo] = useState<'editar' | 'reprovar' | 'autorizar' | null>(null);
  const [motivo, setMotivo] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(() => {
    api<{ medicao: Medicao }>(`/sup/medicoes/${id}`).then((r) => setM(r.medicao)).catch((e) => setErro((e as Error).message));
  }, [id]);
  useEffect(carregar, [carregar]);
  useEffect(() => {
    if (modo === 'editar' && m) api<{ contrato: Contrato }>(`/sup/contratos/${m.contratoId}`).then((r) => setContrato(r.contrato)).catch((e) => setErro((e as Error).message));
  }, [modo, m]);

  async function executar(rota: string, msg: string, corpo?: unknown) {
    if (!m) return;
    setErro('');
    setAviso('');
    setOcupado(true);
    try {
      setM((await api<{ medicao: Medicao }>(`/sup/medicoes/${m.id}/${rota}`, { metodo: 'POST', corpo })).medicao);
      setAviso(msg);
      setModo(null);
      setMotivo('');
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }

  if (!m) return erro ? <div className="alerta alerta-erro">{erro}</div> : <p className="muted">Carregando…</p>;
  const editavel = m.status === 'rascunho' || m.status === 'reprovada';
  // Aguardando o gestor, ainda dá para corrigir: ao salvar, a medição volta para a aprovação.
  const corrigivel = editavel || m.status === 'aguardando_aprovacao';
  const k = m.contrato;

  return (
    <div className="rel-doc">
      <div className="nao-imprimir">
        <Link to="/sup/medicoes" className="small">← Medições</Link> · <Link to={`/sup/contratos/${m.contratoId}`} className="small">Contrato {numeroDoc(k.numero)}</Link>
      </div>
      <CabecalhoImpresso
        tipo="Boletim de medição"
        numero={`nº ${String(m.sequencia ?? m.numero).padStart(2, '0')}`}
        data={`${formatarData(m.periodoInicio)} a ${formatarData(m.periodoFim)}`}
        titulo="Medição de serviços"
        sub={`Contrato nº ${numeroDoc(k.numero)} · ${k.fornecedor.razaoSocial} · ${k.objeto}`}
        resumo={[['Contratado', formatarMoeda(m.totais.contrato)], ['Nesta medição', formatarMoeda(m.totais.atual)], ['Acumulado', pctTxt(m.totais.percentualAcumulado)], ['Líquido a pagar', formatarMoeda(m.retencoesPrevistas.liquidoAPagar)]]}
      />
      {m.totais.contrato > 0 && (
        <div className="so-imprimir folha-avanco" aria-hidden="true">
          <i style={{ width: `${(m.totais.anterior / m.totais.contrato) * 100}%` }} />
          <i className="agora" style={{ width: `${(m.totais.atual / m.totais.contrato) * 100}%` }} />
        </div>
      )}
      <CabecalhoDocumento
        modulo="Suprimentos"
        titulo={`Boletim de medição · ${ordinalMedicao(m)}`}
        descricao={`Contrato nº ${numeroDoc(k.numero)} · ${k.objeto}`}
        filtros={[`Período: ${formatarData(m.periodoInicio)} a ${formatarData(m.periodoFim)}`, `Medição nº ${numeroDoc(m.numero)}`, `Data: ${formatarData(m.data)}`, `Situação: ${SELO_MEDICAO[m.status].texto}`]}
      />
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}
      {m.status === 'reprovada' && m.motivoReprovacao && <div className="alerta alerta-erro nao-imprimir">Reprovada por {m.aprovadoPor ?? '—'}: {m.motivoReprovacao}. Ajuste e envie de novo.</div>}
      {m.status === 'aguardando_aprovacao' && <div className="alerta alerta-info nao-imprimir">Aguardando aprovação desde {formatarDataHora(m.enviadoAprovacaoEm)}. {m.regrasAprovacao}</div>}

      {modo === 'editar' ? (
        contrato ? <FormMedicao contrato={contrato} inicial={m} aoSalvar={(n, erroFotos) => { setM(n); setModo(null); setErro(erroFotos ?? ''); setAviso(n.status === 'aprovada' ? 'Medição alterada e aprovada automaticamente.' : 'Medição alterada e enviada de novo ao gestor para aprovação.'); }} aoCancelar={() => setModo(null)} /> : <p className="muted">Carregando…</p>
      ) : (
        <>
          <div className="card doc-partes">
            <div>
              <span className="rotulo">Contratada</span>
              <strong>{k.fornecedor.razaoSocial}</strong>
              {k.fornecedor.documento && <span>CNPJ/CPF {formatarDocumento(k.fornecedor.documento)}</span>}
            </div>
            <div>
              <span className="rotulo">Contrato</span>
              <span>Valor {formatarMoeda(m.totais.contrato)} · {k.tipo === 'itens' ? 'por itens' : 'valor global'}</span>
              <span>Retenções: {textoRetencoes(k.retencoes)}</span>
            </div>
          </div>

          {m.itens.length > 0 ? (
            <div className="card tabela-caixa">
              <table className="tabela tabela-compacta boletim">
                <thead>
                  <tr>
                    <th rowSpan={2}>Serviço</th>
                    <th rowSpan={2} style={{ textAlign: 'right' }}>Contratado</th>
                    <th rowSpan={2} style={{ textAlign: 'right' }}>Preço</th>
                    <th colSpan={3} style={{ textAlign: 'center' }}>Quantidade</th>
                    <th rowSpan={2} style={{ textAlign: 'right' }}>Saldo</th>
                    <th rowSpan={2} style={{ textAlign: 'right' }}>Valor no período</th>
                  </tr>
                  <tr><th style={{ textAlign: 'right' }}>Anterior</th><th style={{ textAlign: 'right' }}>No período</th><th style={{ textAlign: 'right' }}>Acumulado</th></tr>
                </thead>
                <tbody>
                  {m.itens.map((i) => (
                    <tr key={i.contratoItemId}>
                      <td>{i.descricao}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.quantidadeContrato, i.unidade)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{precoUn(i.precoUnitario)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.anterior)}</td>
                      <td className="mono forte" style={{ textAlign: 'right' }}>{qtd(i.atual)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.acumulado)} <span className="small muted">({pctTxt(i.percentualAcumulado)})</span></td>
                      <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.saldo)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(i.valorAtual)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="card tabela-caixa">
            <h2>Resumo financeiro</h2>
            <table className="tabela tabela-compacta">
              <tbody>
                <tr><td>Valor do contrato</td><td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(m.totais.contrato)}</td></tr>
                <tr><td>Medido anteriormente (aprovado)</td><td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(m.totais.anterior)}</td></tr>
                <tr><td className="forte">Esta medição</td><td className="mono forte" style={{ textAlign: 'right' }}>{formatarMoeda(m.totais.atual)}</td></tr>
                <tr><td>Acumulado ({pctTxt(m.totais.percentualAcumulado)})</td><td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(m.totais.acumulado)}</td></tr>
                <tr><td>Saldo do contrato</td><td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(m.totais.saldo)}</td></tr>
              </tbody>
            </table>
            {(Object.values(k.retencoes).some((v) => v > 0)) && (
              <p className="small" style={{ marginBottom: 0 }}>
                Retenções previstas: caução {formatarMoeda(m.retencoesPrevistas.caucao)} · impostos {formatarMoeda(m.retencoesPrevistas.iss + m.retencoesPrevistas.inss + m.retencoesPrevistas.ir + m.retencoesPrevistas.pcc)} · líquido previsto <b className="mono">{formatarMoeda(m.retencoesPrevistas.liquido)}</b>
              </p>
            )}
            {m.descontos.length > 0 && (
              <div className="small" style={{ marginBottom: 8 }}>
                <b>Descontos a deduzir do pagamento:</b>{' '}
                {m.descontos.map((x, n) => (
                  <span key={x.id}>{n > 0 && ' · '}{x.descricao} <span className="mono">{formatarMoeda(x.valor)}</span>{x.planoConta && <span className="muted"> ({x.planoConta})</span>}</span>
                ))}{' '}
                = <b className="mono">{formatarMoeda(m.totalDescontos)}</b> · líquido a pagar após descontos <b className="mono">{formatarMoeda(m.retencoesPrevistas.liquidoAPagar)}</b>
              </div>
            )}
            {m.descontos.length > 0 && m.descontosCategorizaveis && !editavel && (
              <CategoriasDosDescontos key={m.id} medicao={m} aoSalvar={(n) => { setM(n); setAviso('Categorias dos descontos salvas.'); }} />
            )}
            {m.observacao && <p className="small"><b>Observação:</b> {m.observacao}</p>}
          </div>

          <RegistroFotografico medicao={m} aoMudar={setM} />

          {m.autorizacao && (
            <div className="alerta alerta-info nao-imprimir">
              Pagamento: <Link to={`/sup/autorizacoes/${m.autorizacao.id}`}>autorização nº {numeroDoc(m.autorizacao.numero)}</Link> · <Selo s={SELO_AUTORIZACAO[m.autorizacao.status]} />
            </div>
          )}

          {m.notaId && (
            <div className="alerta alerta-info nao-imprimir">Entrega registrada por <Link to={`/fin/notas/${m.notaId}`}>nota fiscal</Link>, que já gerou a conta a pagar.</div>
          )}

          {modo === 'autorizar' && <FormAutorizacao m={m} aoCriar={(aid) => navegar(`/sup/autorizacoes/${aid}`)} aoFechar={() => setModo(null)} />}

          {modo === 'reprovar' && (
            <form className="card form nao-imprimir" onSubmit={(e) => { e.preventDefault(); executar('reprovar', 'Medição reprovada.', { motivo }); }}>
              <div className="campo">
                <label htmlFor="md-mot">Motivo da reprovação</label>
                <input id="md-mot" maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} required />
              </div>
              <div className="acoes">
                <button className="btn btn-perigo" type="submit" disabled={ocupado}>Reprovar</button>
                <button className="btn btn-secundario" type="button" onClick={() => setModo(null)}>Voltar</button>
              </div>
            </form>
          )}

          {!modo && (
            <div className="acoes nao-imprimir">
              {editavel && (
                <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => executar('enviar-aprovacao', 'Medição enviada para aprovação. Ela aparece em Gerencial › Aprovações e no painel do dono.')}>
                  Enviar para aprovação
                </button>
              )}
              {corrigivel && <button className="btn btn-secundario" type="button" onClick={() => setModo('editar')}>Editar</button>}
              {m.status === 'aguardando_aprovacao' && m.autorNaoAprova && <span className="small muted">Você lançou ou enviou esta medição: outro aprovador decide (o dono pode aprovar o que lançou).</span>}
              {m.status === 'aguardando_aprovacao' && m.podeAprovar && (
                <>
                  <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => executar('aprovar', 'Medição aprovada.')}>Aprovar</button>
                  <button className="btn btn-secundario" type="button" onClick={() => setModo('reprovar')}>Reprovar</button>
                </>
              )}
              {m.status === 'aprovada' && !m.autorizacao && !m.notaId && (
                <>
                  {/* Como nos insumos: a nota é lançada pelo financeiro, que escolhe a medição; a autorização nasce pela alçada. */}
                  {liberaSemAfericao ? (
                    <>
                      <Link className="btn btn-primario" to={`/fin/lancamentos?aba=notas&medicao=${m.id}`}>Receber com Nota Fiscal</Link>
                      <button className="btn btn-secundario" type="button" onClick={() => setModo('autorizar')}>Só pedir a autorização</button>
                    </>
                  ) : (
                    <button className="btn btn-primario" type="button" onClick={() => setModo('autorizar')}>Receber com Nota Fiscal</button>
                  )}
                </>
              )}
              {m.status !== 'cancelada' && !m.autorizacao && !m.notaId && <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => executar('cancelar', 'Medição cancelada.')}>Cancelar medição</button>}
            </div>
          )}

          <div className="assinaturas">
            <Assinatura nome={k.fornecedor.razaoSocial} papel="Contratada · de acordo" />
            <Assinatura nome={m.criadoPor ?? ''} papel="Medido por (fiscal)" />
            <Assinatura
              nome={m.aprovacaoAutomatica ? 'Aprovação automática' : m.status === 'aprovada' ? m.aprovadoPor ?? '' : ''}
              papel="Aprovado por"
              detalhe={m.status === 'aprovada' && m.aprovadoEm ? `em ${formatarDataHora(m.aprovadoEm)}` : 'aguardando aprovação'}
            />
          </div>
        </>
      )}
    </div>
  );
}
