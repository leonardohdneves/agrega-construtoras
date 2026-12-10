import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, NOMES_FORMA, NOMES_LINHA_DRE, formatarData, formatarMoeda, type FormaPagamento, type LinhaDre } from '../api';
import { mesCurto, SeletorPeriodo } from '../componentes/Periodo';
import { CabecalhoRelatorio, TabelaRelatorio, useRelatorio } from '../componentes/Relatorio';

type Resp = {
  de: string; ate: string; hoje: string;
  porCategoria: { tipo: 'receita' | 'despesa'; codigo: string; nome: string; linhaDre: LinhaDre; valor: number; lancamentos: number }[];
  porCentro: { nome: string; valor: number }[];
  porPessoa: { tipo: 'receita' | 'despesa'; nome: string; valor: number; lancamentos: number }[];
  porMes: { mes: string; recebido: number; pago: number; jurosPagos: number; descontosObtidos: number }[];
  porForma: { forma: string; recebido: number; pago: number; baixas: number }[];
  aging: { tipo: 'receita' | 'despesa'; faixa: 'a_vencer' | 'ate30' | 'ate60' | 'ate90' | 'mais90'; valor: number; parcelas: number }[];
};

const ABAS = [
  { id: 'despesas', texto: 'Despesas por categoria' },
  { id: 'receitas', texto: 'Receitas por categoria' },
  { id: 'centros', texto: 'Por centro de custo' },
  { id: 'fornecedores', texto: 'Por fornecedor' },
  { id: 'clientes', texto: 'Por cliente' },
  { id: 'caixa', texto: 'Pago e recebido' },
  { id: 'aging', texto: 'Idade das contas' },
];

const FAIXAS: { id: Resp['aging'][number]['faixa']; texto: string }[] = [
  { id: 'a_vencer', texto: 'A vencer' },
  { id: 'ate30', texto: 'Vencidas há até 30 dias' },
  { id: 'ate60', texto: '31 a 60 dias' },
  { id: 'ate90', texto: '61 a 90 dias' },
  { id: 'mais90', texto: 'Mais de 90 dias' },
];

type LancamentoDaPessoa = { id: string; competencia: string; descricao: string; documento: string | null; categorias: string | null; valor: number; situacao: 'paga' | 'parcial' | 'aberta' };
const SITUACAO_LANC = { paga: { texto: 'Pago', classe: 'selo-ok' }, parcial: { texto: 'Parcial', classe: 'selo-aviso' }, aberta: { texto: 'Em aberto', classe: 'selo-aviso' } } as const;

