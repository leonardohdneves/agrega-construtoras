// Comercial · Propostas de execução de obras: cinco tipos, preço do orçamento ou informado.
// Aceita pelo cliente, gera o contrato e os lançamentos em contas a receber.
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, formatarData, formatarMoeda, lerNumero } from '../api';
import { SelectUnidade } from '../componentes/SelectUnidade';
import { useSessao } from '../sessao';
import { CabecalhoDocumento } from '../componentes/Documento';
import { CabecalhoImpresso } from '../componentes/FolhaImpressa';
import { valorExtenso } from '../componentes/extenso';
import { Assinatura } from '../componentes/Suprimentos';
import { dinheiro, ParcelasProposta, type ParcelaForm } from '../componentes/ParcelasProposta';

type Tipo = 'acompanhamento' | 'administracao' | 'preco_global' | 'preco_unitario' | 'laudo' | 'servicos_tecnicos';
type Origem = 'orcamento' | 'informado';
type Status = 'rascunho' | 'enviada' | 'aceita' | 'recusada' | 'cancelada';

const TIPOS: { id: Tipo; nome: string; ajuda: string; origens: Origem[]; dataLabel: string }[] = [
  {
    id: 'acompanhamento',
    nome: 'Acompanhamento de obra',
    ajuda: 'Honorário mensal fixo, ou um percentual do valor da obra dividido pelos meses. Cobre o período de acompanhamento da obra.',
    origens: ['orcamento', 'informado'],
    dataLabel: 'Início do acompanhamento',
  },
  {
    id: 'administracao',
    nome: 'Administração de obra',
    ajuda: 'Taxa de administração sobre o custo direto ou sobre o valor da obra, paga em parcelas mensais.',
    origens: ['orcamento', 'informado'],
    dataLabel: 'Início da administração',
  },
  {
    id: 'preco_global',
    nome: 'Contrato de preço global',
    ajuda: 'Valor fechado para a obra inteira, recebido em parcelas com data ou por medições mensais.',
    origens: ['orcamento', 'informado'],
    dataLabel: 'Data de assinatura',
  },
  {
    id: 'preco_unitario',
    nome: 'Contrato de preços unitários',
    ajuda: 'Serviços com quantidade estimada e preço unitário. O total é a soma; o recebimento segue um número de parcelas mensais.',
    origens: ['orcamento', 'informado'],
    dataLabel: 'Início dos pagamentos',
  },
  {
    id: 'laudo',
    nome: 'Laudos técnicos',
    ajuda: 'Laudos avulsos com preço informado: uma entrada na aceitação e o saldo na entrega dos laudos.',
    origens: ['informado'],
    dataLabel: 'Data da aceitação (entrada)',
  },
  {
    id: 'servicos_tecnicos',
    nome: 'Serviços técnicos',
    ajuda: 'Serviços técnicos com preço informado: entrada na aceitação e saldo na entrega dos trabalhos, com pagamentos intermediários ou cronograma próprio.',
    origens: ['informado'],
    dataLabel: 'Data da aceitação (entrada)',
  },
];
// Campos do modelo de proposta de laudo que o usuário preenche no formulário.
const CAMPOS_LAUDO: { id: string; rotulo: string; exemplo: string; largo?: boolean }[] = [
  { id: 'naoIncluidos', rotulo: 'Não incluído nesta proposta (exclusões)', exemplo: 'Ex.: taxas, projetos complementares', largo: true },
  { id: 'meioPagamento', rotulo: 'Meio de pagamento', exemplo: 'Ex.: PIX ou boleto' },
  { id: 'indiceCorrecao', rotulo: 'Índice de correção monetária (atraso)', exemplo: 'Ex.: IPCA' },
  { id: 'reajuste', rotulo: 'Reajuste', exemplo: 'Ex.: sem reajuste durante a validade da proposta', largo: true },
  { id: 'cidadeForo', rotulo: 'Cidade do foro e da assinatura', exemplo: 'Ex.: Palmas/TO' },
  { id: 'responsavelTecnico', rotulo: 'Responsável técnico', exemplo: 'Nome do engenheiro' },
  { id: 'crea', rotulo: 'CREA', exemplo: 'Número do CREA' },
  { id: 'documentoCliente', rotulo: 'CPF/CNPJ do cliente', exemplo: '000.000.000-00' },
];
const infoTipo = (t: Tipo) => TIPOS.find((x) => x.id === t) ?? TIPOS[0];
const ROTULO: Record<Status, string> = { rascunho: 'Rascunho', enviada: 'Enviada', aceita: 'Aceita', recusada: 'Recusada', cancelada: 'Cancelada' };
const SELO: Record<Status, string> = { rascunho: 'selo-neutro', enviada: 'selo-aviso', aceita: 'selo-ok', recusada: 'selo-perigo', cancelada: 'selo-neutro' };
const numeroFmt = (n: number) => String(n).padStart(4, '0');
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const campo = (n: unknown) => (n === null || n === undefined || n === '' ? '' : String(n).replace('.', ','));
/** Percentual de desconto que leva o preço cheio ao valor desejado, com as casas necessárias para fechar no centavo. */
function descontoPara(brutoC: number, desejadoC: number): string {
  if (desejadoC === brutoC) return '';
  const exato = (1 - desejadoC / brutoC) * 100;
  for (let casas = 2; casas <= 12; casas++) {
    const pct = Number(exato.toFixed(casas));
    if (Math.round(brutoC * (1 - pct / 100)) === desejadoC) return campo(pct);
  }
  return campo(exato);
}
const gestao = (perfil?: string) => perfil === 'dono' || perfil === 'gestor';

type Opcoes = {
  clientes: { id: string; nome: string }[];
  obras: { id: string; codigo: string; nome: string; bdi: number; custoDireto: number; valorObra: number }[];
};
type Servico = { id: string; codigo: string; descricao: string; unidade: string; preco: number };
type Parcela = { descricao: string; vencimento: string; valor: number };
type Previa = { valorTotal: number; parcelas: Parcela[]; valorSemDesconto?: number };
type Linha = { obraItemId: string | null; descricao: string; unidade: string; quantidade: string; precoUnitario: string };
type Form = {
  tipo: Tipo; clienteId: string; obraId: string; titulo: string; objeto: string; endereco: string; prazoDias: string; validadeDias: string;
  origemPreco: Origem; dataInicio: string; meses: string; modo: 'valor_mensal' | 'percentual_obra'; honorarioMensal: string; percentualObra: string;
  taxaPct: string; baseAdm: 'custo_direto' | 'valor_obra'; valorBaseInformado: string; valorInformado: string; marcos: ParcelaForm[];
  formaPagamento: 'marcos' | 'medicao'; numeroMedicoes: string;
  modoPagamento: 'entrada_saldo' | 'intermediarios' | 'cronograma'; numeroIntermediarios: string;
  numeroParcelas: string; entradaPct: string; prazoEntregaDias: string; itens: Linha[]; condicoes: string;
  campos: Record<string, string>; descontoPct: string; observacoes: string;
};
type Detalhe = {
  id: string; numero: number; tipo: Tipo; tipoNome: string; titulo: string; status: Status; valorTotal: number; origemPreco: Origem;
  clienteId: string; clienteNome: string | null; obraId: string | null; obraCodigo: string | null; objeto: string | null; endereco: string | null;
  prazoDias: number | null; validadeDias: number; parametros: Record<string, any>; condicoes: string | null; enviadaEm: string | null;
  decididaEm: string | null; contratoNumero: number | null; criadoEm: string;
  itens: { obraItemId: string | null; descricao: string; unidade: string; quantidade: number; precoUnitario: number }[];
  parcelas: Parcela[];
};

const FORM_VAZIO: Form = {
  tipo: 'acompanhamento', clienteId: '', obraId: '', titulo: '', objeto: '', endereco: '', prazoDias: '', validadeDias: '30',
  origemPreco: 'informado', dataInicio: '', meses: '', modo: 'valor_mensal', honorarioMensal: '', percentualObra: '', taxaPct: '',
  baseAdm: 'custo_direto', valorBaseInformado: '', valorInformado: '', marcos: [],
  formaPagamento: 'marcos', numeroMedicoes: '',
  modoPagamento: 'entrada_saldo', numeroIntermediarios: '',
  numeroParcelas: '', entradaPct: '50', prazoEntregaDias: '', itens: [], condicoes: '', campos: {}, descontoPct: '', observacoes: '',
};

