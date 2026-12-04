import { combina, FiltroLista } from '../componentes/FiltroLista';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type MouseEvent } from 'react';
import { AvisoLista } from '../componentes/AvisoLista';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, formatarData, formatarMoeda, hojeLocal, lerNumero, somarDias, type PlanoConta } from '../api';
import { opcoesEap } from '../componentes/eapOpcoes';
import { CabecalhoDocumento } from '../componentes/Documento';
import { SeletorBusca } from '../componentes/SeletorBusca';
import { SeletorMultiplo } from '../componentes/SeletorMultiplo';
import {
  Assinatura,
  nomeFornecedor,
  numeroDoc,
  qtd,
  Selo,
  SELO_COTACAO,
  SELO_PEDIDO,
  SELO_SOLICITACAO,
  unidadeTexto,
  useCadastrosCompra,
  ESCOPOS_SERVICO,
  fornecedorAtendeEscopo,
  tiposDoEscopo,
  ROTULO_TIPO_ITEM,
  type TipoItemServico,
  type EscopoServico,
  type ModalidadeEmpreitada,
  ROTULO_MODALIDADE,
  type Solicitacao,
  type SolicitacaoResumo,
  type TipoSolicitacao,
} from '../componentes/Suprimentos';
import { ROTULO_NIVEL } from './EngObras';
import { useSessao } from '../sessao';

const FILTROS = [
  { id: '', texto: 'Em andamento' },
  { id: 'finalizada', texto: 'Finalizadas' },
  { id: 'atendida', texto: 'Atendidas' },
  { id: 'cancelada', texto: 'Canceladas' },
  { id: 'todas', texto: 'Todas' },
];

type ObraLista = { id: string; codigo: string; nome: string; ativo?: boolean };
/** Insumo da obra (necessidade de compra) já apropriado a um nó da EAP. */
type Necessidade = {
  id: string; codigo: string; descricao: string; unidade: string; eapNoId: string | null; eapCodigo: string | null; eapDescricao: string | null;
  unidadeCompra: string | null; quantidadeCompra: number | null;
  quantidade: number; dataNecessaria: string | null; status: 'pendente' | 'solicitada' | 'comprada' | 'cancelada';
};

const ordenarEap = (a: { eapCodigo: string | null; descricao: string }, b: { eapCodigo: string | null; descricao: string }) =>
  (a.eapCodigo ?? '').localeCompare(b.eapCodigo ?? '', 'pt-BR', { numeric: true }) || a.descricao.localeCompare(b.descricao, 'pt-BR');

const CAMINHO_LISTA: Record<TipoSolicitacao, string> = { insumo: '/sup/solicitacoes', servico: '/sup/solicitacoes-servico' };