/** Os lançamentos que formam o total de um fornecedor ou cliente, com a conferência da soma. */
function LancamentosDaPessoa({ tipo, nome, de, ate, total }: { tipo: 'receita' | 'despesa'; nome: string; de: string; ate: string; total: number }) {
  const [dados, setDados] = useState<{ lancamentos: LancamentoDaPessoa[]; temMais: boolean } | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    api<{ lancamentos: LancamentoDaPessoa[]; temMais: boolean }>(`/rel/financeiro/pessoa?de=${de}&ate=${ate}&tipo=${tipo}&nome=${encodeURIComponent(nome)}`)
      .then((d) => vivo && setDados(d))
      .catch((e) => vivo && setErro((e as Error).message));
    return () => {
      vivo = false;
    };
  }, [tipo, nome, de, ate]);
  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!dados) return <p className="small muted" style={{ margin: 0 }}>Carregando os lançamentos…</p>;
  const soma = Math.round(dados.lancamentos.reduce((s, l) => s + l.valor * 100, 0)) / 100;
  const confere = !dados.temMais && Math.abs(soma - total) < 0.005;
  return (
    <div className="detalhe-relatorio">
      <table className="tabela tabela-compacta">
        <thead>
          <tr><th>Competência</th><th>Descrição</th><th className="col-doc">Documento</th><th className="col-cat">Categoria</th><th>Situação</th><th style={{ textAlign: 'right' }}>Valor</th><th className="nao-imprimir" /></tr>
        </thead>
        <tbody>
          {dados.lancamentos.map((l) => (
            <tr key={l.id}>
              <td className="mono">{formatarData(l.competencia)}</td>
              <td>{l.descricao}</td>
              <td className="col-doc small muted">{l.documento ?? '—'}</td>
              <td className="col-cat small muted">{l.categorias ?? '—'}</td>
              <td><span className={`selo ${SITUACAO_LANC[l.situacao].classe}`}>{SITUACAO_LANC[l.situacao].texto}</span></td>
              <td className="mono num">{formatarMoeda(l.valor)}</td>
              <td className="nao-imprimir"><Link to={`/fin/lancamentos/${l.id}`}>Abrir ›</Link></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="rodape-detalhe small">
        <span>
          Soma {dados.lancamentos.length === 1 ? 'do lançamento' : `dos ${dados.lancamentos.length} lançamentos`}: <b className="mono">{formatarMoeda(soma)}</b>{' '}
          {confere ? <span className="tom-ok">✓ confere com o valor</span> : dados.temMais ? <span className="muted">(lista limitada aos 300 mais recentes)</span> : <span className="tom-perigo">não confere com o valor da linha</span>}
        </span>
        {nome === 'Não informado' && <span className="muted">Abra o lançamento para informar o fornecedor ou o cliente.</span>}
      </div>
    </div>
  );
}

export function RelFinanceiro() {
  const { periodo, aba, dados: r, erro, mudar } = useRelatorio<Resp>('/rel/financeiro', 'despesas', '3m');
  const sufixo = `${periodo.de}_${periodo.ate}`;
  const desc = r ? `Lançamentos confirmados pela competência, de ${formatarData(r.de)} a ${formatarData(r.ate)}.` : '';
  const cats = (tipo: 'receita' | 'despesa') => {
    const xs = (r?.porCategoria ?? []).filter((c) => c.tipo === tipo).sort((a, b) => b.valor - a.valor);
    const total = xs.reduce((s, c) => s + c.valor, 0);
    return xs.map((c) => ({ ...c, part: total ? c.valor / total : null }));
  };
  return (
    <>
      <CabecalhoRelatorio
        modulo="Financeiro"
        periodo={aba !== 'aging' ? periodo : null}
        titulo="Relatórios financeiros"
        sub="Para onde vai e de onde vem o dinheiro: categorias, centros de custo, fornecedores, clientes e prazos."
        abas={ABAS}
        aba={aba}
        aoMudar={(id) => mudar({ aba: id })}
        extra={aba !== 'aging' ? <SeletorPeriodo valor={periodo} aoMudar={(p) => mudar(p)} /> : undefined}
      />
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {!r ? (
        !erro && <p className="muted">Carregando…</p>
      ) : aba === 'despesas' || aba === 'receitas' ? (
        <TabelaRelatorio
          titulo={aba === 'despesas' ? 'Despesas por categoria' : 'Receitas por categoria'}
          descricao={desc}
          arquivo={`${aba}-por-categoria_${sufixo}`}
          linhas={cats(aba === 'despesas' ? 'despesa' : 'receita')}
          colunas={[
            { titulo: 'Código', valor: (c) => c.codigo },
            { titulo: 'Categoria', valor: (c) => c.nome },
            { titulo: 'Linha da DRE', valor: (c) => NOMES_LINHA_DRE[c.linhaDre] },
            { titulo: 'Lançamentos', valor: (c) => c.lancamentos, formato: 'numero', total: true },
            { titulo: 'Valor', valor: (c) => c.valor, formato: 'moeda', total: true },
            { titulo: '% do total', valor: (c) => c.part, formato: 'pct' },
          ]}
        />
      ) : aba === 'centros' ? (
        <TabelaRelatorio
          titulo="Despesas por centro de custo"
          descricao={`${desc} Sem investimentos e empréstimos.`}
          arquivo={`despesas-por-centro_${sufixo}`}
          linhas={r.porCentro}
          colunas={[
            { titulo: 'Centro de custo', valor: (c) => c.nome },
            { titulo: 'Valor', valor: (c) => c.valor, formato: 'moeda', total: true },
            { titulo: '% do total', valor: (c) => c.valor / (r.porCentro.reduce((s, x) => s + x.valor, 0) || 1), formato: 'pct' },
          ]}
        />
      ) : aba === 'fornecedores' || aba === 'clientes' ? (
        <TabelaRelatorio
          titulo={aba === 'fornecedores' ? 'Despesas por fornecedor e credor' : 'Receitas por cliente'}
          descricao={desc}
          arquivo={`${aba}_${sufixo}`}
          limite={30}
          linhas={r.porPessoa.filter((p) => p.tipo === (aba === 'fornecedores' ? 'despesa' : 'receita'))}
          expansao={(p) => <LancamentosDaPessoa tipo={p.tipo} nome={p.nome} de={periodo.de} ate={periodo.ate} total={p.valor} />}
          colunas={[
            { titulo: aba === 'fornecedores' ? 'Fornecedor / credor' : 'Cliente', valor: (p) => p.nome },
            { titulo: 'Lançamentos', valor: (p) => p.lancamentos, formato: 'numero', total: true },
            { titulo: 'Valor', valor: (p) => p.valor, formato: 'moeda', total: true },
          ]}
        />
      ) : aba === 'caixa' ? (
        <>
          <TabelaRelatorio
            titulo="Pago e recebido por mês"
            descricao="Pela data da baixa (pagamento ou recebimento)."
            arquivo={`pago-recebido_${sufixo}`}
            linhas={r.porMes}
            colunas={[
              { titulo: 'Mês', valor: (m) => mesCurto(m.mes) },
              { titulo: 'Recebido', valor: (m) => m.recebido, formato: 'moeda', total: true },
              { titulo: 'Pago', valor: (m) => m.pago, formato: 'moeda', total: true },
              { titulo: 'Diferença', valor: (m) => m.recebido - m.pago, formato: 'moeda', total: true, destaque: (m) => (m.recebido - m.pago < 0 ? 'perigo' : undefined) },
              { titulo: 'Juros pagos', valor: (m) => m.jurosPagos, formato: 'moeda', total: true },
              { titulo: 'Descontos obtidos', valor: (m) => m.descontosObtidos, formato: 'moeda', total: true },
            ]}
          />
          <TabelaRelatorio
            titulo="Por forma de pagamento"
            arquivo={`formas-de-pagamento_${sufixo}`}
            linhas={r.porForma}
            colunas={[
              { titulo: 'Forma', valor: (f) => NOMES_FORMA[f.forma as FormaPagamento] ?? 'Não informada' },
              { titulo: 'Baixas', valor: (f) => f.baixas, formato: 'numero', total: true },
              { titulo: 'Recebido', valor: (f) => f.recebido, formato: 'moeda', total: true },
              { titulo: 'Pago', valor: (f) => f.pago, formato: 'moeda', total: true },
            ]}
          />
        </>
      ) : (
        <TabelaRelatorio
          titulo="Idade das contas em aberto"
          descricao={`Situação em ${formatarData(r.hoje)}: quanto está a vencer e há quanto tempo o resto está vencido.`}
          arquivo="idade-das-contas"
          linhas={FAIXAS.map((f) => {
            const pag = r.aging.find((a) => a.tipo === 'despesa' && a.faixa === f.id);
            const rec = r.aging.find((a) => a.tipo === 'receita' && a.faixa === f.id);
            return { faixa: f.texto, id: f.id, pagar: pag?.valor ?? 0, pagarN: pag?.parcelas ?? 0, receber: rec?.valor ?? 0, receberN: rec?.parcelas ?? 0 };
          })}
          colunas={[
            { titulo: 'Faixa', valor: (a) => a.faixa },
            { titulo: 'A pagar', valor: (a) => a.pagar, formato: 'moeda', total: true, destaque: (a) => (a.id !== 'a_vencer' && a.pagar ? 'perigo' : undefined) },
            { titulo: 'Parcelas a pagar', valor: (a) => a.pagarN, formato: 'numero', total: true },
            { titulo: 'A receber', valor: (a) => a.receber, formato: 'moeda', total: true, destaque: (a) => (a.id !== 'a_vencer' && a.receber ? 'aviso' : undefined) },
            { titulo: 'Parcelas a receber', valor: (a) => a.receberN, formato: 'numero', total: true },
          ]}
        />
      )}
    </>
  );
}
