// Comercial · Contratos com clientes: gerados pela aceitação de propostas de obra (substituem as vendas de concreto).
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, formatarMoeda } from '../api';
import { CabecalhoDocumento } from '../componentes/Documento';
import { CabecalhoImpresso } from '../componentes/FolhaImpressa';
import { useSessao } from '../sessao';
import { Assinatura } from '../componentes/Suprimentos';

type Contrato = {
  id: string; numero: number; tipoNome: string; titulo: string; valorTotal: number; status: 'vigente' | 'encerrado' | 'cancelado';
  propostaId: string; propostaNumero: number; clienteNome: string | null; obraCodigo: string | null; lancamentoId: string | null; criadoEm: string;
};

const numeroFmt = (n: number) => String(n).padStart(4, '0');
const ROTULO: Record<Contrato['status'], string> = { vigente: 'Vigente', encerrado: 'Encerrado', cancelado: 'Cancelado' };
const SELO: Record<Contrato['status'], string> = { vigente: 'selo-ok', encerrado: 'selo-neutro', cancelado: 'selo-perigo' };

export function ComContratos() {
  const [lista, setLista] = useState<Contrato[] | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    api<{ contratos: Contrato[] }>('/com/contratos-cliente')
      .then((r) => setLista(r.contratos))
      .catch((e) => setErro((e as Error).message));
  }, []);

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>Contratos</h1>
          <span className="muted">Contratos com clientes. Cada um nasce da aceitação de uma proposta e gera os lançamentos a receber.</span>
        </div>
        <div className="acoes">
          <Link className="btn btn-primario" to="/com/propostas/nova">Nova proposta</Link>
        </div>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {lista === null && !erro && <p className="muted">Carregando…</p>}
      {lista?.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>Nenhum contrato ainda. Um contrato surge quando o cliente aceita uma proposta.</p>
        </div>
      )}
      {lista && lista.length > 0 && (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="tabela">
            <thead>
              <tr>
                <th>Contrato</th>
                <th>Tipo</th>
                <th>Cliente</th>
                <th>Obra</th>
                <th className="num">Valor</th>
                <th>Situação</th>
                <th>Proposta</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id}>
                  <td className="mono"><Link to={`/com/contratos/${c.id}`}>Nº {numeroFmt(c.numero)}</Link></td>
                  <td>{c.tipoNome}<div className="small muted">{c.titulo}</div></td>
                  <td>{c.clienteNome ?? <span className="muted">—</span>}</td>
                  <td>{c.obraCodigo ?? <span className="muted">—</span>}</td>
                  <td className="num">{formatarMoeda(c.valorTotal)}</td>
                  <td><span className={`selo ${SELO[c.status]}`}>{ROTULO[c.status]}</span></td>
                  <td><Link to={`/com/propostas/${c.propostaId}`}>{numeroFmt(c.propostaNumero)}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

type ContratoDetalhe = {
  id: string; numero: number; tipoNome: string; titulo: string; clienteNome: string; obraCodigo: string | null;
  valorTotal: number; status: 'vigente' | 'encerrado' | 'cancelado'; propostaId: string; escopo: string | null; criadoEm?: string;
};

/** Texto do contrato: o que vem antes da 1ª cláusula (título e partes, já mostrados no cabeçalho) e as cláusulas, cada uma com seus parágrafos. */
function dividirEscopo(escopo: string): { clausulas: { titulo: string; paragrafos: string[] }[] } {
  const clausulas: { titulo: string; paragrafos: string[] }[] = [];
  for (const bruta of escopo.split('\n')) {
    const linha = bruta.trim();
    const cab = /^CLÁUSULA\s+(\S+)\s*·\s*(.+)$/i.exec(linha);
    if (cab) {
      const nome = cab[2].toLowerCase();
      clausulas.push({ titulo: `Cláusula ${cab[1]} · ${nome.charAt(0).toUpperCase()}${nome.slice(1)}`, paragrafos: [] });
    } else if (linha && clausulas.length) clausulas[clausulas.length - 1].paragrafos.push(linha);
  }
  return { clausulas };
}

const situacao = { vigente: 'Vigente', encerrado: 'Encerrado', cancelado: 'Cancelado' } as const;

/** Contrato de prestação de serviços técnicos: escopo redigido a partir da proposta aceita, impresso no modelo da proposta. */
export function ComContratoDetalhe() {
  const { id } = useParams();
  const { empresa } = useSessao();
  const [c, setC] = useState<ContratoDetalhe | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api<{ contrato: ContratoDetalhe }>(`/com/contratos-cliente/${id}`)
      .then((r) => setC(r.contrato))
      .catch((e) => setErro((e as Error).message));
  }, [id]);
  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!c) return <p className="muted">Carregando…</p>;
  const nomeEmpresa = empresa?.razaoSocial || empresa?.nomeFantasia || 'Contratada';
  const emissao = c.criadoEm ? new Date(c.criadoEm).toLocaleDateString('pt-BR') : undefined;
  const linha = (n: number) => <span style={{ display: 'inline-block', minWidth: n, borderBottom: '1px solid currentColor' }}>&nbsp;</span>;
  const { clausulas } = c.escopo ? dividirEscopo(c.escopo) : { clausulas: [] };
  return (
    <div className="rel-doc rel-proposta">
      <CabecalhoImpresso
        tipo="Contrato"
        numero={`nº ${numeroFmt(c.numero)}`}
        data={emissao}
        titulo={c.titulo}
        sub={c.tipoNome}
        resumo={[['Valor total', formatarMoeda(c.valorTotal)], ['Situação', situacao[c.status] ?? c.status], ['Obra', c.obraCodigo ?? 'Sem obra vinculada']]}
      />
      <CabecalhoDocumento
        modulo="Comercial"
        minimalista
        linhaTopo
        titulo={`Contrato nº ${numeroFmt(c.numero)} · ${c.titulo}`}
        descricao={c.tipoNome}
        filtros={[`Cliente: ${c.clienteNome}`, c.obraCodigo ? `Obra: ${c.obraCodigo}` : 'Sem obra vinculada', `Valor: ${formatarMoeda(c.valorTotal)}`, `Situação: ${situacao[c.status] ?? c.status}`]}
      />
      <div className="nao-imprimir" style={{ display: 'flex', gap: 8 }}>
        <Link className="btn btn-secundario" to={`/com/propostas/${c.propostaId}`}>Ver proposta</Link>
        <Link className="btn btn-secundario" to="/com/contratos">Voltar aos contratos</Link>
      </div>
      <div className="card doc-partes">
        <div>
          <span className="rotulo">Contratante</span>
          <strong>{c.clienteNome}</strong>
        </div>
        <div>
          <span className="rotulo">Contratada</span>
          <strong>{nomeEmpresa}</strong>
        </div>
      </div>
      {clausulas.length > 0 ? (
        clausulas.map((k) => (
          <section className="card" key={k.titulo}>
            <h2>{k.titulo}</h2>
            {k.paragrafos.map((p, i) => <p key={i}>{p}</p>)}
          </section>
        ))
      ) : c.escopo ? (
        <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 14, lineHeight: 1.55, margin: 0 }}>{c.escopo}</pre>
      ) : (
        <div className="alerta alerta-aviso">Este contrato foi gerado antes da redação automática do escopo.</div>
      )}
      <div className="prop-fecho">
        <p>{linha(160)}, {linha(40)} de {linha(120)} de {linha(60)}.</p>
        <div className="prop-assinaturas">
          <Assinatura nome={nomeEmpresa} papel="Contratada" detalhe="Representante legal" />
          <Assinatura nome={c.clienteNome} papel="Contratante" detalhe="Representante legal" />
        </div>
        <p style={{ marginTop: 20, fontWeight: 600 }}>Testemunhas</p>
        <div className="prop-assinaturas">
          <p>1. {linha(260)}<br />CPF: {linha(160)}</p>
          <p>2. {linha(260)}<br />CPF: {linha(160)}</p>
        </div>
      </div>
    </div>
  );
}