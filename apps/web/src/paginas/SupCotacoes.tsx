import { combina, FiltroLista } from '../componentes/FiltroLista';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, formatarData, formatarDataHora, formatarDocumento, formatarMoeda, lerNumero, moedaCampo } from '../api';
import { CabecalhoDocumento } from '../componentes/Documento';
import { SeletorBusca } from '../componentes/SeletorBusca';
import { SeletorMultiplo } from '../componentes/SeletorMultiplo';
import { arquivoParaBase64 } from '../componentes/LeituraIa';
import {
  Assinatura,
  campoNumero,
  nomeFornecedor,
  numeroDoc,
  precoUn,
  qtd,
  Selo,
  SELO_COTACAO,
  SELO_PEDIDO,
  SELO_SOLICITACAO,
  useCadastrosCompra,
  type Cotacao,
  type CotacaoResumo,
  type FornecedorCotacao,
  type SolicitacaoResumo,
} from '../componentes/Suprimentos';
import { useSessao } from '../sessao';

const FILTROS = [
  { id: '', texto: 'Em andamento' },
  { id: 'concluida', texto: 'Concluídas' },
  { id: 'cancelada', texto: 'Canceladas' },
];

export function SupCotacoes() {
  const [params, setParams] = useSearchParams();
  const filtro = params.get('status') ?? '';
  const [recebida, setLista] = useState<CotacaoResumo[] | null>(null);
  const [busca, setBusca] = useState('');
  const [abertas, setAbertas] = useState<number>();
  const [erro, setErro] = useState('');
  useEffect(() => {
    setLista(null);
    api<{ cotacoes: CotacaoResumo[] }>(`/sup/cotacoes${filtro ? `?status=${filtro}` : ''}`)
      .then((r) => {
        const andando = r.cotacoes.filter((c) => c.status === 'aberta');
        setLista(filtro ? r.cotacoes : andando);
        if (!filtro) setAbertas(andando.length);
      })
      .catch((e) => setErro((e as Error).message));
  }, [filtro]);

  const lista = recebida && recebida.filter((c) => combina(busca, numeroDoc(c.numero), c.resumo, c.solicitacaoNumero ? numeroDoc(c.solicitacaoNumero) : null));

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Cotações e mapa</h1>
          <span className="muted">Peça preço a vários fornecedores, compare no mapa e gere os pedidos de quem venceu.</span>
        </div>
        <Link className="btn btn-primario" to="/sup/cotacoes/nova">Nova cotação</Link>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <FiltroLista opcoes={FILTROS.map((f) => (f.id === '' ? { ...f, n: abertas } : f))} valor={filtro} aoMudar={(id) => setParams(id ? { status: id } : {}, { replace: true })} busca={busca} aoBuscar={setBusca} placeholder="Buscar item ou número…" />
      <div className="card tabela-caixa">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : lista.length === 0 ? (
          <p className="muted">{busca ? 'Nada encontrado para essa busca.' : `Nenhuma cotação ${filtro ? 'nesta situação' : 'em andamento'}. Comece por uma solicitação ou por "Nova cotação".`}</p>
        ) : (
          <table className="tabela">
            <thead>
              <tr><th>Nº</th><th>Data</th><th>Itens</th><th>Respostas</th><th>Prazo</th><th>Situação</th></tr>
            </thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id}>
                  <td className="mono"><Link to={`/sup/cotacoes/${c.id}`}>{numeroDoc(c.numero)}</Link></td>
                  <td>{formatarData(c.data)}</td>
                  <td>
                    {c.resumo}
                    {c.solicitacaoNumero && <div className="small muted">Solicitação {numeroDoc(c.solicitacaoNumero)}</div>}
                  </td>
                  <td className="mono">{c.respostas} de {c.fornecedores}</td>
                  <td>{c.prazoResposta ? formatarData(c.prazoResposta) : '—'}</td>
                  <td>
                    <Selo s={SELO_COTACAO[c.status]} />
                    {c.pedidos > 0 && <div className="small muted">{c.pedidos} {c.pedidos === 1 ? 'pedido' : 'pedidos'}</div>}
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

// ---------- Nova cotação: escolher uma solicitação finalizada ----------
// A cotação nasce sempre de uma solicitação finalizada (fluxo: solicitação → cotação → pedido).
export function NovaCotacao() {
  const [lista, setLista] = useState<SolicitacaoResumo[] | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api<{ solicitacoes: SolicitacaoResumo[] }>('/sup/solicitacoes?status=finalizada')
      .then((r) => setLista(r.solicitacoes))
      .catch((e) => setErro((e as Error).message));
  }, []);

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <Link to="/sup/cotacoes" className="small">← Cotações</Link>
          <h1>Nova cotação</h1>
          <span className="muted">Escolha uma solicitação finalizada. Abra-a e use "Cotar com fornecedores".</span>
        </div>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <div className="card tabela-caixa">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : lista.length === 0 ? (
          <p className="muted">Nenhuma solicitação finalizada aguardando cotação. Finalize uma solicitação para cotá-la.</p>
        ) : (
          <table className="tabela">
            <thead>
              <tr><th>Solicitação</th><th>Obra</th><th>Itens</th><th>Finalizada em</th><th>Situação</th></tr>
            </thead>
            <tbody>
              {lista.map((s) => (
                <tr key={s.id}>
                  <td className="mono"><Link to={`/sup/solicitacoes/${s.id}`}>{numeroDoc(s.numero)}</Link></td>
                  <td>{s.obra ? `${s.obra.codigo} · ${s.obra.nome}` : '—'}</td>
                  <td>{s.resumo ?? `${s.itens} ${s.itens === 1 ? 'item' : 'itens'}`}</td>
                  <td>{s.finalizadaEm ? formatarDataHora(s.finalizadaEm) : '—'}</td>
                  <td><Selo s={SELO_SOLICITACAO[s.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

type RespostaLidaIa = {
  precos: { itemId: string; precoUnitario: number; descontoPercentual: number | null; unidade: string | null }[];
  descontoTotal: number | null;
  prazoEntregaDias: number | null;
  condicaoPagamento: string | null;
  frete: number | null;
  validade: string | null;
  observacao: string | null;
  duvidas: string[];
};

// Botão "Ler proposta": a IA lê o PDF ou a foto e preenche o formulário. Nada é salvo aqui.
function LeituraProposta({ cotacaoId, aoLer }: { cotacaoId: string; aoLer: (r: RespostaLidaIa) => void }) {
  const [disponivel, setDisponivel] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [duvidas, setDuvidas] = useState<string[]>([]);
  const [progresso, setProgresso] = useState('');

  useEffect(() => {
    api<{ ia: boolean }>('/sup/cotacoes/leitura-ia')
      .then((r) => setDisponivel(r.ia))
      .catch(() => setDisponivel(false));
  }, []);

  if (!disponivel) return null;

  // Aceita vários documentos de uma vez (ex.: uma cotação por insumo do mesmo fornecedor). Cada um é lido em
  // sequência e seus preços entram na mesma tabela; um documento com problema não perde os outros.
  async function aoEscolher(e: ChangeEvent<HTMLInputElement>) {
    const arquivos = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!arquivos.length) return;
    setErro('');
    setDuvidas([]);
    setOcupado(true);
    const falhas: string[] = [];
    const todasDuvidas: string[] = [];
    try {
      for (let n = 0; n < arquivos.length; n++) {
        const arquivo = arquivos[n];
        setProgresso(arquivos.length > 1 ? `Lendo ${n + 1} de ${arquivos.length}…` : '');
        if (arquivo.size > 10 * 1024 * 1024) {
          falhas.push(`${arquivo.name}: arquivo grande demais (máximo 10 MB).`);
          continue;
        }
        try {
          const base = await arquivoParaBase64(arquivo);
          const r = await api<RespostaLidaIa>(`/sup/cotacoes/${cotacaoId}/leitura-ia`, { corpo: { arquivo: base, tipo: arquivo.type } });
          aoLer(r);
          // Com vários documentos, "sem preço" de um é esperado (o item está em outro): só vale a dúvida de leitura.
          todasDuvidas.push(...(arquivos.length > 1 ? r.duvidas.filter((d) => !d.startsWith('Sem preço na proposta')) : r.duvidas));
        } catch (err) {
          falhas.push(`${arquivo.name}: ${(err as Error).message}`);
        }
      }
      setDuvidas(todasDuvidas);
      if (falhas.length) setErro(falhas.join(' '));
    } finally {
      setProgresso('');
      setOcupado(false);
    }
  }

  return (
    <div className="nao-imprimir" style={{ marginBottom: 12 }}>
      <label className="btn btn-secundario" style={{ cursor: ocupado ? 'wait' : 'pointer' }}>
        {ocupado ? progresso || 'Lendo a proposta…' : 'Ler proposta (PDF ou foto)'}
        <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={aoEscolher} disabled={ocupado} multiple hidden />
      </label>
      <span className="small muted" style={{ marginLeft: 10 }}>Pode escolher vários documentos do mesmo fornecedor de uma vez. Os preços lidos entram na tabela para você conferir antes de salvar.</span>
      {erro && <div className="alerta alerta-erro" role="alert" style={{ marginTop: 8 }}>{erro}</div>}
      {duvidas.length > 0 && (
        <div className="alerta" role="status" style={{ marginTop: 8 }}>
          Confira com atenção: {duvidas.join('. ')}.
        </div>
      )}
    </div>
  );
}

// ---------- Lançar a resposta de um fornecedor ----------
function FormResposta({ cotacao, f, aoSalvar, aoFechar }: { cotacao: Cotacao; f: FornecedorCotacao; aoSalvar: (c: Cotacao) => void; aoFechar: () => void }) {
  // Preço e unidade como o fornecedor cotou. Se foi outra unidade, o preço da cotação é a conversão para a unidade do pedido.
  const [precos, setPrecos] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      cotacao.itens.map((i) => {
        const o = i.ofertas.find((x) => x.cotacaoFornecedorId === f.id);
        return [i.id, campoNumero(o ? (o.unidadeCotada ? o.precoCotado : o.precoUnitario) ?? null : null, 4)];
      }),
    ),
  );
  const [unidades, setUnidades] = useState<Record<string, string>>(() =>
    Object.fromEntries(cotacao.itens.map((i) => [i.id, i.ofertas.find((x) => x.cotacaoFornecedorId === f.id)?.unidadeCotada ?? i.unidade])),
  );
  // Preço do item na unidade do pedido, ao vivo: preço × kg da unidade do pedido ÷ kg da unidade cotada.
  // 'sem-fator' quando o insumo não tem o kg da unidade cotada (ou não está orçado em Kg).
  const precoNoPedido = (i: Cotacao['itens'][number], valor: number | null): number | null | 'sem-fator' => {
    if (valor === null) return null;
    const cotada = (unidades[i.id] ?? i.unidade).toLowerCase();
    if (cotada === i.unidade.toLowerCase()) return valor;
    const de = i.fatoresKg?.[cotada];
    const para = i.fatoresKg?.[i.unidade.toLowerCase()];
    if (!i.orcamentoKg || !de || !para) return 'sem-fator';
    return (valor * para) / de;
  };
  // Unidades em que o fornecedor pode cotar: a do pedido e as de massa (kg e t).
  const opcoesUnidade = (unidadePedido: string) => {
    const lista = [unidadePedido, 'kg', 't'];
    return lista.filter((u, n) => lista.findIndex((x) => x.toLowerCase() === u.toLowerCase()) === n);
  };
  const [d, setD] = useState({
    prazo: f.prazoEntregaDias === null ? '' : String(f.prazoEntregaDias),
    condicao: f.condicaoPagamento ?? '',
    frete: f.frete ? moedaCampo(f.frete) : '',
    desconto: f.desconto ? moedaCampo(f.desconto) : '',
    validade: f.validade ?? '',
    observacao: f.observacao ?? '',
  });
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  // Totalizador da proposta: itens convertidos, desconto e frete (o desconto é em reais sobre o total dos itens).
  const totalDosItens = (() => {
    let subtotal = 0;
    let semFator = 0;
    for (const i of cotacao.itens) {
      const r = precoNoPedido(i, lerNumero(precos[i.id] ?? ''));
      if (r === 'sem-fator') semFator++;
      else if (typeof r === 'number') subtotal += r * i.quantidade;
    }
    const desconto = lerNumero(d.desconto) ?? 0;
    const frete = lerNumero(d.frete) ?? 0;
    return { subtotal, desconto, frete, total: subtotal - desconto + frete, semFator };
  })();

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    try {
      const lista = cotacao.itens.map((i) => {
        const t = (precos[i.id] ?? '').trim();
        const v = t ? lerNumero(t) : null;
        if (t && (v === null || v < 0)) throw new Error(`${i.descricao}: preço inválido.`);
        const unidade = unidades[i.id] ?? i.unidade;
        return { itemId: i.id, precoUnitario: v, unidade: unidade.toLowerCase() === i.unidade.toLowerCase() ? null : unidade };
      });
      setOcupado(true);
      const r = await api<{ cotacao: Cotacao }>(`/sup/cotacoes/${cotacao.id}/respostas/${f.id}`, {
        metodo: 'PUT',
        corpo: {
          prazoEntregaDias: d.prazo.trim() ? Math.round(Number(d.prazo)) : null,
          condicaoPagamento: d.condicao || null,
          frete: lerNumero(d.frete) ?? 0,
          desconto: lerNumero(d.desconto) ?? 0,
          validade: d.validade || null,
          observacao: d.observacao || null,
          precos: lista,
        },
      });
      aoSalvar(r.cotacao);
    } catch (err) {
      setErro((err as Error).message);
      setOcupado(false);
    }
  }

  return (
    <form className="card form nao-imprimir" onSubmit={salvar}>
      <h2>Preços de {f.nome}</h2>
      <span className="small muted">Preço por unidade de cada item. Deixe em branco o que o fornecedor não cotou.</span>
      <LeituraProposta
        cotacaoId={cotacao.id}
        aoLer={(r) => {
          // O preço entra líquido do desconto por item. A unidade impressa vai para o seletor quando for conhecida
          // (tonelada, kg ou a do pedido); a unidade desconhecida fica a do pedido e a dúvida aparece na leitura.
          const mapaUnidade = (impressa: string | null, doPedido: string): string => {
            if (!impressa) return doPedido;
            const u = impressa.trim().toLowerCase();
            if (['to', 'ton', 'tonelada', 'toneladas', 't'].includes(u)) return 't';
            if (u === 'kg') return 'kg';
            return doPedido;
          };
          setPrecos((atual) => {
            const proximo = { ...atual };
            for (const p of r.precos) {
              const liquido = Math.round(p.precoUnitario * (1 - (p.descontoPercentual ?? 0) / 100) * 10000) / 10000;
              proximo[p.itemId] = campoNumero(liquido, 4);
            }
            return proximo;
          });
          setUnidades((atual) => {
            const proximo = { ...atual };
            for (const p of r.precos) {
              const item = cotacao.itens.find((x) => x.id === p.itemId);
              if (item) proximo[p.itemId] = mapaUnidade(p.unidade, item.unidade);
            }
            return proximo;
          });
          setD((atual) => ({
            prazo: r.prazoEntregaDias === null ? atual.prazo : String(r.prazoEntregaDias),
            condicao: r.condicaoPagamento ?? atual.condicao,
            frete: r.frete === null ? atual.frete : moedaCampo(r.frete),
            desconto: r.descontoTotal === null ? atual.desconto : moedaCampo(r.descontoTotal),
            validade: r.validade ?? atual.validade,
            observacao: r.observacao ?? atual.observacao,
          }));
        }}
      />
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <table className="tabela">
        <thead>
          <tr><th>Item</th><th style={{ textAlign: 'right' }}>Quantidade</th><th>Preço unitário (R$)</th><th style={{ textAlign: 'right' }}>Total</th></tr>
        </thead>
        <tbody>
          {cotacao.itens.map((i) => {
            const v = lerNumero(precos[i.id] ?? '');
            const r = precoNoPedido(i, v);
            const mudou = (unidades[i.id] ?? i.unidade).toLowerCase() !== i.unidade.toLowerCase();
            return (
              <tr key={i.id}>
                <td>{i.descricao}</td>
                <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.quantidade, i.unidade)}</td>
                <td>
                  <input aria-label={`Preço de ${i.descricao}`} className="mono" inputMode="decimal" style={{ maxWidth: 140 }} value={precos[i.id] ?? ''} onChange={(e) => setPrecos({ ...precos, [i.id]: e.target.value })} />
                  <span className="small muted"> / </span>
                  <select aria-label={`Unidade cotada de ${i.descricao}`} value={unidades[i.id] ?? i.unidade} onChange={(e) => setUnidades({ ...unidades, [i.id]: e.target.value })} style={{ maxWidth: 90 }}>
                    {opcoesUnidade(i.unidade).map((u) => <option key={u} value={u}>{u === 'm3' ? 'm³' : u}</option>)}
                  </select>
                  {mudou && r === 'sem-fator' && (
                    <span className="small" style={{ display: 'block', color: 'var(--status-danger-ink)' }}>
                      Falta o cadastro de {unidades[i.id]} no insumo (quantos kg cabem em 1 {unidades[i.id]}).
                    </span>
                  )}
                  {mudou && typeof r === 'number' && (
                    <span className="small muted" style={{ display: 'block' }}>= {formatarMoeda(r)} / {i.unidade}</span>
                  )}
                </td>
                <td className="mono" style={{ textAlign: 'right' }}>{typeof r === 'number' ? formatarMoeda(r * i.quantidade) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr><td colSpan={3} style={{ textAlign: 'right' }}>Itens</td><td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(totalDosItens.subtotal)}</td></tr>
          <tr><td colSpan={3} style={{ textAlign: 'right' }}>Desconto</td><td className="mono" style={{ textAlign: 'right' }}>− {formatarMoeda(totalDosItens.desconto)}</td></tr>
          <tr><td colSpan={3} style={{ textAlign: 'right' }}>Frete</td><td className="mono" style={{ textAlign: 'right' }}>+ {formatarMoeda(totalDosItens.frete)}</td></tr>
          <tr><td colSpan={3} style={{ textAlign: 'right', fontWeight: 700 }}>Total da proposta</td><td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>{formatarMoeda(totalDosItens.total)}</td></tr>
        </tfoot>
      </table>
      {totalDosItens.semFator > 0 && (
        <p className="small" style={{ color: 'var(--status-danger-ink)' }}>
          {totalDosItens.semFator} item(ns) sem cadastro de conversão: eles ficam fora do total até o cadastro ser feito.
        </p>
      )}
      <div className="campos">
        <div className="campo">
          <label htmlFor="r-prazo">Prazo de entrega (dias)</label>
          <input id="r-prazo" inputMode="numeric" value={d.prazo} onChange={(e) => setD({ ...d, prazo: e.target.value.replace(/\D/g, '') })} />
        </div>
        <div className="campo">
          <label htmlFor="r-cond">Condição de pagamento</label>
          <input id="r-cond" maxLength={120} value={d.condicao} onChange={(e) => setD({ ...d, condicao: e.target.value })} placeholder="Ex.: 28 dias boleto" />
        </div>
        <div className="campo">
          <label htmlFor="r-frete">Frete (R$)</label>
          <input id="r-frete" className="mono" inputMode="decimal" value={d.frete} onChange={(e) => setD({ ...d, frete: e.target.value })} placeholder="0,00 = CIF" />
        </div>
        <div className="campo">
          <label htmlFor="r-desc">Desconto sobre o total dos itens (R$)</label>
          <input id="r-desc" className="mono" inputMode="decimal" value={d.desconto} onChange={(e) => setD({ ...d, desconto: e.target.value })} placeholder="0,00 = sem desconto" />
          <span className="ajuda">Use quando a proposta dá desconto sobre o valor dos itens. Os preços unitários continuam brutos.</span>
        </div>
        <div className="campo">
          <label htmlFor="r-val">Validade da proposta</label>
          <input id="r-val" type="date" value={d.validade} onChange={(e) => setD({ ...d, validade: e.target.value })} />
        </div>
      </div>
      <div className="campo">
        <label htmlFor="r-obs">Observação</label>
        <input id="r-obs" maxLength={300} value={d.observacao} onChange={(e) => setD({ ...d, observacao: e.target.value })} />
      </div>
      <div className="acoes">
        <button className="btn btn-primario" type="submit" disabled={ocupado}>Salvar preços</button>
        <button className="btn btn-secundario" type="button" onClick={aoFechar}>Fechar</button>
      </div>
    </form>
  );
}

// ---------- Documento: pedido de cotação para o fornecedor ----------
/**
 * Quadro de referência orçamentária da cotação: para cada item ligado à obra, o que foi orçado, o saldo e o preço da planilha,
 * ao lado do menor preço cotado. Serve de orientação na hora de escolher; não bloqueia nada.
 */
function QuadroReferencias({ c }: { c: Cotacao }) {
  const linhas = c.itens.filter((i) => i.referencia);
  if (linhas.length === 0) return null;
  const linhasCalculadas = linhas.map((i) => {
    const r = i.referencia!;
    const menor = i.ofertas.find((o) => o.cotacaoFornecedorId === i.menorPrecoId) ?? null;
    // Só compara quando a planilha e a cotação usam a mesma unidade; senão a diferença não faz sentido.
    const mesmaUnidade = !r.unidade || r.unidade === i.unidade;
    const dif = menor && r.precoUnitario && mesmaUnidade ? ((menor.precoUnitario - r.precoUnitario) / r.precoUnitario) * 100 : null;
    const usado = Math.round((r.orcado.quantidade - r.saldo.quantidade) * 1000) / 1000;
    const acimaSaldo = i.quantidade > r.saldo.quantidade + 0.0005;
    return { i, r, menor, dif, usado, acimaSaldo, mesmaUnidade };
  });
  const totalReferencia = linhasCalculadas.reduce((s, l) => s + (l.r.precoUnitario && l.mesmaUnidade ? l.r.precoUnitario * l.i.quantidade : 0), 0);
  const totalMenor = linhasCalculadas.reduce((s, l) => s + (l.menor && l.r.precoUnitario && l.mesmaUnidade ? l.menor.precoUnitario * l.i.quantidade : 0), 0);
  const totalReferenciaComOferta = linhasCalculadas.reduce((s, l) => s + (l.menor && l.r.precoUnitario && l.mesmaUnidade ? l.r.precoUnitario * l.i.quantidade : 0), 0);
  const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  return (
    <div className="card tabela-caixa">
      <h2>Referência orçamentária</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        Orientação para escolher: o que a planilha da obra orçou para cada item, o que já foi usado em outros pedidos e contratos, e o preço da planilha ao lado do menor preço cotado. O saldo não conta esta cotação.
      </p>
      <table className="tabela tabela-compacta">
        <thead>
          <tr>
            <th>Item</th>
            <th style={{ textAlign: 'right' }}>Nesta cotação</th>
            <th style={{ textAlign: 'right' }}>Orçado</th>
            <th style={{ textAlign: 'right' }}>Já usado</th>
            <th style={{ textAlign: 'right' }}>Saldo</th>
            <th style={{ textAlign: 'right' }}>Preço da planilha</th>
            <th style={{ textAlign: 'right' }}>Menor preço cotado</th>
            <th style={{ textAlign: 'right' }}>Diferença</th>
          </tr>
        </thead>
        <tbody>
          {linhasCalculadas.map(({ i, r, menor, dif, usado, acimaSaldo, mesmaUnidade }) => (
            <tr key={i.id}>
              <td>
                {i.descricao}
                <div className="small muted">
                  {i.eapCodigo ? `${i.eapCodigo} · ` : ''}
                  {r.natureza === 'servico' ? 'serviço' : 'insumo'}
                  {r.ultimaCompra ? ` · última compra em ${formatarData(r.ultimaCompra.data)} a ${precoUn(r.ultimaCompra.precoUnitario)}` : ''}
                </div>
                {!mesmaUnidade && <div className="small tom-aviso">Planilha em {r.unidade}, cotação em {i.unidade}: sem comparação de preço.</div>}
              </td>
              <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.quantidade, i.unidade)}</td>
              <td className="mono" style={{ textAlign: 'right' }}>
                {r.orcado.quantidade > 0 ? qtd(r.orcado.quantidade, r.unidade ?? i.unidade) : <span className="tom-aviso">sem orçamento</span>}
                {r.orcado.quantidade > 0 && <div className="small muted">{formatarMoeda(r.orcado.valor)}</div>}
              </td>
              <td className="mono" style={{ textAlign: 'right' }}>{qtd(usado, r.unidade ?? i.unidade)}</td>
              <td className={`mono ${acimaSaldo ? 'tom-aviso' : ''}`} style={{ textAlign: 'right', fontWeight: 700 }}>
                {qtd(r.saldo.quantidade, r.unidade ?? i.unidade)}
                {acimaSaldo && <div className="small">cotação passa do saldo</div>}
              </td>
              <td className="mono" style={{ textAlign: 'right' }}>{r.precoUnitario === null ? '—' : precoUn(r.precoUnitario)}</td>
              <td className="mono" style={{ textAlign: 'right' }}>{menor ? precoUn(menor.precoUnitario) : <span className="muted">sem preço</span>}</td>
              <td className={`mono ${dif !== null && dif > 0 ? 'tom-aviso' : ''}`} style={{ textAlign: 'right' }}>
                {dif === null ? '—' : pct(dif)}
                {dif !== null && <div className="small">{dif > 0 ? 'acima da planilha' : dif < 0 ? 'abaixo da planilha' : 'igual'}</div>}
              </td>
            </tr>
          ))}
        </tbody>
        {totalMenor > 0 && (
          <tfoot>
            <tr>
              <td colSpan={5} className="forte">Itens com preço cotado: planilha × menor preço</td>
              <td className="mono forte" style={{ textAlign: 'right' }}>{formatarMoeda(totalReferenciaComOferta)}</td>
              <td className="mono forte" style={{ textAlign: 'right' }}>{formatarMoeda(totalMenor)}</td>
              <td className={`mono forte ${totalMenor > totalReferenciaComOferta ? 'tom-aviso' : ''}`} style={{ textAlign: 'right' }}>{totalReferenciaComOferta > 0 ? pct(((totalMenor - totalReferenciaComOferta) / totalReferenciaComOferta) * 100) : '—'}</td>
            </tr>
          </tfoot>
        )}
      </table>
      {totalReferencia === 0 && <p className="small muted" style={{ marginBottom: 0 }}>Os itens desta cotação não têm preço na planilha da obra.</p>}
    </div>
  );
}

function PedidoDeCotacao({ c, f, aoVoltar }: { c: Cotacao; f: FornecedorCotacao; aoVoltar: () => void }) {
  const { empresa, usuario } = useSessao();
  return (
    <>
      <div className="nao-imprimir acoes">
        <button className="btn btn-link" type="button" onClick={aoVoltar}>← Voltar ao mapa</button>
      </div>
      <CabecalhoDocumento
        modulo="Suprimentos"
        titulo={`Pedido de cotação nº ${numeroDoc(c.numero)}`}
        folha
        retrato
        folhaTipo="Pedido de cotação"
        folhaNumero={`nº ${numeroDoc(c.numero)}`}
        folhaTitulo="Pedido de cotação"
        descricao={`Solicitamos proposta para os itens abaixo${c.prazoResposta ? `, com resposta até ${formatarData(c.prazoResposta)}` : ''}.`}
        filtros={[`Data: ${formatarData(c.data)}`]}
      />
      <div className="card doc-partes">
        <div>
          <span className="rotulo">Fornecedor</span>
          <strong>{f.razaoSocial}</strong>
          {f.documento && <span>CNPJ/CPF {formatarDocumento(f.documento)}</span>}
          {(f.telefone || f.email) && <span>{[f.telefone, f.email].filter(Boolean).join(' · ')}</span>}
          {f.cidade && <span>{f.cidade}</span>}
        </div>
        <div>
          <span className="rotulo">Comprador</span>
          <strong>{empresa?.razaoSocial}</strong>
          {empresa?.cnpj && <span>CNPJ {formatarDocumento(empresa.cnpj)}</span>}
          {(empresa?.telefone || empresa?.email) && <span>{[empresa?.telefone, empresa?.email].filter(Boolean).join(' · ')}</span>}
          <span>Contato: {usuario?.nome}</span>
        </div>
      </div>
      <div className="card tabela-caixa">
        <table className="tabela">
          <thead>
            <tr>
              <th>#</th><th>Item</th><th style={{ textAlign: 'right' }}>Quantidade</th><th style={{ width: '18%' }}>Preço unitário</th><th style={{ width: '18%' }}>Total</th>
            </tr>
          </thead>
          <tbody>
            {c.itens.map((i, n) => (
              <tr key={i.id}>
                <td className="mono">{n + 1}</td>
                <td>{i.descricao}</td>
                <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.quantidade, i.unidade)}</td>
                <td className="campo-branco" />
                <td className="campo-branco" />
              </tr>
            ))}
          </tbody>
        </table>
        <div className="doc-condicoes">
          <span>Frete: ______________________</span>
          <span>Prazo de entrega: ______ dias</span>
          <span>Condição de pagamento: ______________________</span>
          <span>Validade da proposta: ____/____/______</span>
        </div>
        {c.observacao && <p className="small"><b>Observação:</b> {c.observacao}</p>}
      </div>
      <div className="assinaturas">
        <Assinatura nome={f.razaoSocial} papel="Fornecedor (carimbo e assinatura)" />
        <Assinatura nome={usuario?.nome ?? ''} papel={`Compras · ${empresa?.nomeFantasia || empresa?.razaoSocial || ''}`} />
      </div>
    </>
  );
}