function deProposta(p: Detalhe): Form {
  const q = p.parametros ?? {};
  return {
    ...FORM_VAZIO,
    tipo: p.tipo,
    clienteId: p.clienteId,
    obraId: p.obraId ?? '',
    titulo: p.titulo,
    objeto: p.objeto ?? '',
    endereco: p.endereco ?? '',
    prazoDias: campo(p.prazoDias),
    validadeDias: String(p.validadeDias),
    origemPreco: p.origemPreco,
    dataInicio: q.dataInicio ?? hoje(),
    meses: campo(q.meses),
    modo: q.modo ?? 'valor_mensal',
    honorarioMensal: campo(q.honorarioMensal),
    percentualObra: campo(q.percentualObra),
    taxaPct: campo(q.taxaPct),
    baseAdm: q.baseAdm ?? 'custo_direto',
    valorBaseInformado: campo(q.valorBaseInformado),
    valorInformado: campo(q.valorInformado),
    // As parcelas salvas já vêm calculadas em reais e com data, inclusive as de propostas antigas (percentual e dias).
    marcos: Array.isArray(q.marcos) ? p.parcelas.map((x) => ({ descricao: x.descricao, vencimento: x.vencimento, valor: dinheiro(Math.round(x.valor * 100)) })) : [],
    formaPagamento: q.formaPagamento ?? 'marcos',
    numeroMedicoes: campo(q.numeroMedicoes),
    modoPagamento: q.modoPagamento ?? 'entrada_saldo',
    numeroIntermediarios: campo(q.numeroIntermediarios),
    numeroParcelas: campo(q.numeroParcelas),
    entradaPct: campo(q.entradaPct),
    prazoEntregaDias: campo(q.prazoEntregaDias),
    campos: (q.campos as Record<string, string>) ?? {},
    descontoPct: campo(q.descontoPct),
    observacoes: q.observacoes ?? '',
    itens: p.itens.map((i) => ({ obraItemId: i.obraItemId, descricao: i.descricao, unidade: i.unidade, quantidade: campo(i.quantidade), precoUnitario: campo(i.precoUnitario) })),
    condicoes: p.condicoes ?? '',
  };
}

/** Corpo enviado ao servidor. Números vazios viram undefined; o servidor valida e calcula. */
function corpoDe(f: Form) {
  const n = (s: string) => lerNumero(s) ?? undefined;
  return {
    tipo: f.tipo,
    clienteId: f.clienteId,
    obraId: f.obraId || null,
    titulo: f.titulo.trim(),
    objeto: f.objeto,
    endereco: f.endereco,
    prazoDias: n(f.prazoDias) ?? null,
    validadeDias: n(f.validadeDias) ?? 30,
    origemPreco: f.origemPreco,
    parametros: {
      dataInicio: f.dataInicio,
      meses: n(f.meses),
      modo: f.modo,
      honorarioMensal: n(f.honorarioMensal),
      percentualObra: n(f.percentualObra),
      taxaPct: n(f.taxaPct),
      baseAdm: f.baseAdm,
      valorBaseInformado: n(f.valorBaseInformado),
      valorInformado: n(f.valorInformado),
      // Marcos só valem para preço global; nos outros tipos a linha vazia não deve travar a prévia.
      marcos: (f.tipo === 'preco_global' && f.formaPagamento === 'marcos') || (f.tipo === 'servicos_tecnicos' && f.modoPagamento === 'cronograma') ? f.marcos.map((m) => ({ descricao: m.descricao, vencimento: m.vencimento || undefined, valor: n(m.valor) ?? 0 })) : undefined,
      modoPagamento: f.tipo === 'servicos_tecnicos' ? f.modoPagamento : undefined,
      numeroIntermediarios: f.tipo === 'servicos_tecnicos' ? n(f.numeroIntermediarios) : undefined,
      formaPagamento: f.tipo === 'preco_global' ? f.formaPagamento : undefined,
      numeroMedicoes: f.tipo === 'preco_global' ? n(f.numeroMedicoes) : undefined,
      numeroParcelas: n(f.numeroParcelas),
      entradaPct: n(f.entradaPct),
      prazoEntregaDias: n(f.prazoEntregaDias),
      campos: f.campos,
      descontoPct: n(f.descontoPct),
      observacoes: f.observacoes.trim() || undefined,
    },
    itens: f.itens.map((i) => ({
      obraItemId: i.obraItemId,
      descricao: i.descricao,
      unidade: i.unidade || 'un',
      quantidade: n(i.quantidade) ?? 0,
      precoUnitario: n(i.precoUnitario) ?? 0,
    })),
    condicoes: f.condicoes,
  };
}

function ErroCampo({ erro }: { erro: string }) {
  return erro ? <div className="alerta alerta-erro" role="alert">{erro}</div> : null;
}