export function SupSolicitacoes({ tipo = 'insumo' }: { tipo?: TipoSolicitacao }) {
  const [params, setParams] = useSearchParams();
  const filtro = params.get('status') ?? '';
  const [recebida, setLista] = useState<SolicitacaoResumo[] | null>(null);
  const [busca, setBusca] = useState('');
  const [emAndamento, setEmAndamento] = useState<number>();
  const [temMais, setTemMais] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    setLista(null);
    const q = new URLSearchParams({ tipo });
    if (filtro && filtro !== 'todas') q.set('status', filtro);
    api<{ solicitacoes: SolicitacaoResumo[]; temMais?: boolean }>(`/sup/solicitacoes?${q}`)
      .then((r) => {
        const andando = r.solicitacoes.filter((s) => ['aberta', 'finalizada', 'em_cotacao'].includes(s.status));
        // Sem filtro vêm também as recentes já atendidas: "Em andamento" fica só com o que está em andamento.
        setLista(filtro ? r.solicitacoes : andando);
        if (!filtro || filtro === 'todas') setEmAndamento(andando.length);
        setTemMais(!!r.temMais);
      })
      .catch((e) => setErro((e as Error).message));
  }, [filtro, tipo]);

  const servico = tipo === 'servico';
  const lista = recebida && recebida.filter((s) => combina(busca, numeroDoc(s.numero), s.obra?.codigo, s.obra?.nome, s.resumo, s.solicitante));
  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>{servico ? 'Solicitação de serviços' : 'Solicitações de compra'}</h1>
          <span className="muted">
            {servico
              ? 'Serviços cadastrados na obra (composições). Finalizada e cotada, cada fornecedor vencedor recebe um contrato.'
              : 'Cada solicitação é de uma obra e usa os insumos apropriados à EAP. Finalizada, ela vai para a cotação.'}
          </span>
        </div>
        <div className="acoes">
          <Link className="btn btn-primario" to={`${CAMINHO_LISTA[tipo]}/nova`}>{servico ? 'Nova solicitação de serviços' : 'Nova solicitação'}</Link>
        </div>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <AvisoLista temMais={temMais} limite={500} />
      <FiltroLista opcoes={FILTROS.map((f) => (f.id === '' ? { ...f, n: emAndamento } : f))} valor={filtro} aoMudar={(id) => setParams(id ? { status: id } : {}, { replace: true })} busca={busca} aoBuscar={setBusca} placeholder="Buscar insumo, obra ou número…" />
      <div className="card tabela-caixa">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : lista.length === 0 ? (
          <p className="muted">{busca ? 'Nada encontrado para essa busca.' : `Nenhuma solicitação ${filtro ? 'nesta situação' : 'em andamento'}.`}</p>
        ) : (
          <table className="tabela">
            <thead>
              <tr>
                <th>Nº</th>
                <th>Obra</th>
                <th>Data</th>
                <th>Itens</th>
                <th>Precisa até</th>
                <th>Solicitante</th>
                <th>Situação</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((s) => (
                <tr key={s.id}>
                  <td className="mono"><Link to={`/sup/solicitacoes/${s.id}`}>{numeroDoc(s.numero)}</Link></td>
                  <td className="small">{s.obra ? `${s.obra.codigo} · ${s.obra.nome}` : '—'}</td>
                  <td>{formatarData(s.data)}</td>
                  <td>{s.itens} {servico ? (s.itens === 1 ? 'item' : 'itens') : s.itens === 1 ? 'insumo' : 'insumos'}<div className="small muted">{s.resumo}</div></td>
                  <td className={s.urgente ? 'tom-perigo' : ''}>{s.necessidade ? formatarData(s.necessidade) : '—'}</td>
                  <td className="small">{s.solicitante ?? '—'}</td>
                  <td>
                    <Selo s={SELO_SOLICITACAO[s.status]} />
                    {s.temExcesso && <div><span className="selo selo-aviso" title="Há item acima do saldo orçado, com justificativa">Acima do orçado</span></div>}
                    {s.diasAberta !== null && s.diasAberta > 0 && <div className="small muted">há {s.diasAberta} {s.diasAberta === 1 ? 'dia' : 'dias'}</div>}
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

// ---------- Formulário (nova e edição): obra e insumos apropriados ----------
type InsumoPlanilha = { id: string; codigo: string; descricao: string; unidade: string; unidadesCompra: { unidade: string; fator: number }[] };
type NoEapLista = { id: string; nivel: string; codigo: string; descricao: string };
/** Insumo escolhido direto na planilha da obra, ainda não gravado na solicitação. */
type NovoItem = { chave: string; obraItemId: string; eapNoId: string | null; codigo: string; descricao: string; unidade: string; eapCodigo: string | null; quantidade: number; dataNecessaria: string | null; unidadeCompra: string | null; fatorCompra: number | null; observacao: string | null };

function FormSolicitacao({ inicial, aoSalvar, aoCancelar, aoSujar }: { inicial?: Solicitacao; aoSalvar: (s: Solicitacao) => void; aoCancelar?: () => void; aoSujar?: (sujo: boolean) => void }) {
  const [obras, setObras] = useState<ObraLista[]>([]);
  const [f, setF] = useState({
    obraId: inicial?.obraId ?? '',
    data: inicial?.data ?? hojeLocal(),
    necessidade: inicial?.necessidade ?? somarDias(hojeLocal(), 7),
    observacao: inicial?.observacao ?? '',
  });
  const [necessidades, setNecessidades] = useState<Necessidade[] | null>(null);
  const [insumos, setInsumos] = useState<InsumoPlanilha[]>([]);
  const [nos, setNos] = useState<NoEapLista[]>([]);
  const [nivel, setNivel] = useState<string>('');
  const [marcadas, setMarcadas] = useState<Set<string>>(() => new Set(inicial?.itens.map((i) => i.necessidadeId).filter((x): x is string => !!x) ?? []));
  const [novos, setNovos] = useState<NovoItem[]>([]);
  // Quantidades alteradas nos insumos já salvos nesta solicitação (gravadas ao salvar).
  const [qtdEditada, setQtdEditada] = useState<Record<string, number>>({});
  const [editandoQtd, setEditandoQtd] = useState<{ id: string; texto: string } | null>(null);
  // Estoque da obra por insumo e etapa: mostra se o item pedido já está em estoque e onde.
  const [estoqueObra, setEstoqueObra] = useState<{ obraItemId: string; saldo: number; unidade: string; apropriacoes: { eapNoId: string; eapCodigo: string; quantidade: number }[] }[]>([]);
  useEffect(() => {
    if (!f.obraId) { setEstoqueObra([]); return; }
    api<{ itens: { obraItemId: string; saldo: number; unidade: string; apropriacoes: { eapNoId: string; eapCodigo: string; quantidade: number }[] }[] }>(`/sup/estoque?obraId=${f.obraId}`)
      .then((r) => setEstoqueObra(r.itens))
      .catch(() => setEstoqueObra([]));
  }, [f.obraId]);
  const [add, setAdd] = useState({ obraItemId: '', dataNecessaria: '', unidade: '', observacao: '' });
// Apropriação do insumo escolhido: uma linha por nó da EAP, cada uma com a sua quantidade.
  const [linhas, setLinhas] = useState<{ eapNoId: string; quantidade: string }[]>([{ eapNoId: '', quantidade: '' }]);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    api<{ obras: ObraLista[] }>('/eng/obras')
      .then((r) => setObras(r.obras) /* a lista da API já vem só com obras ativas */)
      .catch((e) => setErro((e as Error).message));
  }, []);

  // Ao escolher a obra: nível de apropriação, insumos da planilha, nós da EAP desse nível e necessidades pendentes.
  useEffect(() => {
    setNovos([]);
    setAdd({ obraItemId: '', dataNecessaria: '', unidade: '', observacao: '' });
    setLinhas([{ eapNoId: '', quantidade: '' }]);
    if (!f.obraId) {
      setNecessidades(null);
      setInsumos([]);
      setNos([]);
      setNivel('');
      return;
    }
    setNecessidades(null);
    Promise.all([
      api<{ obra: { nivelApropriacao: string } }>(`/eng/obras/${f.obraId}`),
      api<{ itens: InsumoPlanilha[] }>(`/eng/obras/${f.obraId}/itens?tipo=insumo`),
      api<{ nos: NoEapLista[] }>(`/eng/obras/${f.obraId}/eap`),
      api<{ necessidades: Necessidade[] }>(`/eng/obras/${f.obraId}/necessidades`),
    ])
      .then(([o, i, e, n]) => {
        setNivel(o.obra.nivelApropriacao);
        setInsumos(i.itens);
        setNos(e.nos);
        setNecessidades(n.necessidades);
      })
      .catch((e) => setErro((e as Error).message));
  }, [f.obraId]);

  // Pendentes com apropriação à EAP (ou já desta solicitação), para incluir sem reescolher o insumo.
  const disponiveis = useMemo(() => {
    const doAtual = new Set(inicial?.itens.map((i) => i.necessidadeId) ?? []);
    return (necessidades ?? []).filter((n) => (n.status === 'pendente' || doAtual.has(n.id)) && n.eapNoId).sort(ordenarEap);
  }, [necessidades, inicial]);
  const semEap = (necessidades ?? []).filter((n) => n.status === 'pendente' && !n.eapNoId).length;
  const totalItens = marcadas.size + novos.length;
  const insumoEscolhido = insumos.find((x) => x.id === add.obraItemId);
  const unidadeDoPedido = insumoEscolhido ? (insumoEscolhido.unidadesCompra.find((u) => u.unidade === add.unidade)?.unidade ?? insumoEscolhido.unidade) : '';
  const totalApropriado = linhas.reduce((s, l) => s + (lerNumero(l.quantidade) ?? 0), 0);

  function confirmarQtd(id: string) {
    if (!editandoQtd) return;
    const q = lerNumero(editandoQtd.texto);
    if (q === null || q <= 0) return setErro('Informe uma quantidade maior que zero.');
    setErro('');
    setQtdEditada({ ...qtdEditada, [id]: q });
    setEditandoQtd(null);
  }

  // Exclui uma apropriação feita por engano (só enquanto ainda está pendente).
  async function excluirNecessidade(n: Necessidade) {
    if (!f.obraId) return;
    if (!window.confirm(`Excluir a apropriação de ${n.descricao}? Ela sai da EAP e não aparece mais para comprar.`)) return;
    setErro('');
    try {
      await api(`/eng/obras/${f.obraId}/necessidades/${n.id}`, { metodo: 'DELETE' });
      setNecessidades((lista) => (lista ?? []).filter((x) => x.id !== n.id));
      setMarcadas((atual) => {
        const novo = new Set(atual);
        novo.delete(n.id);
        return novo;
      });
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function alternar(id: string) {
    setMarcadas((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  }

  const [editandoNovo, setEditandoNovo] = useState<{ chave: string; texto: string } | null>(null);
  function confirmarNovo() {
    if (!editandoNovo) return;
    const q = lerNumero(editandoNovo.texto);
    if (q === null || q <= 0) return setErro('Informe uma quantidade maior que zero.');
    setErro('');
    setNovos(novos.map((n) => (n.chave === editandoNovo.chave ? { ...n, quantidade: q } : n)));
    setEditandoNovo(null);
  }

  function incluirNovo() {
    setErro('');
    const insumo = insumos.find((x) => x.id === add.obraItemId);
    if (!insumo) return setErro('Escolha o insumo da planilha.');
    const compra = add.unidade ? insumo.unidadesCompra.find((u) => u.unidade === add.unidade) : undefined;
    const usados = new Set<string>();
    const incluidos: NovoItem[] = [];
    for (const [k, l] of linhas.entries()) {
      if (nivel !== 'obra' && !l.eapNoId) return setErro(`Linha ${k + 1}: escolha o nó da EAP (${(ROTULO_NIVEL as Record<string, string>)[nivel] ?? nivel}).`);
      if (l.eapNoId && usados.has(l.eapNoId)) return setErro(`Linha ${k + 1}: este nó da EAP já está na apropriação. Use uma linha só para ele.`);
      if (l.eapNoId) usados.add(l.eapNoId);
      const q = lerNumero(l.quantidade);
      if (q === null || q <= 0) return setErro(`Linha ${k + 1}: informe uma quantidade maior que zero.`);
      const no = nos.find((x) => x.id === l.eapNoId);
      incluidos.push({
        chave: `n${Date.now()}${novos.length + k}`,
        obraItemId: insumo.id,
        eapNoId: nivel === 'obra' ? null : l.eapNoId,
        codigo: insumo.codigo,
        descricao: insumo.descricao,
        unidade: insumo.unidade,
        eapCodigo: no?.codigo ?? null,
        quantidade: q,
        dataNecessaria: add.dataNecessaria || null,
        unidadeCompra: compra?.unidade ?? null,
        fatorCompra: compra?.fator ?? null,
        observacao: add.observacao.trim() || null,
      });
    }
    setNovos([...novos, ...incluidos]);
    setAdd({ obraItemId: '', dataNecessaria: '', unidade: '', observacao: '' });
    setLinhas([{ eapNoId: '', quantidade: '' }]);
  }

  // Insumos incluídos e ainda não salvos: a tela avisa antes de sair.
  useEffect(() => { if (!inicial) aoSujar?.(novos.length > 0 && !ocupado); }, [novos.length, ocupado, inicial, aoSujar]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    if (!f.obraId) return setErro('Escolha a obra.');
    if (totalItens === 0) return setErro('Inclua pelo menos um insumo.');
    setOcupado(true);
    try {
      const corpo = {
        obraId: f.obraId,
        data: f.data,
        necessidade: f.necessidade || null,
        observacao: f.observacao || null,
        itens: [
          ...[...marcadas].map((necessidadeId) => ({ necessidadeId, observacao: inicial?.itens.find((i) => i.necessidadeId === necessidadeId)?.observacao ?? null, ...(qtdEditada[necessidadeId] !== undefined ? { quantidade: qtdEditada[necessidadeId] } : {}) })),
          ...novos.map((n) => ({ obraItemId: n.obraItemId, eapNoId: n.eapNoId, quantidade: n.quantidade, unidade: n.unidadeCompra, dataNecessaria: n.dataNecessaria, observacao: n.observacao })),
        ],
      };
      const r = inicial
        ? await api<{ solicitacao: Solicitacao }>(`/sup/solicitacoes/${inicial.id}`, { metodo: 'PUT', corpo })
        : await api<{ solicitacao: Solicitacao }>('/sup/solicitacoes', { corpo });
      aoSalvar(r.solicitacao);
    } catch (err) {
      setErro((err as Error).message);
      setOcupado(false);
    }
  }

  return (
    <form className="card form" onSubmit={salvar}>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <div className="campos">
        <div className="campo">
          <label htmlFor="sol-obra">Obra</label>
          <select id="sol-obra" value={f.obraId} onChange={(e) => { setF({ ...f, obraId: e.target.value }); setMarcadas(new Set()); }}>
            <option value="">Escolha a obra</option>
            {obras.map((o) => <option key={o.id} value={o.id}>{o.codigo} · {o.nome}</option>)}
          </select>
        </div>
        <div className="campo">
          <label htmlFor="sol-data">Data</label>
          <input id="sol-data" type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} />
        </div>
        <div className="campo">
          <label htmlFor="sol-nec">Precisa até</label>
          <input id="sol-nec" type="date" value={f.necessidade ?? ''} onChange={(e) => setF({ ...f, necessidade: e.target.value })} />
        </div>
      </div>

      <h2>Insumos da planilha</h2>
      {!f.obraId && <p className="muted small">Escolha a obra para ver os insumos da planilha dela.</p>}
      {f.obraId && necessidades === null && <p className="muted small">Carregando insumos…</p>}
      {f.obraId && necessidades !== null && (
        <>
          <div className={add.obraItemId ? 'linha-insumo com-unidade' : 'linha-insumo'}>
            <SeletorBusca
              emLinha
              id="sol-ins"
              label="Insumo"
              opcoes={insumos.map((i) => ({ id: i.id, rotulo: `${i.codigo} · ${i.descricao}` }))}
              valor={add.obraItemId}
              onChange={(v) => setAdd({ ...add, obraItemId: v, unidade: '', observacao: '' })}
              vazio="Escolha o insumo"
              resultadosVisiveis
            />
            {(() => {
              const ins = insumos.find((x) => x.id === add.obraItemId);
              if (!ins) return null;
              return (
                <div className="campo">
                  <label htmlFor="sol-un">Unidade do pedido</label>
                  <select id="sol-un" value={add.unidade} onChange={(e) => setAdd({ ...add, unidade: e.target.value })}>
                    <option value="">{ins.unidade} (orçamento)</option>
                    {ins.unidadesCompra.map((u) => <option key={u.unidade} value={u.unidade}>{u.unidade} (1 {u.unidade} = {u.fator.toLocaleString('pt-BR')} {ins.unidade})</option>)}
                  </select>
                  {ins.unidadesCompra.length === 0 && <span className="ajuda">Sem outra unidade de compra cadastrada para este insumo.</span>}
                </div>
              );
            })()}
            <div className="campo">
              <label htmlFor="sol-dn">Precisa até (insumo)</label>
              <input id="sol-dn" type="date" value={add.dataNecessaria} onChange={(e) => setAdd({ ...add, dataNecessaria: e.target.value })} />
            </div>
            {add.obraItemId && (
              <div className="campo" style={{ gridColumn: '1 / -1' }}>
                <label htmlFor="sol-obs-linha">Observação deste insumo</label>
                <input id="sol-obs-linha" maxLength={200} value={add.observacao} onChange={(e) => setAdd({ ...add, observacao: e.target.value })} placeholder="Ex.: cabo azul, bitola, onde será usado" />
              </div>
            )}
            {add.obraItemId && (() => {
              const e = estoqueObra.find((x) => x.obraItemId === add.obraItemId);
              return (
                <p className="small muted" style={{ gridColumn: '1 / -1', margin: 0 }}>
                  {e ? `Em estoque: ${e.saldo.toLocaleString('pt-BR')} ${e.unidade}` : 'Sem estoque deste insumo nesta obra.'}
                  {e && e.apropriacoes.length > 0 && ` · por etapa: ${e.apropriacoes.map((x) => `${x.eapCodigo} ${x.quantidade.toLocaleString('pt-BR')}`).join(' · ')}`}
                </p>
              );
            })()}
          </div>
          {add.obraItemId && linhas.map((l, k) => {
            const nesta = estoqueObra.find((x) => x.obraItemId === add.obraItemId)?.apropriacoes.find((x) => x.eapNoId === l.eapNoId);
            const atualizar = (campos: Partial<{ eapNoId: string; quantidade: string }>) => setLinhas(linhas.map((x, i) => (i === k ? { ...x, ...campos } : x)));
            return (
              <div key={k} className="campos editor-linha">
                {nivel !== 'obra' && (
                  <div className="campo">
                    <label htmlFor={`sol-no-${k}`}>Nó da EAP ({(ROTULO_NIVEL as Record<string, string>)[nivel] ?? nivel})</label>
                    <select id={`sol-no-${k}`} value={l.eapNoId} onChange={(e) => atualizar({ eapNoId: e.target.value })}>
                      <option value="">Escolha…</option>
                      {opcoesEap(nos, nivel).map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
                    </select>
                    {l.eapNoId && nesta && <span className="ajuda">Nesta etapa já há {nesta.quantidade.toLocaleString('pt-BR')} {estoqueObra.find((x) => x.obraItemId === add.obraItemId)?.unidade ?? ''} em estoque.</span>}
                  </div>
                )}
                <div className="campo">
                  <label htmlFor={`sol-qtd-${k}`}>Quantidade{unidadeDoPedido ? ` (${unidadeDoPedido})` : ''}</label>
                  <input id={`sol-qtd-${k}`} className="mono" inputMode="decimal" value={l.quantidade} onChange={(e) => atualizar({ quantidade: e.target.value })} />
                </div>
                {nivel !== 'obra' && linhas.length > 1 && (
                  <div className="campo">
                    <span className="ajuda">&nbsp;</span>
                    <button className="btn btn-link" type="button" onClick={() => setLinhas(linhas.filter((_, i) => i !== k))}>Remover nó</button>
                  </div>
                )}
              </div>
            );
          })}
          {add.obraItemId && linhas.length > 1 && (
            <p className="small muted" style={{ marginTop: 0 }}>Total apropriado: {qtd(totalApropriado, unidadeDoPedido)}.</p>
          )}
          <div className="acoes">
            {add.obraItemId && nivel !== 'obra' && (
              <button className="btn btn-link" type="button" onClick={() => setLinhas([...linhas, { eapNoId: '', quantidade: '' }])}>+ Apropriar em outro nó da EAP</button>
            )}
            <button className="btn btn-secundario" type="button" onClick={incluirNovo}>Incluir insumo</button>
          </div>
        </>
      )}

      {inicial && inicial.itens.some((i) => i.necessidadeId && marcadas.has(i.necessidadeId)) && (
        <>
          <h2>Insumos desta solicitação</h2>
          <div style={{ overflowX: 'auto' }}>
            <table className="tabela">
              <thead>
                <tr><th>EAP</th><th>Insumo</th><th>Un.</th><th className="num">Quantidade</th><th style={{ width: 230 }} /></tr>
              </thead>
              <tbody>
                {inicial.itens.filter((i) => i.necessidadeId && marcadas.has(i.necessidadeId)).map((i) => (
                  <tr key={i.id}>
                    <td className="mono small">{i.eapCodigo ?? '—'}</td>
                    <td>{i.descricao}</td>
                    <td>{unidadeTexto(i.unidade)}</td>
                    <td className="num">
                      {qtd(qtdEditada[i.necessidadeId as string] ?? i.quantidade, i.unidade)}
                      {qtdEditada[i.necessidadeId as string] !== undefined && <div className="small muted">alterada</div>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {editandoQtd?.id === i.necessidadeId ? (
                        <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                          <input aria-label="Nova quantidade" className="mono" style={{ width: 90 }} inputMode="decimal" value={editandoQtd.texto} onChange={(e) => setEditandoQtd({ id: editandoQtd.id, texto: e.target.value })} />
                          <button className="btn btn-link" type="button" onClick={() => confirmarQtd(i.necessidadeId as string)}>Confirmar</button>
                          <button className="btn btn-link" type="button" onClick={() => setEditandoQtd(null)}>Cancelar</button>
                        </span>
                      ) : (
                        <span style={{ display: 'inline-flex', gap: 12 }}>
                          <button className="btn btn-link" type="button" onClick={() => setEditandoQtd({ id: i.necessidadeId as string, texto: String(qtdEditada[i.necessidadeId as string] ?? i.quantidade).replace('.', ',') })}>Editar quantidade</button>
                          <button className="btn btn-link" type="button" onClick={() => alternar(i.necessidadeId as string)}>Excluir</button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted" style={{ marginTop: 0 }}>Excluir tira o insumo desta solicitação ao salvar. Ele volta para a lista de pendentes da obra.</p>
        </>
      )}

      {novos.length > 0 && (
        <table className="tabela">
          <thead>
            <tr><th>EAP</th><th>Insumo</th><th>Un.</th><th className="num">Quantidade</th><th>Precisa até</th><th style={{ width: 230 }} /></tr>
          </thead>
          <tbody>
            {novos.map((n) => (
              <tr key={n.chave}>
                <td className="mono small">{n.eapCodigo ?? '—'}</td>
                <td>{n.descricao}<div className="small muted mono">{n.codigo}</div>{n.observacao && <div className="small">{n.observacao}</div>}</td>
                <td>{unidadeTexto(n.unidadeCompra ?? n.unidade)}</td>
                <td className="num">{qtd(n.quantidade, n.unidadeCompra ?? n.unidade)}{n.fatorCompra ? <div className="small muted">= {qtd(n.quantidade * n.fatorCompra, n.unidade)}</div> : null}</td>
                <td>{n.dataNecessaria ? formatarData(n.dataNecessaria) : '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {editandoNovo?.chave === n.chave ? (
                    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                      <input aria-label="Nova quantidade" className="mono" style={{ width: 90 }} inputMode="decimal" value={editandoNovo.texto} onChange={(e) => setEditandoNovo({ chave: n.chave, texto: e.target.value })} />
                      <button className="btn btn-link" type="button" onClick={confirmarNovo}>Confirmar</button>
                      <button className="btn btn-link" type="button" onClick={() => setEditandoNovo(null)}>Cancelar</button>
                    </span>
                  ) : (
                    <span style={{ display: 'inline-flex', gap: 12 }}>
                      <button className="btn btn-link" type="button" onClick={() => setEditandoNovo({ chave: n.chave, texto: String(n.quantidade).replace('.', ',') })}>Editar</button>
                      <button className="btn btn-link" type="button" onClick={() => setNovos(novos.filter((x) => x.chave !== n.chave))}>Excluir</button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {f.obraId && necessidades !== null && disponiveis.length > 0 && (
        <>
          <h2>Já apropriados e pendentes</h2>
          <p className="small muted" style={{ marginTop: 0 }}>Insumos lançados antes em Engenharia › Obras (apropriação) que ainda não foram pedidos.</p>
          <div style={{ overflowX: 'auto' }}>
            <table className="tabela">
              <thead>
                <tr>
                  <th style={{ width: 40 }} />
                  <th>EAP</th>
                  <th>Insumo</th>
                  <th>Un.</th>
                  <th className="num">Quantidade</th>
                  <th>Precisa até</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {disponiveis.map((n) => (
                  <tr key={n.id}>
                    <td>
                      <input type="checkbox" aria-label={`Incluir ${n.descricao}`} checked={marcadas.has(n.id)} onChange={() => alternar(n.id)} />
                    </td>
                    <td className="mono small">{n.eapCodigo} <span className="muted">{n.eapDescricao}</span></td>
                    <td>{n.descricao}<div className="small muted mono">{n.codigo}</div></td>
                    <td>{unidadeTexto(n.unidadeCompra ?? n.unidade)}</td>
                    <td className="num">{qtd(n.quantidadeCompra ?? n.quantidade, n.unidadeCompra ?? n.unidade)}</td>
                    <td>{n.dataNecessaria ? formatarData(n.dataNecessaria) : '—'}</td>
                    <td>
                      {n.status === 'pendente' && (
                        <button className="btn btn-link" type="button" onClick={() => excluirNecessidade(n)}>Excluir</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {semEap > 0 && <p className="small tom-perigo">{semEap} insumo(s) pendente(s) desta obra ainda não estão apropriados a um nó da EAP e não podem ser comprados.</p>}

      <div className="campo">
        <label htmlFor="sol-obs">Observação</label>
        <textarea id="sol-obs" rows={2} maxLength={500} value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} placeholder="Onde será usado, marca preferida, urgência…" />
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>{totalItens} {totalItens === 1 ? 'insumo na solicitação' : 'insumos na solicitação'}.</p>
      {!inicial && <p className="small muted" style={{ marginTop: 0 }}>O Salvar guarda a solicitação como aberta: você pode sair, voltar em Solicitações, completar os insumos e registrar quando terminar.</p>}
      <div className="acoes">
        <button className="btn btn-primario" type="submit" disabled={ocupado || !f.obraId || totalItens === 0}>{ocupado ? 'Salvando…' : inicial ? 'Salvar alterações' : 'Salvar'}</button>
        {aoCancelar && <button className="btn btn-secundario" type="button" onClick={aoCancelar}>Cancelar</button>}
      </div>
    </form>
  );
}

// ---------- Formulário de serviços: composições cadastradas na obra ----------
type ComposicaoPlanilha = { id: string; codigo: string; descricao: string; unidade: string; classe?: 'material' | 'mao_obra' | 'equipamento' | null };
type LinhaOrcamento = { id: string; obraItemId: string; eapNoId: string | null; codigo: string; descricao: string; unidade: string; eapCodigo: string | null; eapCaminho: string | null };
type OpcaoServico = { id: string; rotulo: string; busca: string; detalhe?: string; obraItemId: string; eapNoId: string | null };
/** Linha da planilha de custos indiretos da obra (GET /eng/obras/:id/planilha-indireta). */
type LinhaIndireta = { id: string; paiId: string | null; nivel: string; codigo: string; descricao: string; servico: { itemId: string; codigo: string; descricaoServico: string; unidade: string } | null };
/** Uma opção por tarefa de indireto que tem serviço: o serviço e a tarefa vão juntos. */
function opcoesDeIndireto(linhas: LinhaIndireta[]): (OpcaoServico & { indiretoNoId: string })[] {
  return linhas
    .filter((l) => l.servico)
    .map((l) => ({ id: `i:${l.id}`, rotulo: `Ind. ${l.codigo} · ${l.servico!.codigo} · ${l.servico!.descricaoServico}`, busca: `${l.codigo} ${l.descricao} ${l.servico!.codigo} ${l.servico!.descricaoServico}`, detalhe: l.descricao, obraItemId: l.servico!.itemId, eapNoId: null, indiretoNoId: l.id }));
}
/** Uma opção por nó da EAP em que o serviço está no orçamento (com o código do nó); serviço fora do orçamento por nó segue sem nó. */
function opcoesDeServico(composicoes: ComposicaoPlanilha[], linhas: LinhaOrcamento[]): OpcaoServico[] {
  const noOrcamento = new Set(linhas.map((l) => l.obraItemId));
  const doOrcamento = linhas.map((l) => ({
    id: `l:${l.id}`,
    rotulo: `${l.eapCodigo ? `${l.eapCodigo} · ` : ''}${l.codigo} · ${l.descricao}`,
    busca: `${l.eapCodigo ?? ''} ${l.eapCaminho ?? ''} ${l.codigo} ${l.descricao}`,
    detalhe: l.eapCaminho ?? undefined,
    obraItemId: l.obraItemId,
    eapNoId: l.eapNoId,
  }));
  const semNo = composicoes
    .filter((i) => !noOrcamento.has(i.id))
    .map((i) => ({ id: `s:${i.id}`, rotulo: `${i.codigo} · ${i.descricao}`, busca: `${i.codigo} ${i.descricao}`, obraItemId: i.id, eapNoId: null }));
  return [...doOrcamento, ...semNo];
}
type Par = { quantidade: number; valor: number };
type Referencia = {
  natureza: 'servico' | 'insumo';
  unidade: string | null;
  precoUnitario: number | null;
  orcado: Par;
  contratado: Par;
  medido: Par;
  solicitado: Par;
  saldo: Par;
  ultimaCompra: { data: string; precoUnitario: number } | null;
};
type NovoServico = {
  chave: string; natureza: 'servico' | 'insumo'; obraItemId: string; eapNoId: string | null; indiretoNoId: string | null; codigo: string | null; descricao: string; unidade: string; eapCodigo: string | null; quantidade: number;
  /** Quantidade × preço da planilha da obra; vazio quando o item veio de uma solicitação salva. */
  valor: number | null;
  acimaSaldo: boolean;
  justificativa: string;
};

/** Referência orçamentária do item no nó da EAP: o que foi orçado, o que já foi usado e o que sobra, e o efeito desta solicitação. */
function QuadroReferencia({ r, quantidade, jaNoForm, indireto = false }: { r: Referencia; quantidade: number | null; jaNoForm: number; indireto?: boolean }) {
  const un = r.unidade ?? undefined;
  const preco = r.precoUnitario;
  const saldoQ = Math.round((r.saldo.quantidade - jaNoForm) * 1000) / 1000;
  const saldoV = preco === null ? null : Math.round(saldoQ * preco * 100) / 100;
  const pedido = quantidade ?? 0;
  const estimado = preco === null ? null : Math.round(pedido * preco * 100) / 100;
  const semOrcamento = r.orcado.quantidade <= 0;
  const acima = quantidade !== null && pedido > saldoQ + 0.0005;
  const servico = r.natureza === 'servico';
  // Uma coluna por medida e duas linhas (quantidade e valor): rótulo e número ficam alinhados à direita, um sobre o outro.
  const colunas: { rotulo: string; q: number; v: number | null; destaque?: boolean }[] = [
    { rotulo: 'Orçado', q: r.orcado.quantidade, v: r.orcado.valor },
    ...(servico ? [{ rotulo: 'Já contratado', q: r.contratado.quantidade, v: r.contratado.valor }, { rotulo: 'Já medido', q: r.medido.quantidade, v: r.medido.valor }] : []),
    { rotulo: servico ? 'Em outras solicitações' : 'Já solicitado', q: r.solicitado.quantidade, v: r.solicitado.valor },
    { rotulo: servico ? 'Saldo a contratar' : 'Saldo', q: saldoQ, v: saldoV, destaque: true },
    ...(quantidade !== null ? [{ rotulo: 'Esta solicitação', q: pedido, v: estimado }] : []),
  ];
  return (
    <div className={`alerta ${acima ? 'alerta-aviso' : 'alerta-info'}`} role="status" style={{ marginTop: 8 }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>{indireto ? 'Referência orçamentária desta tarefa do custo indireto' : 'Referência orçamentária neste nó da EAP'}</div>
      <div className="tabela-wrap">
        <table className="tabela tabela-compacta" style={{ background: 'transparent' }}>
          <thead>
            <tr>
              <th scope="col" style={{ color: 'inherit' }}>Medida</th>
              {colunas.map((c) => <th key={c.rotulo} scope="col" className="num" style={{ textAlign: 'right', color: 'inherit', whiteSpace: 'normal', padding: '6px 10px', verticalAlign: 'bottom' }}>{c.rotulo}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" style={{ color: 'inherit', fontWeight: 400, padding: '6px 10px' }}>Quantidade</th>
              {colunas.map((c) => <td key={c.rotulo} className="num mono" style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: c.destaque ? 700 : 400, padding: '6px 10px', fontSize: 14 }}>{qtd(c.q, un)}</td>)}
            </tr>
            <tr>
              <th scope="row" style={{ color: 'inherit', fontWeight: 400, padding: '6px 10px' }}>Valor</th>
              {colunas.map((c) => <td key={c.rotulo} className="num mono" style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: c.destaque ? 700 : 400, padding: '6px 10px', fontSize: 14 }}>{c.v === null ? '—' : formatarMoeda(c.v)}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      {preco !== null && <p className="small" style={{ margin: '8px 0 0' }}>{indireto ? 'Preço unitário da planilha de indiretos' : 'Preço da planilha da obra'}:<b>{formatarMoeda(preco)}</b>{un ? ` por ${unidadeTexto(un)}` : ''}{r.ultimaCompra ? ` · última compra em ${formatarData(r.ultimaCompra.data)} a ${formatarMoeda(r.ultimaCompra.precoUnitario)}` : ''}.</p>}
      {semOrcamento && <p className="small" style={{ margin: '6px 0 0' }}>Este item não tem orçamento {indireto ? 'nesta tarefa do custo indireto' : 'neste nó da EAP'}. Para pedir, escreva a justificativa.</p>}
      {!semOrcamento && acima && <p className="small" style={{ margin: '6px 0 0' }}><b>A quantidade passa do saldo orçado{estimado !== null && saldoV !== null ? ` em ${formatarMoeda(Math.round((estimado - Math.max(saldoV, 0)) * 100) / 100)}` : ''}.</b> Escreva a justificativa; o dono e o gestor serão avisados.</p>}
    </div>
  );
}

/** Nome completo da conta com as categorias acima dela, ex.: "3 · Despesas › 3.7 · Serviços Terceirizados". */
function caminhoConta(p: PlanoConta, todas: PlanoConta[]): string {
  const porId = new Map(todas.map((x) => [x.id, x]));
  const partes: string[] = [];
  const vistas = new Set<string>();
  for (let atual: PlanoConta | undefined = p; atual && !vistas.has(atual.id); atual = atual.paiId ? porId.get(atual.paiId) : undefined) {
    vistas.add(atual.id);
    partes.unshift(`${atual.codigo} · ${atual.nome}`);
  }
  return partes.join(' › ');
}

function FormServico({ inicial, aoSalvar, aoCancelar }: { inicial?: Solicitacao; aoSalvar: (s: Solicitacao) => void; aoCancelar?: () => void }) {
  const [obras, setObras] = useState<ObraLista[]>([]);
  const [planos, setPlanos] = useState<PlanoConta[]>([]);
  const [contas, setContas] = useState<PlanoConta[]>([]);
  const [f, setF] = useState({
    obraId: inicial?.obraId ?? '',
    data: inicial?.data ?? hojeLocal(),
    necessidade: inicial?.necessidade ?? '',
    planoContaId: inicial?.planoContaId ?? '',
    escopo: (inicial?.escopo ?? '') as EscopoServico | '',
    modalidade: (inicial?.modalidade ?? '') as ModalidadeEmpreitada | '',
    observacao: inicial?.observacao ?? '',
  });
  const faltaModalidade = f.escopo === 'empreitada' && !f.modalidade;
  const [composicoes, setComposicoes] = useState<ComposicaoPlanilha[] | null>(null);
  // O que se inclui: serviço (composição do orçamento) ou fornecimento de insumo (insumo da planilha, apropriado a um nó da EAP).
  const [tipoEscolhido, setTipoEscolhido] = useState<TipoItemServico | ''>('');
  const [insumosObra, setInsumosObra] = useState<ComposicaoPlanilha[]>([]);
  // O escopo define o que se pode incluir: a empreitada abre os serviços; os demais, os insumos da classe (mão de obra, material, equipamento).
  const tiposPermitidos = tiposDoEscopo(f.escopo);
  const tipoItem: TipoItemServico | '' = tiposPermitidos.includes(tipoEscolhido as TipoItemServico) ? (tipoEscolhido as TipoItemServico) : (tiposPermitidos[0] ?? '');
  // Custo indireto: o item é sempre o serviço da tarefa da planilha de indiretos (com a unidade, o preço e o orçado dela).
  const [origem, setOrigem] = useState<'direto' | 'indireto'>('direto');
  const [indLinhas, setIndLinhas] = useState<LinhaIndireta[]>([]);
  const indireto = origem === 'indireto' && indLinhas.length > 0;
  const natureza: 'servico' | 'insumo' = indireto || tipoItem === 'servico' ? 'servico' : 'insumo';
  const insumosDoTipo = insumosObra.filter((i) => i.classe === tipoItem);
  const [linhas, setLinhas] = useState<LinhaOrcamento[]>([]);
  const [referencia, setReferencia] = useState<Referencia | null>(null);
  const [nos, setNos] = useState<NoEapLista[]>([]);
  const [nivel, setNivel] = useState<string>('');
  // Custo direto (EAP do orçamento) ou indireto (planilha de custos indiretos da obra).
  const [novos, setNovos] = useState<NovoServico[]>(() =>
    (inicial?.itens ?? [])
      .filter((i) => i.obraItemId)
      .map((i) => ({ chave: i.id, natureza: i.natureza ?? 'servico', obraItemId: i.obraItemId as string, eapNoId: i.eapNoId, indiretoNoId: i.indiretoNoId ?? null, codigo: null, descricao: i.descricao, unidade: i.unidade, eapCodigo: i.eapCodigo, quantidade: i.quantidade, valor: null, acimaSaldo: !!i.acimaSaldo, justificativa: i.justificativa ?? '' })),
  );
  const [add, setAdd] = useState({ obraItemId: '', eapNoId: '', indiretoNoId: '', quantidade: '', justificativa: '' });
  // Item da lista que está sendo editado: o formulário de cima carrega os dados dele e o botão grava por cima.
  const [editandoChave, setEditandoChave] = useState<string | null>(null);
  const limparAdd = () => {
    setAdd({ obraItemId: '', eapNoId: '', indiretoNoId: '', quantidade: '', justificativa: '' });
    setEditandoChave(null);
  };
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    api<{ obras: ObraLista[] }>('/eng/obras')
      .then((r) => setObras(r.obras) /* a lista da API já vem só com obras ativas */)
      .catch((e) => setErro((e as Error).message));
    api<{ contas: PlanoConta[] }>('/fin/plano-contas')
      .then((r) => {
        const ativas = r.contas.filter((p) => p.tipo === 'despesa' && p.ativo);
        setContas(ativas);
        setPlanos(ativas.filter((p) => p.aceitaLancamento));
      })
      .catch((e) => setErro((e as Error).message));
  }, []);

  // Referência orçamentária do item escolhido, no nó da EAP: aparece ao escolher o item e se atualiza ao escolher o nó.
  useEffect(() => {
    setReferencia(null);
    if (!f.obraId || !add.obraItemId || (indireto ? !add.indiretoNoId : nivel !== 'obra' && !add.eapNoId)) return;
    let vivo = true;
    const q = new URLSearchParams({ obraId: f.obraId, obraItemId: add.obraItemId });
    if (indireto) q.set('indiretoNoId', add.indiretoNoId);
    else if (nivel !== 'obra') q.set('eapNoId', add.eapNoId);
    if (inicial) q.set('solicitacaoId', inicial.id);
    api<{ referencia: Referencia }>(`/sup/referencia-orcamentaria?${q}`)
      .then((r) => {
        if (vivo) setReferencia(r.referencia);
      })
      .catch(() => {
        if (vivo) setReferencia(null);
      });
    return () => {
      vivo = false;
    };
  }, [f.obraId, add.obraItemId, add.eapNoId, add.indiretoNoId, indireto, nivel, inicial]);

  // Quantidade já incluída nesta solicitação para o mesmo item e nó: entra na conta do saldo.
  const jaNoForm = novos
    .filter((n) => n.chave !== editandoChave && n.obraItemId === add.obraItemId && (indireto ? n.indiretoNoId === add.indiretoNoId : !n.indiretoNoId && (n.eapNoId ?? '') === (nivel === 'obra' ? '' : add.eapNoId)))
    .reduce((a, n) => a + n.quantidade, 0);
  const qtdDigitada = lerNumero(add.quantidade);
  const saldoRestante = referencia ? Math.round((referencia.saldo.quantidade - jaNoForm) * 1000) / 1000 : null;
  const passaDoSaldo = referencia !== null && saldoRestante !== null && qtdDigitada !== null && qtdDigitada > 0 && qtdDigitada > saldoRestante + 0.0005;
  const valorTotal = novos.reduce((a, n) => a + (n.valor ?? 0), 0);
  const algumAcima = novos.some((n) => n.acimaSaldo);

  // Só carrega os dados da obra; a troca de obra (no onChange) é que limpa os serviços já escolhidos.
  useEffect(() => {
    if (!f.obraId) {
      setComposicoes(null);
      setInsumosObra([]);
      setNos([]);
      setNivel('');
      setIndLinhas([]);
      setOrigem('direto');
      return;
    }
    setComposicoes(null);
    Promise.all([
      api<{ obra: { nivelApropriacao: string } }>(`/eng/obras/${f.obraId}`),
      api<{ itens: ComposicaoPlanilha[]; linhas: LinhaOrcamento[] }>(`/eng/obras/${f.obraId}/itens?tipo=composicao`),
      api<{ nos: NoEapLista[] }>(`/eng/obras/${f.obraId}/eap`),
      api<{ itens: ComposicaoPlanilha[] }>(`/eng/obras/${f.obraId}/itens?tipo=insumo`),
      // Sem acesso ou sem planilha de indiretos: o formulário segue só com o custo direto.
      api<{ linhas: LinhaIndireta[] }>(`/eng/obras/${f.obraId}/planilha-indireta`).catch(() => ({ linhas: [] as LinhaIndireta[] })),
    ])
      .then(([o, i, e, ins, ind]) => {
        setIndLinhas(ind.linhas);
        setNivel(o.obra.nivelApropriacao);
        setInsumosObra(ins.itens);
        setComposicoes(i.itens);
        setLinhas(i.linhas ?? []);
        setNos(e.nos);
      })
      .catch((e) => setErro((e as Error).message));
  }, [f.obraId]);

  function trocarObra(obraId: string) {
    setF({ ...f, obraId });
    setNovos([]);
    limparAdd();
    setTipoEscolhido('');
  }

  function incluirNovo() {
    setErro('');
    const ehInsumo = natureza === 'insumo';
    const servico = (ehInsumo ? insumosDoTipo : composicoes)?.find((x) => x.id === add.obraItemId);
    if (!servico) return setErro(ehInsumo ? 'Escolha o insumo cadastrado na obra.' : 'Escolha o serviço cadastrado na obra.');
    if (indireto) {
      if (!add.indiretoNoId) return setErro('Escolha a tarefa do custo indireto.');
    } else if (nivel !== 'obra' && !add.eapNoId) return setErro(`Escolha o nó da EAP (${(ROTULO_NIVEL as Record<string, string>)[nivel] ?? nivel}).`);
    const q = lerNumero(add.quantidade);
    if (q === null || q <= 0) return setErro('Informe uma quantidade maior que zero.');
    if (passaDoSaldo && add.justificativa.trim().length < 10) return setErro('A quantidade passa do saldo orçado neste nó. Escreva a justificativa (pelo menos 10 letras).');
    const no = nos.find((x) => x.id === add.eapNoId);
    const noInd = indLinhas.find((x) => x.id === add.indiretoNoId);
    const item: NovoServico = {
      chave: editandoChave ?? `s${Date.now()}${novos.length}`,
      natureza,
      obraItemId: servico.id,
      eapNoId: indireto || nivel === 'obra' ? null : add.eapNoId,
      indiretoNoId: indireto ? add.indiretoNoId : null,
      codigo: servico.codigo,
      descricao: servico.descricao,
      unidade: servico.unidade,
      eapCodigo: indireto ? (noInd ? `Ind. ${noInd.codigo}` : null) : no?.codigo ?? null,
      quantidade: q,
      valor: referencia?.precoUnitario != null ? Math.round(q * referencia.precoUnitario * 100) / 100 : null,
      acimaSaldo: passaDoSaldo,
      justificativa: passaDoSaldo ? add.justificativa.trim() : '',
    };
    // Em edição, o item troca de lugar na lista (mesma posição); fora dela, vai para o fim.
    setNovos(editandoChave ? novos.map((n) => (n.chave === editandoChave ? item : n)) : [...novos, item]);
    limparAdd();
  }

  /** Carrega o item da lista no formulário de cima para alterar serviço, nó ou quantidade. */
  function editarNovo(n: NovoServico) {
    setErro('');
    if (n.natureza === 'insumo') setTipoEscolhido((insumosObra.find((i) => i.id === n.obraItemId)?.classe ?? '') as TipoItemServico | '');
    else setTipoEscolhido('servico');
    setOrigem(n.indiretoNoId ? 'indireto' : 'direto');
    setAdd({ obraItemId: n.obraItemId, eapNoId: n.eapNoId ?? '', indiretoNoId: n.indiretoNoId ?? '', quantidade: String(n.quantidade).replace('.', ','), justificativa: n.justificativa });
    setEditandoChave(n.chave);
    document.getElementById('serv-qtd')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    if (!f.obraId) return setErro('Escolha a obra.');
    if (!f.planoContaId) return setErro('Escolha a categoria (plano de contas) do serviço.');
    if (!f.escopo) return setErro('Escolha o escopo do serviço (empreitada, mão de obra, equipamento e/ou material).');
    if (faltaModalidade) return setErro('Escolha a modalidade da empreitada: global ou por preços unitários.');
    if (novos.length === 0) return setErro('Inclua pelo menos um serviço ou insumo.');
    setOcupado(true);
    try {
      const corpo = {
        tipo: 'servico' as const,
        obraId: f.obraId,
        data: f.data,
        necessidade: f.necessidade || null,
        observacao: f.observacao || null,
        planoContaId: f.planoContaId,
        escopo: f.escopo,
        modalidade: f.escopo === 'empreitada' ? f.modalidade : null,
        itens: novos.map((n) => ({ natureza: n.natureza, obraItemId: n.obraItemId, eapNoId: n.eapNoId, indiretoNoId: n.indiretoNoId, quantidade: n.quantidade, observacao: null, justificativa: n.acimaSaldo ? n.justificativa : null })),
      };
      const r = inicial
        ? await api<{ solicitacao: Solicitacao }>(`/sup/solicitacoes/${inicial.id}`, { metodo: 'PUT', corpo })
        : await api<{ solicitacao: Solicitacao }>('/sup/solicitacoes', { corpo });
      aoSalvar(r.solicitacao);
    } catch (err) {
      setErro((err as Error).message);
      setOcupado(false);
    }
  }

  return (
    <form className="card form" onSubmit={salvar}>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <div className="campos">
        <div className="campo">
          <label htmlFor="serv-obra">Obra</label>
          <select id="serv-obra" value={f.obraId} onChange={(e) => trocarObra(e.target.value)}>
            <option value="">Escolha a obra</option>
            {obras.map((o) => <option key={o.id} value={o.id}>{o.codigo} · {o.nome}</option>)}
          </select>
        </div>
        <div className="campo">
          <label htmlFor="serv-data">Data</label>
          <input id="serv-data" type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} />
        </div>
        <div className="campo">
          <label htmlFor="serv-nec">Precisa até</label>
          <input id="serv-nec" type="date" value={f.necessidade ?? ''} onChange={(e) => setF({ ...f, necessidade: e.target.value })} />
        </div>
        <div className="campo">
          <label htmlFor="serv-cat">Categoria (plano de contas)</label>
          <select id="serv-cat" value={f.planoContaId} onChange={(e) => setF({ ...f, planoContaId: e.target.value })}>
            <option value="">Escolha…</option>
            {planos.map((p) => <option key={p.id} value={p.id}>{caminhoConta(p, contas)}</option>)}
          </select>
        </div>
        <div className="campo">
          <label htmlFor="serv-escopo">Escopo do serviço</label>
          <select id="serv-escopo" value={f.escopo} onChange={(e) => { setF({ ...f, escopo: e.target.value as EscopoServico | '' }); limparAdd(); setReferencia(null); }}>
            <option value="">Escolha…</option>
            {ESCOPOS_SERVICO.map((e) => <option key={e.valor} value={e.valor}>{e.rotulo}</option>)}
          </select>
        </div>
        {f.escopo === 'empreitada' && (
          <div className="campo">
            <label htmlFor="serv-modalidade">Modalidade da empreitada</label>
            <select id="serv-modalidade" value={f.modalidade} onChange={(e) => setF({ ...f, modalidade: e.target.value as ModalidadeEmpreitada | '' })}>
              <option value="">Escolha…</option>
              <option value="global">{ROTULO_MODALIDADE.global}</option>
              <option value="unitarios">{ROTULO_MODALIDADE.unitarios}</option>
            </select>
            <span className="ajuda">{f.modalidade === 'global' ? 'Gera contrato de preço global; a planilha cotada vai como Anexo I.' : f.modalidade === 'unitarios' ? 'Gera contrato por preços unitários: paga-se a quantidade medida.' : 'Define o tipo de contrato que a cotação vai gerar.'}</span>
          </div>
        )}
      </div>

      <h2 style={{ borderTop: '1px solid var(--border)', paddingTop: 16, marginBottom: 0 }}>Itens da solicitação</h2>
      {(!f.obraId || !f.escopo) && <p className="muted small" style={{ margin: '0 0 8px' }}>Escolha a obra e o escopo, no alto do formulário: a empreitada e os serviços técnicos abrem os serviços da obra; os demais escopos abrem os insumos de mão de obra, material ou locação de equipamento.</p>}
      {f.obraId && composicoes === null && <p className="muted small">Carregando serviços…</p>}
      {f.obraId && f.escopo && composicoes !== null && (
        <>
          {tiposPermitidos.length > 1 && !indireto && (
            <div className="campo">
              <label htmlFor="serv-tipo">O que incluir agora</label>
              <select
                id="serv-tipo"
                value={tipoItem}
                onChange={(e) => {
                  setTipoEscolhido(e.target.value as TipoItemServico);
                  limparAdd();
                  setReferencia(null);
                }}
              >
                {tiposPermitidos.map((t) => <option key={t} value={t}>{ROTULO_TIPO_ITEM[t]}</option>)}
              </select>
              <span className="ajuda">O escopo escolhido permite mais de um tipo de item.</span>
            </div>
          )}
          {indLinhas.length > 0 && (
            <div className="campo">
              <label htmlFor="serv-origem">Custo</label>
              <select
                id="serv-origem"
                value={origem}
                onChange={(e) => {
                  setOrigem(e.target.value as 'direto' | 'indireto');
                  limparAdd();
                  setReferencia(null);
                }}
              >
                <option value="direto">Direto (EAP do orçamento)</option>
                <option value="indireto">Indireto (planilha de custos indiretos)</option>
              </select>
              <span className="ajuda">{indireto ? 'A tarefa vem da planilha de custos indiretos da obra (administração local, canteiro, consultorias…), com saldo próprio.' : 'A tarefa vem da EAP do orçamento da obra.'}</span>
            </div>
          )}
          {natureza === 'servico' && composicoes.length === 0 && <p className="small muted">Esta obra ainda não tem serviços cadastrados no orçamento.</p>}
          {natureza === 'insumo' && insumosDoTipo.length === 0 && <p className="small muted">Esta obra ainda não tem insumos de {tipoItem === 'equipamento' ? 'equipamento (grupo "Equipamentos e locação")' : tipoItem === 'mao_obra' ? 'mão de obra' : 'material'} cadastrados na planilha.</p>}
          <div className="campos editor-linha">
            {natureza === 'insumo' ? (
              <SeletorBusca
                id="serv-insumo"
                label={tipoItem === 'equipamento' ? 'Equipamento (locação)' : tipoItem === 'mao_obra' ? 'Mão de obra' : 'Material'}
                opcoes={insumosDoTipo.map((i) => ({ id: i.id, rotulo: `${i.codigo} · ${i.descricao}` }))}
                valor={add.obraItemId}
                onChange={(v) => setAdd({ ...add, obraItemId: v })}
                vazio="Escolha o insumo"
                resultadosVisiveis
              />
            ) : (
            <SeletorBusca
              id="serv-item"
              label="Serviço"
              opcoes={(indireto ? opcoesDeIndireto(indLinhas) : opcoesDeServico(composicoes, linhas)).map((o) => ({ id: o.id, rotulo: o.rotulo, busca: o.busca, detalhe: o.detalhe }))}
              valor={indireto ? opcoesDeIndireto(indLinhas).find((o) => o.obraItemId === add.obraItemId && o.indiretoNoId === add.indiretoNoId)?.id ?? '' : opcoesDeServico(composicoes, linhas).find((o) => o.obraItemId === add.obraItemId && (o.eapNoId ?? '') === add.eapNoId)?.id ?? ''}
              onChange={(v) => {
                if (indireto) {
                  const o = opcoesDeIndireto(indLinhas).find((x) => x.id === v);
                  setAdd({ ...add, obraItemId: o?.obraItemId ?? '', eapNoId: '', indiretoNoId: o?.indiretoNoId ?? '' });
                  return;
                }
                const o = opcoesDeServico(composicoes, linhas).find((x) => x.id === v);
                setAdd({ ...add, obraItemId: o?.obraItemId ?? '', eapNoId: o?.eapNoId ?? '', indiretoNoId: '' });
              }}
              vazio="Escolha o serviço"
              listaCompleta
            />
            )}
            {indireto && natureza === 'insumo' && add.obraItemId && (
              <div className="campo">
                <label htmlFor="serv-no-ind">Tarefa do custo indireto</label>
                <select id="serv-no-ind" value={add.indiretoNoId} onChange={(e) => setAdd({ ...add, indiretoNoId: e.target.value })}>
                  <option value="">Escolha…</option>
                  {indLinhas.filter((l) => l.nivel === 'tarefa').map((l) => <option key={l.id} value={l.id}>{l.codigo} {l.descricao}</option>)}
                </select>
              </div>
            )}
            {!indireto && nivel !== 'obra' && add.obraItemId && (natureza === 'insumo' || !add.eapNoId) && (
              <div className="campo">
                <label htmlFor="serv-no">Nó da EAP ({(ROTULO_NIVEL as Record<string, string>)[nivel] ?? nivel})</label>
                <select id="serv-no" value={add.eapNoId} onChange={(e) => setAdd({ ...add, eapNoId: e.target.value })}>
                  <option value="">Escolha…</option>
                  {opcoesEap(nos, nivel).map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
                </select>
              </div>
            )}
            <div className="campo">
              <label htmlFor="serv-qtd">Quantidade</label>
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <input id="serv-qtd" className="mono" inputMode="decimal" value={add.quantidade} onChange={(e) => setAdd({ ...add, quantidade: e.target.value })} />
                {(() => {
                  const unidade = (natureza === 'insumo' ? insumosDoTipo : composicoes)?.find((i) => i.id === add.obraItemId)?.unidade;
                  return unidade ? <span className="small muted">({unidadeTexto(unidade)})</span> : null;
                })()}
              </span>
            </div>
          </div>
          {referencia && <QuadroReferencia r={referencia} quantidade={qtdDigitada !== null && qtdDigitada > 0 ? qtdDigitada : null} jaNoForm={jaNoForm} indireto={indireto} />}
          {passaDoSaldo && (
            <div className="campo" style={{ marginTop: 8 }}>
              <label htmlFor="serv-just">Justificativa para passar do saldo orçado</label>
              <textarea id="serv-just" rows={2} maxLength={500} value={add.justificativa} onChange={(e) => setAdd({ ...add, justificativa: e.target.value })} placeholder="Ex.: área ampliada pelo projeto revisado; serviço não previsto no orçamento…" />
              <span className="ajuda">Obrigatória. Fica registrada na solicitação para o dono e o gestor.</span>
            </div>
          )}
          <div className="acoes">
            <button className="btn btn-secundario" type="button" onClick={incluirNovo}>{editandoChave ? 'Salvar alteração do item' : natureza === 'insumo' ? 'Incluir insumo' : 'Incluir serviço'}</button>
            {editandoChave && <button className="btn btn-link" type="button" onClick={limparAdd}>Cancelar edição do item</button>}
          </div>
        </>
      )}

      {novos.length > 0 && (
        <table className="tabela">
          <thead>
            <tr><th>EAP</th><th>Item</th><th>Tipo</th><th>Un.</th><th className="num">Quantidade</th><th className="num">Valor orçado</th><th style={{ width: 130 }} /></tr>
          </thead>
          <tbody>
            {novos.map((n) => (
              <tr key={n.chave} style={n.chave === editandoChave ? { background: 'var(--surface-sunken)' } : undefined}>
                <td className="mono small">{n.eapCodigo ?? '—'}</td>
                <td>{n.descricao}{n.codigo && <div className="small muted mono">{n.codigo}</div>}{n.acimaSaldo && <div className="small"><span className="selo selo-aviso">Acima do orçado</span> {n.justificativa}</div>}</td>
                <td>{n.natureza === 'insumo' ? 'Insumo' : 'Serviço'}</td>
                <td>{unidadeTexto(n.unidade)}</td>
                <td className="num">{qtd(n.quantidade, n.unidade)}</td>
                <td className="num mono">{n.valor === null ? '—' : formatarMoeda(n.valor)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn btn-link" type="button" onClick={() => editarNovo(n)}>Editar</button>{' '}
                  <button className="btn btn-link" type="button" onClick={() => { if (n.chave === editandoChave) limparAdd(); setNovos(novos.filter((x) => x.chave !== n.chave)); }}>Remover</button>
                </td>
              </tr>
            ))}
          </tbody>
          {valorTotal > 0 && (
            <tfoot>
              <tr><td colSpan={5} style={{ textAlign: 'right' }}><b>Valor estimado (preço da planilha da obra)</b></td><td className="num mono"><b>{formatarMoeda(valorTotal)}</b></td><td /></tr>
            </tfoot>
          )}
        </table>
      )}
      {algumAcima && <div className="alerta alerta-aviso" role="status">Há item acima do saldo orçado. A solicitação será registrada com a justificativa e o dono e o gestor serão avisados.</div>}

      <div className="campo">
        <label htmlFor="serv-obs">Observação</label>
        <textarea id="serv-obs" rows={2} maxLength={500} value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} placeholder="Local, condições, prazo de execução…" />
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>{novos.length} {novos.length === 1 ? 'item na solicitação' : 'itens na solicitação'}.{(!f.obraId || !f.planoContaId || !f.escopo || faltaModalidade || novos.length === 0) && ` Para registrar, falta: ${[!f.obraId && 'a obra', !f.planoContaId && 'a categoria', !f.escopo && 'o escopo', faltaModalidade && 'a modalidade da empreitada', novos.length === 0 && 'pelo menos um item'].filter(Boolean).join(', ')}.`}</p>
      <div className="acoes">
        <button className="btn btn-primario" type="submit" disabled={ocupado || !f.obraId || !f.planoContaId || !f.escopo || faltaModalidade || novos.length === 0}>{ocupado ? 'Salvando…' : inicial ? 'Salvar alterações' : 'Registrar solicitação'}</button>
        {aoCancelar && <button className="btn btn-secundario" type="button" onClick={aoCancelar}>Cancelar</button>}
      </div>
    </form>
  );
}

export function NovaSolicitacao({ tipo = 'insumo' }: { tipo?: TipoSolicitacao }) {
  const navegar = useNavigate();
  const servico = tipo === 'servico';
  const [sujo, setSujo] = useState(false);
  const aoSalvar = (s: Solicitacao) => { setSujo(false); navegar(`/sup/${servico ? 'solicitacoes-servico' : 'solicitacoes'}/${s.id}`, { replace: true }); };
  // Sair com insumos não salvos perde a lista: pede confirmação ao fechar a aba ou recarregar.
  useEffect(() => {
    if (!sujo) return;
    const aviso = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', aviso);
    return () => window.removeEventListener('beforeunload', aviso);
  }, [sujo]);
  const confirmaSaida = (e: MouseEvent<HTMLAnchorElement>) => {
    if (sujo && !window.confirm('Há insumos não salvos nesta solicitação. Sair agora perde a lista. Continuar?')) e.preventDefault();
  };
  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <Link to={CAMINHO_LISTA[tipo]} className="small" onClick={confirmaSaida}>← {servico ? 'Solicitação de serviços' : 'Solicitações'}</Link>
          <h1>{servico ? 'Nova solicitação de serviços' : 'Nova solicitação de compra'}</h1>
        </div>
      </div>
      {servico ? <FormServico aoSalvar={aoSalvar} /> : <FormSolicitacao aoSalvar={aoSalvar} aoSujar={setSujo} />}
    </>
  );
}

// ---------- Detalhe ----------
export function SolicitacaoDetalhe() {
  const { id } = useParams();
  const navegar = useNavigate();
  const { fornecedores } = useCadastrosCompra();
  const [s, setS] = useState<Solicitacao | null>(null);
  const [erro, setErro] = useState('');
  const [editar, setEditar] = useState(false);
  const [cotar, setCotar] = useState<{ fornecedorIds: string[]; prazoResposta: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [busca] = useSearchParams();
  const pedirCotacao = busca.get('cotar') === '1';

  // Vindo do aviso do comprador (?cotar=1): já abre a escolha de fornecedores.
  useEffect(() => {
    if (pedirCotacao && s?.status === 'finalizada') setCotar((atual) => atual ?? { fornecedorIds: [], prazoResposta: somarDias(hojeLocal(), 3) });
  }, [pedirCotacao, s?.id, s?.status]);

  const carregar = useCallback(() => {
    api<{ solicitacao: Solicitacao }>(`/sup/solicitacoes/${id}`).then((r) => setS(r.solicitacao)).catch((e) => setErro((e as Error).message));
  }, [id]);
  useEffect(carregar, [carregar]);
  // Solicitação de serviço aberta pelo endereço das de compra: troca para o endereço dela, para o menu destacar o item certo.
  const local = useLocation();
  const navegarDetalhe = useNavigate();
  useEffect(() => {
    if (s?.tipo === 'servico' && local.pathname.startsWith('/sup/solicitacoes/')) navegarDetalhe(`/sup/solicitacoes-servico/${s.id}${local.search}`, { replace: true });
  }, [s?.tipo, s?.id, local.pathname, local.search, navegarDetalhe]);

  async function acao(caminho: 'finalizar' | 'reabrir' | 'reabrir-atendida' | 'cancelar', pergunta?: string) {
    if (!s) return;
    if (pergunta && !window.confirm(pergunta)) return;
    setErro('');
    setOcupado(true);
    try {
      setS((await api<{ solicitacao: Solicitacao }>(`/sup/solicitacoes/${s.id}/${caminho}`, { metodo: 'POST' })).solicitacao);
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }

  const [linhaEdit, setLinhaEdit] = useState<{ id: string; quantidade: string; observacao: string } | null>(null);

  /** Regrava a solicitação aberta alterando ou tirando um insumo (os demais ficam como estão). */
  async function gravarItem(itemId: string, mudanca: { quantidade: number; observacao: string | null } | null) {
    if (!s?.obra) return;
    setErro('');
    setOcupado(true);
    try {
      const itens = s.itens
        .filter((i) => mudanca || i.id !== itemId)
        .map((i) => ({
          necessidadeId: i.necessidadeId,
          observacao: i.id === itemId && mudanca ? mudanca.observacao : i.observacao,
          ...(i.id === itemId && mudanca && mudanca.quantidade !== i.quantidade ? { quantidade: mudanca.quantidade } : {}),
        }));
      const r = await api<{ solicitacao: Solicitacao }>(`/sup/solicitacoes/${s.id}`, { metodo: 'PUT', corpo: { obraId: s.obra.id, data: s.data, necessidade: s.necessidade, observacao: s.observacao, itens } });
      setS(r.solicitacao);
      setLinhaEdit(null);
    } catch (err) {
      setErro((err as Error).message);
    }
    setOcupado(false);
  }

  function salvarLinha() {
    if (!linhaEdit) return;
    const q = lerNumero(linhaEdit.quantidade);
    if (q === null || q <= 0) return setErro('Informe uma quantidade maior que zero.');
    gravarItem(linhaEdit.id, { quantidade: q, observacao: linhaEdit.observacao.trim() || null });
  }

  function excluirLinha(itemId: string, descricao: string) {
    if (!s) return;
    if (s.itens.length === 1) return setErro('Este é o único insumo. Para desistir dele, use "Cancelar solicitação".');
    if (window.confirm(`Excluir ${descricao} desta solicitação?`)) gravarItem(itemId, null);
  }

  async function criarCotacao(e: FormEvent) {
    e.preventDefault();
    if (!s || !cotar) return;
    setErro('');
    if (cotar.fornecedorIds.length === 0) return setErro('Escolha pelo menos um fornecedor.');
    setOcupado(true);
    try {
      const r = await api<{ cotacao: { id: string } }>('/sup/cotacoes', { corpo: { solicitacaoId: s.id, prazoResposta: cotar.prazoResposta || null, fornecedorIds: cotar.fornecedorIds } });
      navegar(`/sup/cotacoes/${r.cotacao.id}`);
    } catch (err) {
      setErro((err as Error).message);
      setOcupado(false);
    }
  }

  if (!s) return erro ? <div className="alerta alerta-erro">{erro}</div> : <p className="muted">Carregando…</p>;
  const emAberto = s.status === 'aberta' || s.status === 'finalizada' || s.status === 'em_cotacao';
  const servico = s.tipo === 'servico';
  const { usuario } = useSessao();
  const dono = usuario?.perfil === 'dono';
  const gestor = usuario?.perfil === 'gestor';
  const mexeNosItens = !servico && s.status === 'aberta' && !!s.obra;

  return (
    <>
      <div className="nao-imprimir">
        <Link to={CAMINHO_LISTA[s.tipo]} className="small">← {servico ? 'Solicitação de serviços' : 'Solicitações'}</Link>
      </div>
      <CabecalhoDocumento
        modulo="Suprimentos"
        titulo={`${servico ? 'Solicitação de serviços' : 'Solicitação de compra'} nº ${numeroDoc(s.numero)}`}
        descricao={s.obra ? `Obra ${s.obra.codigo} · ${s.obra.nome}` : undefined}
        filtros={[`Data: ${formatarData(s.data)}`, s.necessidade ? `Precisa até: ${formatarData(s.necessidade)}` : '', `Situação: ${SELO_SOLICITACAO[s.status].texto}`]}
        logoDireita
      />
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}

      {editar ? (
        servico ? (
          <FormServico inicial={s} aoSalvar={(n) => { setS(n); setEditar(false); }} aoCancelar={() => setEditar(false)} />
        ) : (
          <FormSolicitacao inicial={s} aoSalvar={(n) => { setS(n); setEditar(false); }} aoCancelar={() => setEditar(false)} />
        )
      ) : (
        <>
          {servico && s.temExcesso && (
            <div className="alerta alerta-aviso" role="status" style={{ marginBottom: 12 }}>
              <b>Itens acima do saldo orçado.</b> {dono || gestor ? 'Confira as justificativas abaixo antes de aprovar o contrato.' : 'O dono e o gestor foram avisados e verão as justificativas.'}
            </div>
          )}
          <div className="card tabela-caixa solicitacao-itens">
            <h2>{servico ? 'Serviços e insumos' : 'Insumos'} <span className="small muted" style={{ fontWeight: 400 }}>· {s.itens.length} {s.itens.length === 1 ? 'item' : 'itens'}</span></h2>
            <table className="tabela">
              <thead>
                <tr><th style={{ width: '18%' }}>Código</th><th>{servico ? 'Item' : 'Insumo'}</th>{servico && <th style={{ width: 90 }}>Tipo</th>}<th className="num" style={{ width: '16%' }}>Quantidade</th>{mexeNosItens && <th className="nao-imprimir" style={{ width: 170 }} />}</tr>
              </thead>
              <tbody>
                {s.itens.map((i) => (
                  <tr key={i.id}>
                    <td className="mono small">{i.codigo ?? '—'}</td>
                    <td>{i.descricao}{i.acimaSaldo && <div className="small"><span className="selo selo-aviso">Acima do orçado</span> {i.justificativa}</div>}</td>
                    {servico && <td>{i.natureza === 'insumo' ? 'Insumo' : 'Serviço'}</td>}
                    <td className="mono" style={{ textAlign: 'right' }}>
                      {linhaEdit?.id === i.id ? (
                        <input aria-label="Quantidade" className="mono" style={{ width: 90 }} inputMode="decimal" value={linhaEdit.quantidade} onChange={(e) => setLinhaEdit({ ...linhaEdit, quantidade: e.target.value })} />
                      ) : (
                        qtd(i.quantidade, i.unidade)
                      )}
                    </td>
                    {mexeNosItens && (
                      <td className="nao-imprimir" style={{ whiteSpace: 'nowrap' }}>
                        {linhaEdit?.id === i.id ? (
                          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                            <input aria-label="Observação" placeholder="Observação" maxLength={200} value={linhaEdit.observacao} onChange={(e) => setLinhaEdit({ ...linhaEdit, observacao: e.target.value })} />
                            <button className="btn btn-link" type="button" disabled={ocupado} onClick={salvarLinha}>Salvar</button>
                            <button className="btn btn-link" type="button" onClick={() => setLinhaEdit(null)}>Cancelar</button>
                          </span>
                        ) : (
                          <span style={{ display: 'inline-flex', gap: 12 }}>
                            <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => setLinhaEdit({ id: i.id, quantidade: String(i.quantidade).replace('.', ','), observacao: i.observacao ?? '' })}>Editar</button>
                            <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => excluirLinha(i.id, i.descricao)}>Excluir</button>
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {s.escopo && <p className="small" style={{ marginBottom: 0 }}><b>Escopo:</b> {ESCOPOS_SERVICO.find((e) => e.valor === s.escopo)?.rotulo ?? s.escopo}{s.modalidade ? ` · ${ROTULO_MODALIDADE[s.modalidade]}` : ''}</p>}
            {s.observacao && <p className="small" style={{ marginBottom: 0 }}><b>Observação:</b> {s.observacao}</p>}
            <p className="small muted" style={{ marginBottom: 0 }}>Solicitado por {s.solicitante ?? '—'}{s.finalizadaEm ? ` · finalizada em ${formatarData(s.finalizadaEm.slice(0, 10))}` : ''}.</p>
          </div>

          {(s.cotacoes.length > 0 || s.pedidos.length > 0) && (
            <div className="card">
              <h2>Andamento</h2>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {s.cotacoes.map((c) => (
                  <li key={c.id}>
                    <Link to={`/sup/cotacoes/${c.id}`}>Cotação nº {numeroDoc(c.numero)}</Link> <Selo s={SELO_COTACAO[c.status]} />
                  </li>
                ))}
                {s.pedidos.map((p) => (
                  <li key={p.id}>
                    <Link to={`/sup/pedidos/${p.id}`}>Pedido de compra nº {numeroDoc(p.numero)}</Link> <Selo s={SELO_PEDIDO[p.status]} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {emAberto && !cotar && (
            <div className="acoes nao-imprimir">
              {s.status === 'aberta' && (
                <>
                  <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => acao('finalizar')}>Registrar solicitação</button>
                  <button className="btn btn-link" type="button" onClick={() => setEditar(true)}>Editar</button>
                </>
              )}
              {s.status === 'finalizada' && (
                <>
                  <button className="btn btn-primario" type="button" onClick={() => setCotar({ fornecedorIds: [], prazoResposta: somarDias(hojeLocal(), 3) })}>Cotar com fornecedores</button>
                  <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => acao('reabrir')}>Reabrir para editar</button>
                </>
              )}
              {servico && s.status === 'atendida' && (dono || gestor) && (
                <button
                  className="btn btn-link"
                  type="button"
                  disabled={ocupado}
                  onClick={() => acao('reabrir-atendida', 'Reabrir esta solicitação? A cotação e os contratos gerados por ela serão cancelados (se nenhum estiver em uso). Depois você corrige e cota de novo.')}
                >
                  Reabrir para corrigir
                </button>
              )}
              <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => acao('cancelar', 'Cancelar esta solicitação? Os insumos voltam a ficar pendentes na obra.')}>
                Cancelar solicitação
              </button>
            </div>
          )}

          {cotar && (
            <form className="card form nao-imprimir" onSubmit={criarCotacao}>
              <h2>Cotar com fornecedores</h2>
              <span className="small muted">Escolha até 10 fornecedores. Depois você lança o preço de cada um e o sistema monta o mapa.</span>
              {s.escopo && (
                <span className="small muted">
                  Escopo: {ESCOPOS_SERVICO.find((e) => e.valor === s.escopo)?.rotulo}. Mostrando só os fornecedores que atuam nele.
                  {fornecedores.some((f) => !fornecedorAtendeEscopo(f.atuacao, s.escopo)) ? ' Os demais estão ocultos; a atuação de cada um fica no cadastro de fornecedores.' : ''}
                </span>
              )}
              <SeletorMultiplo
                id="cot-fornecedores"
                label="Fornecedores"
                opcoes={fornecedores.filter((f) => fornecedorAtendeEscopo(f.atuacao, s.escopo)).map((f) => ({ id: f.id, rotulo: nomeFornecedor(f), detalhe: f.ramo ?? undefined, busca: `${nomeFornecedor(f)} ${f.razaoSocial ?? ''} ${f.ramo ?? ''} ${f.cnpjCpf ?? ''}` }))}
                selecionados={cotar.fornecedorIds}
                onChange={(ids) => setCotar({ ...cotar, fornecedorIds: ids })}
                max={10}
                placeholder="Digite o nome, o ramo ou o CNPJ do fornecedor"
                vazio="Digite acima para buscar e clique para incluir."
              />
              <div className="campos">
                <div className="campo">
                  <label htmlFor="cot-prazo">Prazo para resposta</label>
                  <input id="cot-prazo" type="date" value={cotar.prazoResposta} onChange={(e) => setCotar({ ...cotar, prazoResposta: e.target.value })} />
                </div>
              </div>
              <div className="acoes">
                <button className="btn btn-primario" type="submit" disabled={ocupado}>Criar cotação</button>
                <button className="btn btn-secundario" type="button" onClick={() => setCotar(null)}>Voltar</button>
              </div>
            </form>
          )}

          <div className="so-imprimir assinaturas assinaturas-compactas">
            <Assinatura nome={s.solicitante ?? ''} papel="Solicitante" />
            <Assinatura nome="" papel="Aprovação / Compras" />
          </div>
        </>
      )}
    </>
  );
}