// ---------- Detalhe: mapa de cotação ----------
export function CotacaoDetalhe() {
  const { id } = useParams();
  const navegar = useNavigate();
  const { fornecedores: todos } = useCadastrosCompra();
  const { usuario } = useSessao();
  const [c, setC] = useState<Cotacao | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [resposta, setResposta] = useState<string | null>(null);
  // O formulário de preços abre logo abaixo da tabela de fornecedores; a tela rola até ele.
  const respostaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (resposta) respostaRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [resposta]);
  const [documento, setDocumento] = useState<string | null>(null);
  const [convidar, setConvidar] = useState<string[] | null>(null);
  const [escolhas, setEscolhas] = useState<Record<string, { vencedorId: string | null; justificativa: string }>>({});
  const [justGeral, setJustGeral] = useState('');
  // Fornecedores que entram no menor preço (null = todos os da cotação).
  const [selMenor, setSelMenor] = useState<string[] | null>(null);
  const [fornecedorUnico, setFornecedorUnico] = useState('');

  const aplicar = useCallback((n: Cotacao) => {
    setC(n);
    setEscolhas(Object.fromEntries(n.itens.map((i) => [i.id, { vencedorId: i.vencedorId, justificativa: i.justificativa ?? '' }])));
    setJustGeral(n.justificativa ?? '');
  }, []);
  useEffect(() => {
    api<{ cotacao: Cotacao }>(`/sup/cotacoes/${id}`).then((r) => aplicar(r.cotacao)).catch((e) => setErro((e as Error).message));
  }, [id, aplicar]);

  async function executar(fn: () => Promise<{ cotacao: Cotacao }>, msg: string) {
    setErro('');
    setAviso('');
    setOcupado(true);
    try {
      aplicar((await fn()).cotacao);
      setAviso(msg);
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }

  const alterado = useMemo(
    () => !!c && c.itens.some((i) => (escolhas[i.id]?.vencedorId ?? null) !== i.vencedorId || (escolhas[i.id]?.justificativa ?? '') !== (i.justificativa ?? '')) || (!!c && justGeral !== (c.justificativa ?? '')),
    [c, escolhas, justGeral],
  );

  if (!c) return erro ? <div className="alerta alerta-erro">{erro}</div> : <p className="muted">Carregando…</p>;
  const aberta = c.status === 'aberta';
  const doc = documento ? c.fornecedores.find((f) => f.id === documento) : null;
  if (doc) return <PedidoDeCotacao c={c} f={doc} aoVoltar={() => setDocumento(null)} />;
  const emResposta = resposta ? c.fornecedores.find((f) => f.id === resposta) : null;
  const efetivoMenor = selMenor ?? c.fornecedores.map((f) => f.id);

  const salvarEscolhas = () =>
    executar(
      () =>
        api(`/sup/cotacoes/${c.id}/vencedores`, {
          metodo: 'PUT',
          corpo: { itens: c.itens.map((i) => ({ itemId: i.id, vencedorId: escolhas[i.id]?.vencedorId ?? null, justificativa: escolhas[i.id]?.justificativa || null })), justificativa: justGeral || null },
        }),
      'Escolha salva.',
    );

  async function concluir() {
    if (!c) return;
    setErro('');
    setOcupado(true);
    try {
      if (alterado)
        await api(`/sup/cotacoes/${c.id}/vencedores`, {
          metodo: 'PUT',
          corpo: { itens: c.itens.map((i) => ({ itemId: i.id, vencedorId: escolhas[i.id]?.vencedorId ?? null, justificativa: escolhas[i.id]?.justificativa || null })), justificativa: justGeral || null },
        });
      const r = await api<{ cotacao: Cotacao; pedidos: { id: string; numero: number }[]; contratos: { id: string; numero: number }[] }>(`/sup/cotacoes/${c.id}/concluir`, { metodo: 'POST' });
      aplicar(r.cotacao);
      if (r.contratos.length === 1) navegar(`/sup/contratos/${r.contratos[0].id}`, { state: { aviso: `Contrato nº ${numeroDoc(r.contratos[0].numero)} gerado em rascunho. Confira, envie para aprovação e depois lance as medições dos serviços.` } });
      else if (r.contratos.length > 1) setAviso(`${r.contratos.length} contratos gerados em rascunho (um por fornecedor vencedor). Abra cada um, confira e envie para aprovação.`);
      else if (r.pedidos.length === 1) navegar(`/sup/pedidos/${r.pedidos[0].id}`, { state: { aviso: `Pedido nº ${numeroDoc(r.pedidos[0].numero)} gerado. Confira e envie para aprovação.` } });
      else if (r.pedidos.length > 1) setAviso(`${r.pedidos.length} pedidos gerados (um por fornecedor). Abra cada um, confira e envie para aprovação.`);
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }

  const valorEscolha = (itemId: string) => {
    const i = c.itens.find((x) => x.id === itemId)!;
    const v = escolhas[itemId]?.vencedorId;
    return i.ofertas.find((o) => o.cotacaoFornecedorId === v) ?? null;
  };

  return (
    <>
      <div className="nao-imprimir">
        <Link to="/sup/cotacoes" className="small">← Cotações</Link>
      </div>
      <CabecalhoDocumento
        modulo="Suprimentos"
        titulo={`Mapa de cotação nº ${numeroDoc(c.numero)}`}
        folha
        folhaTipo="Mapa de cotação"
        folhaNumero={`nº ${numeroDoc(c.numero)}`}
        folhaTitulo="Mapa de cotação"
        descricao="Preços de cada fornecedor lado a lado. Em destaque, o menor preço de cada item; marcado, o fornecedor escolhido."
        filtros={[
          `Data: ${formatarData(c.data)}`,
          c.solicitacaoNumero ? `Solicitação ${numeroDoc(c.solicitacaoNumero)}` : '',
          c.prazoResposta ? `Resposta até ${formatarData(c.prazoResposta)}` : '',
          `Situação: ${SELO_COTACAO[c.status].texto}`,
        ]}
      />
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}

      <div className="grade">
        <div className="card indicador">
          <span className="rotulo-ind">Total escolhido</span>
          <span className="valor-ind mono">{formatarMoeda(c.resumo.totalEscolhido)}</span>
          <span className="small muted">{c.resumo.itensComVencedor} de {c.resumo.itens} itens{c.resumo.freteEscolhido ? ` · frete ${formatarMoeda(c.resumo.freteEscolhido)}` : ''}</span>
        </div>
        <div className="card indicador">
          <span className="rotulo-ind">Economia sobre o maior preço</span>
          <span className="valor-ind mono">{formatarMoeda(c.resumo.economiaMaior)}</span>
          <span className="small muted">sobre a média: {formatarMoeda(c.resumo.economiaMedia)}</span>
        </div>
        <div className="card indicador">
          <span className="rotulo-ind">Fora do menor preço</span>
          <span className="valor-ind mono">{c.resumo.itensForaDoMenor}</span>
          <span className="small muted">{c.resumo.itensForaDoMenor ? 'itens com justificativa' : 'todos pelo menor preço'}</span>
        </div>
        <div className="card indicador">
          <span className="rotulo-ind">Tudo num fornecedor só</span>
          <span className="valor-ind mono">{c.resumo.melhorFornecedorCompleto ? formatarMoeda(c.resumo.melhorFornecedorCompleto.total) : '—'}</span>
          <span className="small muted">{c.resumo.melhorFornecedorCompleto?.nome ?? 'ninguém cotou todos os itens'}</span>
        </div>
      </div>

      <div className="card tabela-caixa">
        <div className="cartao-topo">
          <h2>Fornecedores</h2>
          {aberta && !convidar && (
            <button className="btn btn-link nao-imprimir" type="button" onClick={() => { setConvidar(c.fornecedores.map((f) => f.fornecedorId)); }}>Incluir ou tirar fornecedores</button>
          )}
        </div>
        {convidar ? (
          <div className="form nao-imprimir">
            <SeletorMultiplo
              id="busca-convite"
              label="Fornecedores convidados"
              opcoes={todos.map((f) => ({ id: f.id, rotulo: nomeFornecedor(f), busca: nomeFornecedor(f) }))}
              selecionados={convidar}
              onChange={setConvidar}
              max={10}
              placeholder="Digite o nome do fornecedor"
              vazio="Digite acima para buscar e clique para incluir."
            />
            <div className="acoes">
              <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => { executar(() => api(`/sup/cotacoes/${c.id}/fornecedores`, { metodo: 'PUT', corpo: { fornecedorIds: convidar } }), 'Fornecedores atualizados.'); setConvidar(null); }}>
                Salvar
              </button>
              <button className="btn btn-secundario" type="button" onClick={() => setConvidar(null)}>Voltar</button>
            </div>
          </div>
        ) : c.fornecedores.length === 0 ? (
          <p className="muted">Nenhum fornecedor convidado ainda.</p>
        ) : (
          <table className="tabela">
            <thead>
              <tr><th>Fornecedor</th><th>Itens cotados</th><th>Prazo</th><th>Pagamento</th><th style={{ textAlign: 'right' }}>Frete</th><th style={{ textAlign: 'right' }}>Total cotado</th><th className="nao-imprimir"><span style={{ position: 'absolute', left: -9999 }}>Ações</span></th></tr>
            </thead>
            <tbody>
              {c.fornecedores.map((f) => (
                <tr key={f.id}>
                  <td>
                    {f.nome}
                    {f.validade && <div className="small muted">proposta válida até {formatarData(f.validade)}</div>}
                    {f.observacao && <div className="small muted">{f.observacao}</div>}
                  </td>
                  <td className={f.itensCotados === 0 ? 'tom-aviso' : ''}>{f.itensCotados === 0 ? 'sem resposta' : `${f.itensCotados} de ${c.itens.length}`}</td>
                  <td>{f.prazoEntregaDias === null ? '—' : `${f.prazoEntregaDias} ${f.prazoEntregaDias === 1 ? 'dia' : 'dias'}`}</td>
                  <td className="small">{f.condicaoPagamento ?? '—'}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>
                    {f.frete ? formatarMoeda(f.frete) : 'CIF'}
                    {f.desconto > 0 && <div className="small muted">desconto −{formatarMoeda(f.desconto)}</div>}
                  </td>
                  <td className="mono" style={{ textAlign: 'right' }}>{f.itensCotados ? formatarMoeda(f.total) : '—'}</td>
                  <td className="nao-imprimir">
                    <div className="acoes" style={{ margin: 0, flexWrap: 'wrap' }}>
                      {aberta && <button className="btn btn-primario" type="button" onClick={() => setResposta(f.id)}>Lançar preços</button>}
                      <button className="btn btn-secundario" type="button" onClick={() => setDocumento(f.id)}>Pedido de cotação</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {emResposta && (
        <div ref={respostaRef}>
          <FormResposta cotacao={c} f={emResposta} aoFechar={() => setResposta(null)} aoSalvar={(n) => { aplicar(n); setResposta(null); setAviso(`Preços de ${emResposta.nome} salvos.`); }} />
        </div>
      )}

      <div className="card tabela-caixa">
        <h2>Mapa de preços</h2>
        {c.fornecedores.length === 0 ? (
          <p className="muted">Convide fornecedores e lance os preços para montar o mapa.</p>
        ) : (
          <table className="tabela tabela-compacta mapa-cotacao">
            <thead>
              <tr>
                <th>Item</th>
                <th style={{ textAlign: 'right' }}>Qtd.</th>
                {c.fornecedores.map((f) => <th key={f.id} style={{ textAlign: 'right' }}>{f.nome}</th>)}
                <th style={{ textAlign: 'right' }}>Escolhido</th>
                <th style={{ textAlign: 'right' }}>Economia*</th>
              </tr>
            </thead>
            <tbody>
              {c.itens.map((i) => {
                const esc = escolhas[i.id]?.vencedorId ?? null;
                const oferta = valorEscolha(i.id);
                const menor = i.ofertas.find((o) => o.cotacaoFornecedorId === i.menorPrecoId);
                const fora = !!oferta && !!menor && oferta.precoUnitario > menor.precoUnitario;
                const maior = i.ofertas.reduce((m, o) => Math.max(m, o.precoUnitario), 0);
                return (
                  <tr key={i.id}>
                    <td>
                      {i.descricao}
                      {fora && (
                        aberta ? (
                          <input
                            className="nao-imprimir"
                            aria-label={`Justificativa de ${i.descricao}`}
                            placeholder="Justificativa (obrigatória fora do menor preço)"
                            maxLength={300}
                            value={escolhas[i.id]?.justificativa ?? ''}
                            onChange={(e) => setEscolhas({ ...escolhas, [i.id]: { vencedorId: esc, justificativa: e.target.value } })}
                            style={{ display: 'block', width: '100%', marginTop: 4 }}
                          />
                        ) : null
                      )}
                      {fora && i.justificativa && <div className="small tom-aviso">Justificativa: {i.justificativa}</div>}
                    </td>
                    <td className="mono" style={{ textAlign: 'right' }}>{qtd(i.quantidade, i.unidade)}</td>
                    {c.fornecedores.map((f) => {
                      const o = i.ofertas.find((x) => x.cotacaoFornecedorId === f.id);
                      const ehMenor = i.menorPrecoId === f.id;
                      const ehEscolhido = esc === f.id;
                      return (
                        <td key={f.id} className={`mono celula-mapa ${ehMenor ? 'menor' : ''} ${ehEscolhido ? 'escolhido' : ''}`} style={{ textAlign: 'right' }}>
                          {o ? (
                            <label className="opcao-mapa">
                              {aberta && (
                                <input
                                  type="radio"
                                  className="nao-imprimir"
                                  name={`venc-${i.id}`}
                                  checked={ehEscolhido}
                                  onChange={() => setEscolhas({ ...escolhas, [i.id]: { vencedorId: f.id, justificativa: escolhas[i.id]?.justificativa ?? '' } })}
                                />
                              )}
                              <span>
                                {precoUn(o.precoUnitario)}
                                <span className="small muted" style={{ display: 'block' }}>{formatarMoeda(o.total)}</span>
                              </span>
                            </label>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="mono" style={{ textAlign: 'right' }}>{oferta ? formatarMoeda(oferta.total) : '—'}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{oferta && i.ofertas.length > 1 ? formatarMoeda((maior - oferta.precoUnitario) * i.quantidade) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2} className="forte">Total cotado (com frete)</td>
                {c.fornecedores.map((f) => (
                  <td key={f.id} className="mono forte" style={{ textAlign: 'right' }}>
                    {f.itensCotados ? formatarMoeda(f.total) : '—'}
                    {f.itensCotados > 0 && !f.completo && <span className="small muted" style={{ display: 'block' }}>parcial</span>}
                  </td>
                ))}
                <td className="mono forte" style={{ textAlign: 'right' }}>{formatarMoeda(c.resumo.totalEscolhido)}</td>
                <td className="mono forte" style={{ textAlign: 'right' }}>{formatarMoeda(c.resumo.economiaMaior)}</td>
              </tr>
            </tfoot>
          </table>
        )}
        <p className="small muted" style={{ marginBottom: 0 }}>* Economia: diferença entre o maior preço cotado e o escolhido, vezes a quantidade.</p>
        {aberta ? (
          <div className="campo nao-imprimir" style={{ marginTop: 12 }}>
            <label htmlFor="just-geral">Justificativa geral da escolha (opcional)</label>
            <textarea id="just-geral" rows={2} maxLength={1000} value={justGeral} onChange={(e) => setJustGeral(e.target.value)} />
          </div>
        ) : (
          c.justificativa && <p className="small"><b>Justificativa:</b> {c.justificativa}</p>
        )}
      </div>

      <QuadroReferencias c={c} />

      {aberta && (
        <div className="card nao-imprimir">
          <h2>Definir a compra</h2>
          <p className="small muted" style={{ marginTop: 0 }}>
            Escolha a forma de decidir. Se a escolha fugir do menor preço, escreva a justificativa geral abaixo da tabela.
          </p>
          <div className="campo">
            <span className="rotulo">Menor preço só entre estes fornecedores</span>
            <div className="lista-marcar">
              {c.fornecedores.map((f) => (
                <label key={f.id} className="marcar">
                  <input
                    type="checkbox"
                    checked={efetivoMenor.includes(f.id)}
                    onChange={(e) => setSelMenor(e.target.checked ? [...efetivoMenor, f.id] : efetivoMenor.filter((x) => x !== f.id))}
                  />
                  <span>{f.nome}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="acoes">
            <button
              className="btn btn-primario"
              type="button"
              disabled={ocupado || efetivoMenor.length === 0}
              onClick={() => executar(() => api(`/sup/cotacoes/${c.id}/vencedores`, { metodo: 'PUT', corpo: { menorPreco: true, fornecedorIds: efetivoMenor, justificativa: justGeral || null } }), 'Menor preço entre os escolhidos aplicado.')}
            >
              Aplicar menor preço entre os escolhidos
            </button>
          </div>
          <SeletorBusca
            id="forn-unico"
            label="Todos os itens com um fornecedor"
            style={{ marginTop: 16 }}
            opcoes={c.fornecedores.map((f) => ({ id: f.id, rotulo: `${f.nome} · cotou ${f.itensCotados} de ${c.itens.length}`, busca: f.nome }))}
            valor={fornecedorUnico}
            onChange={setFornecedorUnico}
            vazio="Escolha o fornecedor"
          />
          {fornecedorUnico && (() => {
            const f = c.fornecedores.find((x) => x.id === fornecedorUnico);
            return f && f.itensCotados < c.itens.length ? (
              <p className="small" style={{ margin: '6px 0 0' }}>{f.nome} não cotou {c.itens.length - f.itensCotados} item(ns); eles ficam sem escolha.</p>
            ) : null;
          })()}
          <div className="acoes">
            <button
              className="btn btn-primario"
              type="button"
              disabled={ocupado || !fornecedorUnico}
              onClick={() => executar(() => api(`/sup/cotacoes/${c.id}/vencedores`, { metodo: 'PUT', corpo: { fornecedorId: fornecedorUnico, justificativa: justGeral || null } }), 'Todos os itens cotados por este fornecedor foram escolhidos.')}
            >
              Escolher este fornecedor para os itens
            </button>
          </div>
        </div>
      )}

      {aberta && (
        <div className="acoes nao-imprimir">
          <button className="btn btn-secundario" type="button" disabled={ocupado} onClick={() => executar(() => api(`/sup/cotacoes/${c.id}/vencedores`, { metodo: 'PUT', corpo: { menorPreco: true } }), 'Menor preço aplicado em todos os itens.')}>
            Aplicar menor preço
          </button>
          <button className="btn btn-secundario" type="button" disabled={ocupado || !alterado} onClick={salvarEscolhas}>Salvar escolha</button>
          <button className="btn btn-primario" type="button" disabled={ocupado} onClick={concluir}>Concluir e gerar pedidos ou contratos</button>
          <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => executar(() => api(`/sup/cotacoes/${c.id}/cancelar`, { metodo: 'POST' }), 'Cotação cancelada.')}>
            Cancelar cotação
          </button>
        </div>
      )}

      {c.status === 'concluida' && (usuario?.perfil === 'dono' || usuario?.perfil === 'gestor') && (
        <div className="acoes nao-imprimir">
          <button
            className="btn btn-secundario"
            type="button"
            disabled={ocupado}
            onClick={() => {
              if (!window.confirm('Reabrir a cotação? Os pedidos gerados desta cotação serão cancelados, se ainda não houve recebimento nem nota. Depois você pode decidir de novo e concluir.')) return;
              executar(() => api(`/sup/cotacoes/${c.id}/reabrir`, { metodo: 'POST' }), 'Cotação reaberta. Os pedidos anteriores foram cancelados.');
            }}
          >
            Reabrir cotação
          </button>
          <span className="small muted">Só se nenhum pedido tiver recebimento ou nota lançada.</span>
        </div>
      )}

      {c.pedidos.length > 0 && (
        <div className="card">
          <h2>Pedidos gerados</h2>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {c.pedidos.map((p) => (
              <li key={p.id}>
                <Link to={`/sup/pedidos/${p.id}`}>Pedido nº {numeroDoc(p.numero)}</Link> · {p.fornecedor} · <span className="mono">{formatarMoeda(p.total)}</span> <Selo s={SELO_PEDIDO[p.status]} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="so-imprimir assinaturas">
        <Assinatura nome={c.criadoPor ?? ''} papel="Comprador" />
        <Assinatura nome="" papel="Aprovação" />
      </div>
    </>
  );
}