export function ComPropostas() {
  const [lista, setLista] = useState<Detalhe[] | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    api<{ propostas: Array<Record<string, any>> }>('/com/obra-propostas')
      .then((r) => setLista(r.propostas as Detalhe[]))
      .catch((e) => setErro((e as Error).message));
  }, []);

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Propostas</h1>
          <span className="muted">Propostas para execução de obras. Aceitas pelo cliente, geram contrato e lançamentos em contas a receber.</span>
        </div>
        <div className="acoes">
          <Link className="btn btn-primario" to="/com/propostas/nova">Nova proposta</Link>
        </div>
      </div>
      <ErroCampo erro={erro} />
      {lista === null && !erro && <p className="muted">Carregando…</p>}
      {lista?.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>Nenhuma proposta ainda. Crie a primeira escolhendo o tipo, o cliente e a origem do preço.</p>
        </div>
      )}
      {lista && lista.length > 0 && (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="tabela">
            <thead>
              <tr>
                <th>Nº</th>
                <th>Tipo</th>
                <th>Cliente</th>
                <th>Obra</th>
                <th className="num">Valor</th>
                <th>Situação</th>
                <th>Contrato</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((p) => (
                <tr key={p.id}>
                  <td className="mono"><Link to={`/com/propostas/${p.id}`}>{numeroFmt(p.numero)}</Link></td>
                  <td>{p.tipoNome}<div className="small muted">{p.titulo}</div></td>
                  <td>{p.clienteNome}</td>
                  <td>{p.obraCodigo ?? <span className="muted">—</span>}</td>
                  <td className="num">{formatarMoeda(p.valorTotal)}</td>
                  <td><span className={`selo ${SELO[p.status]}`}>{ROTULO[p.status]}</span></td>
                  <td>{p.contratoNumero ? `Nº ${numeroFmt(p.contratoNumero)}` : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function PropostaForm({ editando }: { editando?: Detalhe }) {
  const navegar = useNavigate();
  const [op, setOp] = useState<Opcoes | null>(null);
  const [f, setF] = useState<Form>(() => (editando ? deProposta(editando) : { ...FORM_VAZIO, dataInicio: hoje() }));
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erroPrevia, setErroPrevia] = useState('');
  const [desejado, setDesejado] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const info = infoTipo(f.tipo);
  const obra = op?.obras.find((o) => o.id === f.obraId) ?? null;
  const usaOrcamento = f.origemPreco === 'orcamento';

  function set<K extends keyof Form>(k: K, v: Form[K]) {
    setF((x) => ({ ...x, [k]: v }));
  }

  function mudarTipo(t: Tipo) {
    setDesejado('');
    const origens = infoTipo(t).origens;
    setF((x) => ({ ...x, tipo: t, origemPreco: origens.includes(x.origemPreco) ? x.origemPreco : 'informado' }));
  }

  function mudarOrigem(o: Origem) {
    // Ao informar o preço, a ligação com serviços do orçamento se desfaz.
    setF((x) => ({ ...x, origemPreco: o, itens: o === 'informado' ? x.itens.map((i) => ({ ...i, obraItemId: null })) : x.itens }));
  }

  useEffect(() => {
    api<Opcoes>('/com/obra-propostas/opcoes').then(setOp).catch((e) => setErro((e as Error).message));
  }, []);

  // Serviços do orçamento da obra escolhida (para contratos de preços unitários com preço do orçamento).
  useEffect(() => {
    let cancelado = false;
    if (!f.obraId) {
      setServicos([]);
      return;
    }
    api<{ servicos: Servico[] }>(`/com/obra-propostas/servicos?obraId=${f.obraId}`)
      .then((r) => !cancelado && setServicos(r.servicos))
      .catch((e) => !cancelado && setErro((e as Error).message));
    return () => {
      cancelado = true;
    };
  }, [f.obraId]);

  // Prévia do cálculo, com atraso para não consultar a cada tecla.
  useEffect(() => {
    let cancelado = false;
    const t = setTimeout(() => {
      api<Previa>('/com/obra-propostas/calcular', { corpo: corpoDe(f) })
        .then((r) => {
          if (cancelado) return;
          setPrevia(r);
          setErroPrevia('');
        })
        .catch((e) => {
          if (cancelado) return;
          setPrevia(null);
          setErroPrevia((e as Error).message);
        });
    }, 400);
    return () => {
      cancelado = true;
      clearTimeout(t);
    };
  }, [f]);

  // Itens (preços unitários e laudos)
  function novaLinha(): Linha {
    return { obraItemId: null, descricao: '', unidade: 'un', quantidade: '1', precoUnitario: '' };
  }
  function atualizarItem(i: number, parcial: Partial<Linha>) {
    setF((x) => ({ ...x, itens: x.itens.map((it, k) => (k === i ? { ...it, ...parcial } : it)) }));
  }
  function escolherServico(i: number, id: string) {
    const s = servicos.find((x) => x.id === id);
    if (!s) return atualizarItem(i, { obraItemId: null });
    atualizarItem(i, { obraItemId: s.id, descricao: `${s.codigo} · ${s.descricao}`, unidade: s.unidade, precoUnitario: campo(s.preco) });
  }
  function removerItem(i: number) {
    setF((x) => ({ ...x, itens: x.itens.filter((_, k) => k !== i) }));
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setOcupado(true);
    try {
      const corpo = corpoDe(f);
      const r = editando
        ? await api<{ id: string }>(`/com/obra-propostas/${editando.id}`, { metodo: 'PUT', corpo })
        : await api<{ id: string }>('/com/obra-propostas', { corpo });
      navegar(`/com/propostas/${r.id}`);
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  const mostraItens = f.tipo === 'preco_unitario' || f.tipo === 'laudo' || f.tipo === 'servicos_tecnicos';
  const precoDoOrcamento = usaOrcamento && f.tipo === 'preco_unitario';
  const porParcelas = (f.tipo === 'preco_global' && f.formaPagamento === 'marcos') || (f.tipo === 'servicos_tecnicos' && f.modoPagamento === 'cronograma');
  // Total já com o desconto, na mesma conta do servidor; os tipos mensais usam o da prévia.
  const bruto =
    f.tipo === 'preco_global'
      ? (usaOrcamento ? obra?.valorObra ?? 0 : lerNumero(f.valorInformado) ?? 0)
      : mostraItens
        ? f.itens.reduce((s, i) => s + Math.round((lerNumero(i.quantidade) ?? 0) * (lerNumero(i.precoUnitario) ?? 0) * 100), 0) / 100
        : null;
  const totalCentavos = bruto === null ? Math.round((previa?.valorTotal ?? 0) * 100) : Math.round(Math.round(bruto * 100) * (1 - (lerNumero(f.descontoPct) ?? 0) / 100));
  const temPagamento = f.tipo !== 'acompanhamento' && f.tipo !== 'administracao';
  // Valor final desejado: enquanto preenchido, o desconto é recalculado a cada mudança no preço cheio.
  const brutoC = Math.round((bruto ?? previa?.valorSemDesconto ?? previa?.valorTotal ?? 0) * 100);
  const desejadoC = Math.round((lerNumero(desejado) ?? 0) * 100);
  useEffect(() => {
    if (desejadoC <= 0 || brutoC <= 0 || desejadoC > brutoC) return;
    const pct = descontoPara(brutoC, desejadoC);
    setF((x) => (x.descontoPct === pct ? x : { ...x, descontoPct: pct }));
  }, [brutoC, desejadoC]);

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>{editando ? `Editar proposta ${numeroFmt(editando.numero)}` : 'Nova proposta de obra'}</h1>
          <span className="muted">{info.ajuda}</span>
        </div>
      </div>
      <div className="proposta-colunas">
        <form className="card form" onSubmit={salvar}>
          <ErroCampo erro={erro} />

          <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>1. Tipo e partes</h2>
          <div className="campos">
            <div className="campo">
              <label htmlFor="p-tipo">Tipo de proposta</label>
              <select id="p-tipo" value={f.tipo} onChange={(e) => mudarTipo(e.target.value as Tipo)}>
                {TIPOS.map((t) => (
                  <option key={t.id} value={t.id}>{t.nome}</option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="p-cli">Cliente</label>
              <select id="p-cli" value={f.clienteId} onChange={(e) => set('clienteId', e.target.value)} required>
                <option value="">Escolha o cliente</option>
                {op?.clientes.map((c) => (
                  <option key={c.id} value={c.id}>{c.nome}</option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="p-obra">Obra {usaOrcamento ? '(obrigatória para o orçamento)' : '(opcional)'}</label>
              <select id="p-obra" value={f.obraId} onChange={(e) => set('obraId', e.target.value)}>
                <option value="">Sem obra vinculada</option>
                {op?.obras.map((o) => (
                  <option key={o.id} value={o.id}>{o.codigo} · {o.nome}</option>
                ))}
              </select>
            </div>
            <div className="campo" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="p-titulo">Título da proposta</label>
              <input id="p-titulo" value={f.titulo} onChange={(e) => set('titulo', e.target.value)} placeholder="Ex.: Administração da obra Residencial Vale Verde" required />
            </div>
            <div className="campo" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="p-objeto">Objeto (o que está incluído)</label>
              <textarea id="p-objeto" rows={3} value={f.objeto} onChange={(e) => set('objeto', e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="p-end">Endereço da obra</label>
              <input id="p-end" value={f.endereco} onChange={(e) => set('endereco', e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="p-prazo">Prazo de execução (dias)</label>
              <input id="p-prazo" inputMode="numeric" value={f.prazoDias} onChange={(e) => set('prazoDias', e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="p-validade">Validade da proposta (dias)</label>
              <input id="p-validade" inputMode="numeric" value={f.validadeDias} onChange={(e) => set('validadeDias', e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="p-inicio">{info.dataLabel}</label>
              <input id="p-inicio" type="date" value={f.dataInicio} onChange={(e) => set('dataInicio', e.target.value)} required />
            </div>
          </div>

          <h2 style={{ fontSize: 16, margin: '20px 0 8px' }}>2. Origem do preço</h2>
          {info.origens.length > 1 ? (
            <div className="segmentado" role="group" aria-label="Origem do preço" style={{ maxWidth: 480 }}>
              <button type="button" aria-pressed={f.origemPreco === 'orcamento'} className={f.origemPreco === 'orcamento' ? 'ativo' : ''} onClick={() => mudarOrigem('orcamento')}>
                Puxar do orçamento da obra
              </button>
              <button type="button" aria-pressed={f.origemPreco === 'informado'} className={f.origemPreco === 'informado' ? 'ativo' : ''} onClick={() => mudarOrigem('informado')}>
                Informar valores
              </button>
            </div>
          ) : (
            <p className="muted small" style={{ margin: 0 }}>Este tipo tem preço informado pelo usuário.</p>
          )}
          {usaOrcamento && (
            <div className="alerta" style={{ marginTop: 10 }}>
              {obra ? (
                <>
                  <strong>{obra.codigo} · {obra.nome}</strong>: custo direto {formatarMoeda(obra.custoDireto)}, BDI {obra.bdi.toLocaleString('pt-BR')}%, valor da obra {formatarMoeda(obra.valorObra)}.
                </>
              ) : (
                'Escolha a obra para puxar os valores do orçamento.'
              )}
            </div>
          )}

          <h2 style={{ fontSize: 16, margin: '20px 0 8px' }}>3. Valor da proposta</h2>
          <div className="campos">
            {f.tipo === 'acompanhamento' && (
              <>
                <div className="campo" style={{ gridColumn: '1 / -1' }}>
                  <span className="small muted">Forma de cobrança</span>
                  <div className="segmentado" role="group" aria-label="Forma de cobrança" style={{ maxWidth: 480 }}>
                    <button type="button" aria-pressed={f.modo === 'valor_mensal'} className={f.modo === 'valor_mensal' ? 'ativo' : ''} onClick={() => set('modo', 'valor_mensal')}>Honorário mensal fixo</button>
                    <button type="button" disabled={!usaOrcamento} aria-pressed={f.modo === 'percentual_obra'} className={f.modo === 'percentual_obra' ? 'ativo' : ''} onClick={() => set('modo', 'percentual_obra')}>
                      Percentual da obra
                    </button>
                  </div>
                  {!usaOrcamento && <span className="small muted">O percentual sobre a obra precisa do orçamento da obra.</span>}
                </div>
                {f.modo === 'valor_mensal' ? (
                  <div className="campo">
                    <label htmlFor="p-hon">Honorário mensal (R$)</label>
                    <input id="p-hon" inputMode="decimal" value={f.honorarioMensal} onChange={(e) => set('honorarioMensal', e.target.value)} />
                  </div>
                ) : (
                  <div className="campo">
                    <label htmlFor="p-perc">Percentual sobre o valor da obra (%)</label>
                    <input id="p-perc" inputMode="decimal" value={f.percentualObra} onChange={(e) => set('percentualObra', e.target.value)} />
                  </div>
                )}
                <div className="campo">
                  <label htmlFor="p-meses">Duração (meses)</label>
                  <input id="p-meses" inputMode="numeric" value={f.meses} onChange={(e) => set('meses', e.target.value)} />
                </div>
              </>
            )}

            {f.tipo === 'administracao' && (
              <>
                {usaOrcamento ? (
                  <div className="campo">
                    <label htmlFor="p-base">Base de cálculo da taxa</label>
                    <select id="p-base" value={f.baseAdm} onChange={(e) => set('baseAdm', e.target.value as Form['baseAdm'])}>
                      <option value="custo_direto">Custo direto da obra</option>
                      <option value="valor_obra">Valor da obra (com BDI)</option>
                    </select>
                  </div>
                ) : (
                  <div className="campo">
                    <label htmlFor="p-basev">Valor da obra sobre o qual incide a taxa (R$)</label>
                    <input id="p-basev" inputMode="decimal" value={f.valorBaseInformado} onChange={(e) => set('valorBaseInformado', e.target.value)} />
                  </div>
                )}
                <div className="campo">
                  <label htmlFor="p-taxa">Taxa de administração (%)</label>
                  <input id="p-taxa" inputMode="decimal" value={f.taxaPct} onChange={(e) => set('taxaPct', e.target.value)} />
                </div>
                <div className="campo">
                  <label htmlFor="p-meses2">Parcelas mensais (meses)</label>
                  <input id="p-meses2" inputMode="numeric" value={f.meses} onChange={(e) => set('meses', e.target.value)} />
                </div>
              </>
            )}

            {f.tipo === 'preco_global' && (
              <>
                <div className="campo">
                  <label htmlFor="p-valor">Valor do contrato (R$)</label>
                  {usaOrcamento ? (
                    <input id="p-valor" value={obra ? formatarMoeda(obra.valorObra) : ''} disabled />
                  ) : (
                    <input id="p-valor" inputMode="decimal" value={f.valorInformado} onChange={(e) => set('valorInformado', e.target.value)} />
                  )}
                </div>
              </>
            )}
          </div>

          {mostraItens && (
            <>
              <h3 style={{ fontSize: 14, margin: '16px 0 6px' }}>{f.tipo === 'laudo' ? 'Laudos' : 'Serviços'}</h3>
              {f.itens.length === 0 && <p className="muted small">Nenhum item. Adicione ao menos um.</p>}
              {f.itens.map((it, i) => {
                const subtotal = (lerNumero(it.quantidade) ?? 0) * (lerNumero(it.precoUnitario) ?? 0);
                return (
                  <div key={i} className="editor-linha" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,2fr) 110px 80px 120px 170px auto', gap: 8, alignItems: 'end', marginBottom: 8 }}>
                    {precoDoOrcamento ? (
                      <div className="campo">
                        <label htmlFor={`i-s-${i}`}>Serviço do orçamento</label>
                        <select id={`i-s-${i}`} value={it.obraItemId ?? ''} onChange={(e) => escolherServico(i, e.target.value)}>
                          <option value="">{obra ? 'Escolha o serviço' : 'Escolha a obra primeiro'}</option>
                          {servicos.map((s) => (
                            <option key={s.id} value={s.id}>{s.codigo} · {s.descricao}</option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="campo">
                        <label htmlFor={`i-d-${i}`}>{f.tipo === 'laudo' ? 'Laudo' : 'Serviço'}</label>
                        <input id={`i-d-${i}`} value={it.descricao} onChange={(e) => atualizarItem(i, { descricao: e.target.value })} />
                      </div>
                    )}
                    <div className="campo">
                      <label htmlFor={`i-q-${i}`}>Quantidade</label>
                      <input id={`i-q-${i}`} inputMode="decimal" value={it.quantidade} onChange={(e) => atualizarItem(i, { quantidade: e.target.value })} />
                    </div>
                    <div className="campo">
                      <label htmlFor={`i-u-${i}`}>Unidade</label>
                      <SelectUnidade id={`i-u-${i}`} value={it.unidade} onChange={(valor) => atualizarItem(i, { unidade: valor })} />
                    </div>
                    <div className="campo">
                      <label htmlFor={`i-p-${i}`}>Preço unitário</label>
                      <input id={`i-p-${i}`} inputMode="decimal" value={it.precoUnitario} disabled={precoDoOrcamento && !!it.obraItemId} onChange={(e) => atualizarItem(i, { precoUnitario: e.target.value })} />
                    </div>
                    <div className="campo">
                      <label>Subtotal</label>
                      <input value={formatarMoeda(subtotal)} disabled />
                    </div>
                    <button type="button" className="btn btn-link" onClick={() => removerItem(i)}>Remover</button>
                  </div>
                );
              })}
              <button type="button" className="btn btn-secundario" onClick={() => set('itens', [...f.itens, novaLinha()])}>Adicionar {f.tipo === 'laudo' ? 'laudo' : 'serviço'}</button>
            </>
          )}

          <div className="campos" style={{ marginTop: 14 }}>
            <div className="campo">
              <label htmlFor="p-desc">Desconto sobre o preço proposto (%)</label>
              <input id="p-desc" inputMode="decimal" value={f.descontoPct} onChange={(e) => { setDesejado(''); set('descontoPct', e.target.value); }} placeholder="Ex.: 5" />
              <span className="ajuda">{porParcelas ? 'Reduz o total; as parcelas precisam fechar com o novo valor.' : 'Reduz o total e cada parcela na mesma proporção.'}</span>
            </div>
            <div className="campo">
              <label htmlFor="p-alvo">Valor final desejado (R$)</label>
              <input id="p-alvo" inputMode="decimal" value={desejado} onChange={(e) => setDesejado(e.target.value)} placeholder="Ex.: 36.000,00" aria-describedby="p-alvo-aj"
                onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
              <span id="p-alvo-aj" className={`ajuda${desejadoC > brutoC && brutoC > 0 ? ' tom-aviso' : ''}`}>
                {desejadoC > brutoC && brutoC > 0 ? `Maior que o preço cheio (${formatarMoeda(brutoC / 100)}). Aumente o preço antes.` : 'Calcula o desconto sozinho.'}
              </span>
            </div>
            <div className="campo" role="status">
              <span className="small muted">Valor total da proposta</span>
              <strong className="mono" style={{ fontSize: 22 }}>{formatarMoeda(totalCentavos / 100)}</strong>
            </div>
          </div>

          {temPagamento && (
            <>
          <h2 style={{ fontSize: 16, margin: '20px 0 8px' }}>4. Forma de pagamento</h2>
          <div className="campos">
            {f.tipo === 'preco_global' && (
              <>
                <div className="campo" style={{ gridColumn: '1 / -1' }}>
                  <div className="segmentado" role="group" aria-label="Forma de pagamento" style={{ maxWidth: 480 }}>
                    <button type="button" aria-pressed={f.formaPagamento === 'marcos'} className={f.formaPagamento === 'marcos' ? 'ativo' : ''} onClick={() => set('formaPagamento', 'marcos')}>Marcos de pagamento</button>
                    <button type="button" aria-pressed={f.formaPagamento === 'medicao'} className={f.formaPagamento === 'medicao' ? 'ativo' : ''} onClick={() => set('formaPagamento', 'medicao')}>Medição</button>
                  </div>
                </div>
                {f.formaPagamento === 'medicao' && (
                  <div className="campo">
                    <label htmlFor="p-nmed">Número de medições mensais</label>
                    <input id="p-nmed" inputMode="numeric" value={f.numeroMedicoes} onChange={(e) => set('numeroMedicoes', e.target.value)} />
                  </div>
                )}
              </>
            )}

            {f.tipo === 'preco_unitario' && (
              <div className="campo">
                <label htmlFor="p-nparc">Número de parcelas mensais</label>
                <input id="p-nparc" inputMode="numeric" value={f.numeroParcelas} onChange={(e) => set('numeroParcelas', e.target.value)} />
              </div>
            )}

            {f.tipo === 'servicos_tecnicos' && (
              <>
                <div className="campo" style={{ gridColumn: '1 / -1' }}>
                  <div className="segmentado" role="group" aria-label="Forma de pagamento dos serviços" style={{ maxWidth: 560 }}>
                    <button type="button" aria-pressed={f.modoPagamento === 'entrada_saldo'} className={f.modoPagamento === 'entrada_saldo' ? 'ativo' : ''} onClick={() => set('modoPagamento', 'entrada_saldo')}>Entrada e saldo</button>
                    <button type="button" aria-pressed={f.modoPagamento === 'intermediarios'} className={f.modoPagamento === 'intermediarios' ? 'ativo' : ''} onClick={() => set('modoPagamento', 'intermediarios')}>Com pagamentos intermediários</button>
                    <button type="button" aria-pressed={f.modoPagamento === 'cronograma'} className={f.modoPagamento === 'cronograma' ? 'ativo' : ''} onClick={() => set('modoPagamento', 'cronograma')}>Conforme cronograma</button>
                  </div>
                </div>
                {f.modoPagamento === 'intermediarios' && (
                  <div className="campo">
                    <label htmlFor="p-nint">Pagamentos intermediários previstos</label>
                    <input id="p-nint" inputMode="numeric" value={f.numeroIntermediarios} onChange={(e) => set('numeroIntermediarios', e.target.value)} />
                  </div>
                )}
              </>
            )}
            {(f.tipo === 'laudo' || (f.tipo === 'servicos_tecnicos' && f.modoPagamento !== 'cronograma')) && (
              <>
                <div className="campo">
                  <label htmlFor="p-entrada">Entrada na aceitação (%)</label>
                  <input id="p-entrada" inputMode="decimal" value={f.entradaPct} onChange={(e) => set('entradaPct', e.target.value)} />
                </div>
                <div className="campo">
                  <label htmlFor="p-prazoent">{f.tipo === 'laudo' ? 'Prazo de entrega dos laudos (dias)' : 'Prazo de entrega dos trabalhos (dias)'}</label>
                  <input id="p-prazoent" inputMode="numeric" value={f.prazoEntregaDias} onChange={(e) => set('prazoEntregaDias', e.target.value)} />
                </div>
                <p className="small muted" style={{ gridColumn: '1 / -1', margin: 0 }}>
                  {(() => {
                    const ent = Math.min(100, Math.max(0, lerNumero(f.entradaPct) ?? 0));
                    if (f.tipo === 'servicos_tecnicos' && f.modoPagamento === 'intermediarios') {
                      return `Pagamento: ${ent.toLocaleString('pt-BR')}% na aceitação, o restante dividido em ${lerNumero(f.numeroIntermediarios) ?? 0} pagamentos intermediários iguais e o saldo na entrega dos trabalhos.`;
                    }
                    return `Pagamento: ${ent.toLocaleString('pt-BR')}% na aceitação e ${(100 - ent).toLocaleString('pt-BR')}% na entrega. Padrão: 50% + 50%.`;
                  })()}
                </p>
              </>
            )}
          </div>
          {porParcelas && <ParcelasProposta parcelas={f.marcos} totalCentavos={totalCentavos} dataBase={f.dataInicio} aoMudar={(marcos) => set('marcos', marcos)} />}
            </>
          )}

          <h2 style={{ fontSize: 16, margin: '20px 0 8px' }}>{temPagamento ? 5 : 4}. Condições gerais</h2>
          {f.tipo === 'laudo' && (
            <div className="card" style={{ marginTop: 16 }}>
              <h3 style={{ fontSize: 14, margin: '0 0 4px' }}>Textos da proposta</h3>
              <p className="small muted" style={{ margin: '0 0 10px' }}>Preencha o que deve aparecer na impressão. Campo vazio sai como linha em branco para escrever à mão.</p>
              <div className="campos">
                {CAMPOS_LAUDO.map((c) => (
                  <div className="campo" key={c.id} style={c.largo ? { gridColumn: '1 / -1' } : undefined}>
                    <label htmlFor={`cl-${c.id}`}>{c.rotulo}</label>
                    <input id={`cl-${c.id}`} value={f.campos[c.id] ?? ''} placeholder={c.exemplo} onChange={(e) => set('campos', { ...f.campos, [c.id]: e.target.value })} />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="campo" style={{ marginTop: 8 }}>
            <label htmlFor="p-obs">Observações</label>
            <textarea id="p-obs" rows={3} value={f.observacoes} onChange={(e) => set('observacoes', e.target.value)} placeholder="Observações para o cliente: premissas, condições especiais, o que não está incluído." />
          </div>
          <div className="campo">
            <label htmlFor="p-cond">Condições comerciais</label>
            <textarea id="p-cond" rows={4} value={f.condicoes} onChange={(e) => set('condicoes', e.target.value)} placeholder="Forma de pagamento, reajuste, responsabilidades, exclusões…" />
          </div>

          <div className="acoes" style={{ marginTop: 16 }}>
            <button type="submit" className="btn btn-primario" disabled={ocupado || !op}>{ocupado ? 'Salvando…' : 'Salvar rascunho'}</button>
            <Link className="btn btn-secundario" to={editando ? `/com/propostas/${editando.id}` : '/com/propostas'}>Cancelar</Link>
          </div>
        </form>

        <aside className="card">
          <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>Prévia do cálculo</h2>
          {erroPrevia && <div className="alerta alerta-aviso" style={{ marginBottom: 8 }}>{erroPrevia}</div>}
          {previa ? (
            <>
              <div className="small muted">Valor total da proposta</div>
              <div style={{ fontSize: 24, fontWeight: 600, marginBottom: 12 }}>{formatarMoeda(previa.valorTotal)}</div>
              {previa.parcelas.length > 0 && (
                <div className="tabela-caixa">
                <table className="tabela tabela-compacta small">
                  <thead>
                    <tr>
                      <th>Parcela</th>
                      <th>Vencimento</th>
                      <th className="num">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.parcelas.map((p, i) => (
                      <tr key={i}>
                        <td>{p.descricao}</td>
                        <td>{formatarData(p.vencimento)}</td>
                        <td className="num">{formatarMoeda(p.valor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
              <p className="small muted" style={{ marginTop: 10 }}>
                Ao ser aceita pelo cliente, a proposta gera o contrato e estes lançamentos em contas a receber.
              </p>
            </>
          ) : (
            !erroPrevia && <p className="muted small">Preencha os campos para ver o cálculo.</p>
          )}
        </aside>
      </div>
    </>
  );
}

export function PropostaNova() {
  return <PropostaForm />;
}

export function PropostaEditar() {
  const { id } = useParams();
  const [p, setP] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    api<{ proposta: Detalhe }>(`/com/obra-propostas/${id}`)
      .then((r) => setP(r.proposta))
      .catch((e) => setErro((e as Error).message));
  }, [id]);

  if (erro) return <ErroCampo erro={erro} />;
  if (!p) return <p className="muted">Carregando…</p>;
  if (p.status !== 'rascunho') return <div className="alerta alerta-aviso">Só é possível editar proposta em rascunho.</div>;
  return <PropostaForm key={p.id} editando={p} />;
}

export function PropostaDetalhe() {
  const { id } = useParams();
  const { usuario } = useSessao();
  const pode = gestao(usuario?.perfil);
  const [p, setP] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [contrato, setContrato] = useState<{ numero: number } | null>(null);
  const [revisao, setRevisao] = useState<{ resumo: string; problemas: { campo: string; trecho: string; tipo: string; gravidade: 'erro' | 'atencao' | 'sugestao'; explicacao: string; sugestao: string }[] } | null>(null);
  const [revisando, setRevisando] = useState(false);
  async function revisarIa() {
    if (!id) return;
    setRevisando(true);
    setErro('');
    try {
      setRevisao(await api(`/com/obra-propostas/${id}/revisar-ia`, { metodo: 'POST', corpo: {} }));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setRevisando(false);
    }
  }

  function carregar() {
    api<{ proposta: Detalhe }>(`/com/obra-propostas/${id}`)
      .then((r) => setP(r.proposta))
      .catch((e) => setErro((e as Error).message));
  }

  useEffect(() => {
    carregar();
  }, [id]);

  async function acao(caminho: string, confirmacao?: string) {
    if (confirmacao && !window.confirm(confirmacao)) return;
    setErro('');
    setOcupado(true);
    try {
      const r = await api<{ ok?: boolean; contrato?: { numero: number } }>(`/com/obra-propostas/${id}${caminho}`, { metodo: 'POST' });
      if (r.contrato) setContrato(r.contrato);
      carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  if (!p) return erro ? <ErroCampo erro={erro} /> : <p className="muted">Carregando…</p>;
  const info = infoTipo(p.tipo);
  const q = p.parametros ?? {};
  const aceitavel = p.status === 'enviada' && pode;

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Proposta {numeroFmt(p.numero)} · {p.tipoNome}</h1>
          <span className="muted">{p.titulo}</span>
        </div>
        <div className="acoes">
          <span className={`selo ${SELO[p.status]}`}>{ROTULO[p.status]}</span>
          {p.status === 'rascunho' && <Link className="btn btn-secundario" to={`/com/propostas/${p.id}/editar`}>Editar</Link>}
          <Link className="btn btn-secundario" to={`/com/propostas/${p.id}/imprimir`}>Imprimir</Link>
          {pode && <button type="button" className="btn btn-secundario" disabled={revisando} onClick={revisarIa}>{revisando ? 'Revisando…' : 'Revisar com IA'}</button>}
          {p.status === 'rascunho' && <button type="button" className="btn btn-primario" disabled={ocupado} onClick={() => acao('/enviar')}>Marcar como enviada</button>}
          {aceitavel && (
            <button
              type="button"
              className="btn btn-primario"
              disabled={ocupado}
              onClick={() => acao('/aceitar', 'Aceitar esta proposta gera o contrato e os lançamentos a receber. Confirmar?')}
            >
              Registrar aceitação
            </button>
          )}
          {aceitavel && <button type="button" className="btn btn-secundario" disabled={ocupado} onClick={() => acao('/recusar', 'Registrar a recusa desta proposta?')}>Registrar recusa</button>}
          {(p.status === 'rascunho' || p.status === 'enviada') && (
            <button type="button" className="btn btn-link" disabled={ocupado} onClick={() => acao('/cancelar', 'Cancelar esta proposta?')}>Cancelar proposta</button>
          )}
        </div>
      </div>
      <ErroCampo erro={erro} />
      {revisao && (
        <div className="card" style={{ marginBottom: 12 }} role="status">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'start' }}>
            <div>
              <strong>Revisão por IA</strong>
              <p className="small" style={{ margin: '4px 0 0' }}>{revisao.resumo}</p>
            </div>
            <button type="button" className="btn btn-link" onClick={() => setRevisao(null)}>Fechar</button>
          </div>
          {revisao.problemas.length === 0 ? (
            <p className="small muted" style={{ marginTop: 8 }}>Nenhum problema encontrado no texto.</p>
          ) : (
            <ul style={{ marginTop: 8, paddingLeft: 18 }}>
              {revisao.problemas.map((x, i) => (
                <li key={i} style={{ marginBottom: 8 }}>
                  <span className={`selo ${x.gravidade === 'erro' ? 'selo-perigo' : x.gravidade === 'atencao' ? 'selo-aviso' : 'selo-neutro'}`}>
                    {x.gravidade === 'erro' ? 'Erro' : x.gravidade === 'atencao' ? 'Atenção' : 'Sugestão'}
                  </span>{' '}
                  <strong>{x.campo}</strong> · {x.tipo}
                  <div className="small">Trecho: “{x.trecho}”</div>
                  <div className="small">{x.explicacao}</div>
                  <div className="small"><strong>Sugestão:</strong> {x.sugestao}</div>
                </li>
              ))}
            </ul>
          )}
          <p className="small muted" style={{ marginTop: 8 }}>A IA só aponta. Corrija na edição da proposta, se for o caso.</p>
        </div>
      )}
      {contrato && (
        <div className="alerta" role="status">
          Proposta aceita. Contrato nº {numeroFmt(contrato.numero)} gerado e lançamentos criados em{' '}
          {pode ? <Link to="/fin/pagar-receber">contas a pagar e receber</Link> : 'contas a receber'}.
        </div>
      )}
      {p.status === 'aceita' && p.contratoNumero && !contrato && (
        <div className="alerta" role="status">
          Contrato nº {numeroFmt(p.contratoNumero)} gerado; lançamentos criados em contas a receber.
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(260px, 340px)', gap: 16, alignItems: 'start' }}>
        <div className="card">
          <div className="campos">
            <div className="campo"><span className="small muted">Cliente</span><div>{p.clienteNome}</div></div>
            <div className="campo"><span className="small muted">Obra</span><div>{p.obraCodigo ?? '—'}</div></div>
            <div className="campo"><span className="small muted">Origem do preço</span><div>{p.origemPreco === 'orcamento' ? 'Orçamento da obra' : 'Informado'}</div></div>
            <div className="campo"><span className="small muted">Validade</span><div>{p.validadeDias} dias</div></div>
            <div className="campo"><span className="small muted">Prazo de execução</span><div>{p.prazoDias ? `${p.prazoDias} dias` : '—'}</div></div>
            <div className="campo"><span className="small muted">Endereço</span><div>{p.endereco || '—'}</div></div>
          </div>
          {p.objeto && <p style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{p.objeto}</p>}
          <p className="small muted" style={{ marginTop: 8 }}>{info.ajuda}</p>

          {p.tipo === 'acompanhamento' && (
            <p className="small">
              {q.modo === 'percentual_obra' ? `${q.percentualObra}% do valor da obra` : `Honorário mensal de ${formatarMoeda(Number(q.honorarioMensal))}`} · {q.meses} meses
            </p>
          )}
          {p.tipo === 'administracao' && (
            <p className="small">Taxa de {q.taxaPct}% sobre {q.baseAdm === 'valor_obra' ? 'o valor da obra' : 'o custo direto'} · {q.meses} parcelas mensais</p>
          )}

          {p.itens.length > 0 && (
            <>
              <h3 style={{ fontSize: 14, margin: '16px 0 6px' }}>{p.tipo === 'laudo' ? 'Laudos' : 'Serviços'}</h3>
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Descrição</th>
                    <th className="num">Quantidade</th>
                    <th>Unidade</th>
                    <th className="num">Preço unit.</th>
                    <th className="num">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {p.itens.map((i, k) => (
                    <tr key={k}>
                      <td>{i.descricao}</td>
                      <td className="num">{i.quantidade.toLocaleString('pt-BR')}</td>
                      <td>{i.unidade}</td>
                      <td className="num">{formatarMoeda(i.precoUnitario)}</td>
                      <td className="num">{formatarMoeda(i.quantidade * i.precoUnitario)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {q.observacoes && (
            <>
              <h3 style={{ fontSize: 14, margin: '16px 0 6px' }}>Observações</h3>
              <Paragrafos texto={q.observacoes} />
            </>
          )}
          {p.condicoes && (
            <>
              <h3 style={{ fontSize: 14, margin: '16px 0 6px' }}>Condições</h3>
              <Paragrafos texto={p.condicoes} />
            </>
          )}
        </div>

        <aside className="card">
          <div className="small muted">Valor total</div>
          <div style={{ fontSize: 24, fontWeight: 600, marginBottom: 12 }}>{formatarMoeda(p.valorTotal)}</div>
          {Number(q.descontoPct) > 0 && <div className="small muted" style={{ marginTop: -8, marginBottom: 12 }}>Desconto de {Number(q.descontoPct).toLocaleString('pt-BR')}% já aplicado</div>}
          <table className="tabela">
            <thead>
              <tr>
                <th>Recebimento</th>
                <th>Vencimento</th>
                <th className="num">Valor</th>
              </tr>
            </thead>
            <tbody>
              {p.parcelas.map((x, i) => (
                <tr key={i}>
                  <td>{x.descricao}</td>
                  <td>{formatarData(x.vencimento)}</td>
                  <td className="num">{formatarMoeda(x.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted" style={{ marginTop: 10 }}>
            {p.enviadaEm ? `Enviada em ${formatarData(p.enviadaEm.slice(0, 10))}. ` : ''}
            {p.decididaEm ? `Decidida em ${formatarData(p.decididaEm.slice(0, 10))}.` : ''}
          </p>
        </aside>
      </div>
    </>
  );
}


/** Data de emissão no fuso local (o campo vem com data e hora). */
const dataEmissao = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

/** Texto digitado livremente: cada linha vira um parágrafo, para a página poder quebrar entre eles. */
const Paragrafos = ({ texto }: { texto: string }) => (
  <>
    {texto.split('\n').map((l) => l.trim()).filter(Boolean).map((l, i) => <p key={i}>{comNegrito(l)}</p>)}
  </>
);
/** Trechos entre ** ** (como o texto vem de assistentes de escrita) viram negrito, sem deixar os asteriscos na página. */
function comNegrito(linha: string) {
  return linha.split(/\*\*(.+?)\*\*/g).map((t, i) => (i % 2 ? <strong key={i}>{t}</strong> : t));
}

/** Texto padrão de proposta técnica para laudos, pronto para impressão com linhas de assinatura. */
function LaudoImpressao({ p, nomeEmpresa }: { p: Detalhe; nomeEmpresa: string }) {
  const q = p.parametros ?? {};
  const entrada = p.parcelas.find((x) => x.descricao.startsWith('Entrada'));
  const saldo = p.parcelas.find((x) => x.descricao.startsWith('Saldo'));
  const pctEntrada = Number(q.entradaPct ?? 0);
  const linha = (n: number) => <span style={{ display: 'inline-block', minWidth: n, borderBottom: '1px solid currentColor' }}>&nbsp;</span>;
  const c = (q.campos ?? {}) as Record<string, string>;
  const preenchido = (k: string, n: number) => (c[k]?.trim() ? <>{c[k].trim()}</> : linha(n));
  const secao = (t: string) => <h2>{t}</h2>;
  return (
    <div className="rel-doc rel-proposta">
      <CabecalhoImpresso
        tipo="Proposta técnica"
        numero={`nº ${numeroFmt(p.numero)}`}
        data={dataEmissao(p.criadoEm)}
        titulo={p.titulo}
        sub="Laudos técnicos"
        resumo={[['Valor total', formatarMoeda(p.valorTotal)], ['Prazo de entrega', `${q.prazoEntregaDias ?? p.prazoDias ?? '—'} dias`], ['Validade', `${p.validadeDias} dias`]]}
      />
      <CabecalhoDocumento
        modulo="Engenharia"
        minimalista
        linhaTopo
        titulo={`Proposta técnica nº ${numeroFmt(p.numero)} · ${p.titulo}`}
        descricao="Laudos técnicos"
        filtros={[`Cliente: ${p.clienteNome ?? '—'}`, `CPF/CNPJ: ${c.documentoCliente?.trim() || ' '.repeat(20)}`, p.obraCodigo ? `Obra: ${p.obraCodigo}` : 'Sem obra vinculada', `Emissão: ${dataEmissao(p.criadoEm)}`, `Validade: ${p.validadeDias} dias`]}
      />
      <div className="card doc-partes">
        <div>
          <span className="rotulo">Cliente</span>
          <strong>{p.clienteNome ?? '—'}</strong>
          {c.documentoCliente?.trim() && <span>CPF/CNPJ {c.documentoCliente.trim()}</span>}
        </div>
        <div>
          <span className="rotulo">Obra</span>
          <span>{p.obraCodigo ?? 'Sem obra vinculada'}</span>
          {p.endereco && <span>{p.endereco}</span>}
        </div>
      </div>

      <section className="card">
      {secao('1. Objeto')}
      <Paragrafos texto={p.objeto || '—'} />

      </section>

      <section className="card">
      {secao('2. Escopo técnico')}
      <p>2.1. A execução seguirá as normas técnicas brasileiras aplicáveis (ABNT), as especificações do projeto e as boas práticas de engenharia.</p>
      <p>2.2. Os laudos incluídos nesta proposta são:</p>
      <ol>
        {p.itens.map((i, k) => (
          <li key={k}>{i.descricao}{Number(i.quantidade) !== 1 ? ` (${Number(i.quantidade).toLocaleString('pt-BR')} ${i.unidade || 'un'})` : ''}</li>
        ))}
      </ol>
      <p>2.3. Não estão incluídos nesta proposta: {preenchido('naoIncluidos', 320)}</p>

      </section>

      <section className="card">
      {secao('3. Prazo')}
      <p>3.1. Prazo de entrega dos laudos: {q.prazoEntregaDias ?? p.prazoDias ?? '—'} dias corridos, contados da aceitação.</p>
      <p>3.2. Eventuais atrasos causados pelo cliente, por condições climáticas adversas ou por alterações de escopo serão tratados por aditivo de prazo.</p>

      </section>

      <section className="card">
      {secao('4. Preço e forma de pagamento')}
      <p>4.1. Valor total: <strong>{formatarMoeda(p.valorTotal)} ({valorExtenso(p.valorTotal)})</strong>.</p>
      <p>
        4.2. Forma de pagamento: {pctEntrada.toLocaleString('pt-BR')}% na aceitação da proposta
        {entrada ? ` (${formatarMoeda(entrada.valor)})` : ''} e {(100 - pctEntrada).toLocaleString('pt-BR')}% na entrega dos laudos
        {saldo ? ` (${formatarMoeda(saldo.valor)})` : ''}.
      </p>
      <p>4.3. Os pagamentos serão realizados por {preenchido('meioPagamento', 160)}, com vencimentos conforme o quadro abaixo.</p>
      {p.parcelas.length > 0 && (
        <table className="tabela">
          <thead><tr><th>Pagamento</th><th>Vencimento</th><th className="num">Valor</th></tr></thead>
          <tbody>
            {p.parcelas.map((x, i) => (
              <tr key={i}><td>{x.descricao}</td><td>{formatarData(x.vencimento)}</td><td className="num">{formatarMoeda(x.valor)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p>4.4. O atraso no pagamento sujeitará o valor em aberto a multa de 2% e juros de 1% ao mês, além de correção monetária pelo índice {preenchido('indiceCorrecao', 120)}.</p>

      </section>

      <section className="card">
      {secao('5. Responsabilidades')}
      <p>5.1. Cabe à contratada: a execução técnica dos laudos e a emissão dos documentos técnicos acordados.</p>
      <p>5.2. Cabe ao cliente: franquear o acesso ao local, fornecer as informações e os projetos necessários e efetuar os pagamentos no prazo.</p>

      </section>

      <section className="card">
      {secao('6. Reajuste')}
      <p>{preenchido('reajuste', 420)}</p>

      </section>

      {q.observacoes?.trim() && (
        <section className="card">
        {secao('7. Observações')}
        <Paragrafos texto={q.observacoes} />
        </section>
      )}

      {p.condicoes?.trim() && (
        <section className="card">
        {secao(`${q.observacoes?.trim() ? 8 : 7}. Condições gerais`)}
        <Paragrafos texto={p.condicoes} />
        </section>
      )}

      <section className="card">
      {secao(`${7 + (q.observacoes?.trim() ? 1 : 0) + (p.condicoes?.trim() ? 1 : 0)}. Aceite`)}
      <p>A aceitação desta proposta, por escrito ou pelo pagamento da primeira parcela, implica a concordância com todas as condições acima.</p>
      <p>Após a aceitação, será gerado o contrato de prestação de serviços, que prevalecerá sobre esta proposta.</p>

      </section>

      <section className="card">
      {secao(`${8 + (q.observacoes?.trim() ? 1 : 0) + (p.condicoes?.trim() ? 1 : 0)}. Foro`)}
      <p>Fica eleito o foro da comarca de {preenchido('cidadeForo', 200)} para dirimir eventuais questões decorrentes desta proposta.</p>

      </section>

      <div className="prop-fecho">
      <p>{preenchido('cidadeForo', 200)}, {linha(40)} de {linha(120)} de {linha(60)}.</p>

      <div className="prop-assinaturas">
        <Assinatura nome={nomeEmpresa} papel="Pela contratada" detalhe={<>Responsável técnico: {c.responsavelTecnico?.trim() || linha(200)}<br />CREA: {c.crea?.trim() || linha(120)}</>} />
        <Assinatura nome={p.clienteNome ?? 'Cliente'} papel="Pelo cliente" detalhe={<>CPF/CNPJ: {c.documentoCliente?.trim() || linha(160)}</>} />
      </div>

      <p className="small muted">Proposta válida por {p.validadeDias} dias a partir da emissão.</p>
      </div>
      <Link className="btn btn-secundario nao-imprimir" to={`/com/propostas/${p.id}`} style={{ marginTop: 16 }}>Voltar à proposta</Link>
    </div>
  );
}

/** Proposta para impressão: cabeçalho do sistema, cliente, objeto, preço, pagamento e assinaturas. */
export function PropostaImprimir() {
  const { id } = useParams();
  const { empresa } = useSessao();
  const [p, setP] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api<{ proposta: Detalhe }>(`/com/obra-propostas/${id}`)
      .then((r) => setP(r.proposta))
      .catch((e) => setErro((e as Error).message));
  }, [id]);
  if (erro) return <ErroCampo erro={erro} />;
  if (!p) return <p className="muted">Carregando…</p>;
  const q = p.parametros ?? {};
  const nomeEmpresa = empresa?.nomeFantasia || empresa?.razaoSocial || 'Empresa';
  if (p.tipo === 'laudo') return <LaudoImpressao p={p} nomeEmpresa={nomeEmpresa} />;
  return (
    <div className="rel-doc rel-proposta">
      <CabecalhoImpresso
        tipo="Proposta"
        numero={`nº ${numeroFmt(p.numero)}`}
        data={dataEmissao(p.criadoEm)}
        titulo={p.titulo}
        sub={p.tipoNome}
        resumo={[['Valor total', formatarMoeda(p.valorTotal)], ['Prazo de execução', p.prazoDias ? `${p.prazoDias} dias` : '—'], ['Validade', `${p.validadeDias} dias`]]}
      />
      <CabecalhoDocumento
        modulo="Engenharia"
        minimalista
        linhaTopo
        titulo={`Proposta nº ${numeroFmt(p.numero)} · ${p.titulo}`}
        descricao={p.tipoNome}
        filtros={[
          `Cliente: ${p.clienteNome ?? '—'}`,
          p.obraCodigo ? `Obra: ${p.obraCodigo}` : 'Sem obra vinculada',
          `Validade: ${p.validadeDias} dias`,
          p.prazoDias ? `Prazo de execução: ${p.prazoDias} dias` : '',
        ].filter(Boolean)}
      />
      <div className="card doc-partes">
        <div>
          <span className="rotulo">Cliente</span>
          <strong>{p.clienteNome ?? '—'}</strong>
        </div>
        <div>
          <span className="rotulo">Obra</span>
          <span>{p.obraCodigo ?? 'Sem obra vinculada'}</span>
          {p.endereco && <span>{p.endereco}</span>}
        </div>
      </div>
      {p.objeto && (
        <section className="card">
          <h2>Objeto</h2>
          <Paragrafos texto={p.objeto} />
        </section>
      )}
      {q.observacoes && (
        <section className="card">
          <h2>Observações</h2>
          <Paragrafos texto={q.observacoes} />
        </section>
      )}
      {p.itens.length > 0 && (
        <section className="card">
          <h2>Serviços</h2>
          <table className="tabela">
            <thead><tr><th>Descrição</th><th>Unid.</th><th className="num">Qtd.</th><th className="num">Preço unit.</th><th className="num">Total</th></tr></thead>
            <tbody>
              {p.itens.map((i, k) => (
                <tr key={k}>
                  <td>{i.descricao}</td><td>{i.unidade || '—'}</td>
                  <td className="num">{Number(i.quantidade).toLocaleString('pt-BR')}</td>
                  <td className="num">{formatarMoeda(i.precoUnitario)}</td>
                  <td className="num">{formatarMoeda(i.quantidade * i.precoUnitario)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {p.tipo === 'acompanhamento' && (
        <p className="small">Forma de cobrança: {q.modo === 'percentual_obra' ? `${q.percentualObra}% do valor da obra, em ${q.meses} parcelas mensais` : `honorário mensal de ${formatarMoeda(Number(q.honorarioMensal))} por ${q.meses} meses`}.</p>
      )}
      {Number(q.descontoPct) > 0 && (
        <p className="small" style={{ marginBottom: 8 }}>
          {q.valorSemDesconto !== undefined
            ? `Desconto de ${Number(q.descontoPct).toLocaleString('pt-BR')}% sobre o valor de ${formatarMoeda(q.valorSemDesconto)}, equivalente a ${formatarMoeda(q.descontoValor)}.`
            : `Desconto de ${Number(q.descontoPct).toLocaleString('pt-BR')}% sobre o preço proposto.`}
        </p>
      )}
      <section className="card">
        <h2>Valor total: {formatarMoeda(p.valorTotal)}</h2>
        {p.parcelas.length > 0 && (
          <table className="tabela">
            <thead><tr><th>Pagamento</th><th>Vencimento</th><th className="num">Valor</th></tr></thead>
            <tbody>
              {p.parcelas.map((x, i) => (
                <tr key={i}><td>{x.descricao}</td><td>{formatarData(x.vencimento)}</td><td className="num">{formatarMoeda(x.valor)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {p.condicoes && (
        <section className="card">
          <h2>Condições gerais</h2>
          <Paragrafos texto={p.condicoes} />
        </section>
      )}
      <div className="prop-fecho">
        <p className="small muted">Proposta válida por {p.validadeDias} dias a partir da emissão.</p>
        <div className="prop-assinaturas">
          <Assinatura nome={nomeEmpresa} papel="Pela contratada" />
          <Assinatura nome={p.clienteNome ?? 'Cliente'} papel="Pelo cliente" />
        </div>
      </div>
      <Link className="btn btn-secundario nao-imprimir" to={`/com/propostas/${p.id}`} style={{ marginTop: 16 }}>Voltar à proposta</Link>
    </div>
  );
}
