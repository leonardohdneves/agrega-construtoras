// Comercial · Contratos com clientes: gerados pela aceitação de propostas de obra (substituem as vendas de concreto).
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, formatarData, formatarMoeda } from '../api';
import { ARQUIVO_BASE64 } from '../componentes/AnexosLaudo';
import { CabecalhoDocumento } from '../componentes/Documento';
import { CabecalhoImpresso } from '../componentes/FolhaImpressa';
import { useSessao } from '../sessao';
import { Assinatura } from '../componentes/Suprimentos';

type Contrato = {
  id: string; numero: number; tipoNome: string; titulo: string; valorTotal: number; status: 'vigente' | 'encerrado' | 'cancelado';
  propostaId: string | null; propostaNumero: number | null; origem: 'proposta' | 'direto'; clienteNome: string | null; obraCodigo: string | null; lancamentoId: string | null; criadoEm: string;
};

type SemContrato = {
  obrigatorio: boolean; prazoAte: string | null;
  obras: { id: string; codigo: string; nome: string; acompanhamento: boolean; status: string; visitas: number }[];
  laudos: { id: string; tipo: string; numero: number; titulo: string }[];
};

/** Fila de regularização: obras e laudos que ainda não têm contrato vigente com o cliente. */
function ServicosSemContrato() {
  const [d, setD] = useState<SemContrato | null>(null);
  useEffect(() => {
    api<SemContrato>('/contratos-servico/sem-contrato').then(setD).catch(() => undefined);
  }, []);
  if (!d || (d.obras.length === 0 && d.laudos.length === 0)) return null;
  const dataPrazo = d.prazoAte ? new Date(`${d.prazoAte}T12:00:00`).toLocaleDateString('pt-BR') : null;
  const vencido = !!d.prazoAte && d.prazoAte < new Date().toISOString().slice(0, 10);
  return (
    <div className={`alerta ${vencido ? 'alerta-erro' : 'alerta-aviso'}`} role="status" style={{ display: 'grid', gap: 8 }}>
      <b>Serviços sem contrato com o cliente ({d.obras.length + d.laudos.length})</b>
      <span className="small">
        Todo serviço precisa de contrato.{' '}
        {dataPrazo ? (vencido ? `O prazo de regularização terminou em ${dataPrazo}: obras de acompanhamento sem contrato não abrem visita nova.` : `Regularize até ${dataPrazo}; depois disso, obra de acompanhamento sem contrato não abre visita nova.`) : ''}
      </span>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {d.obras.map((o) => (
          <li key={o.id}>
            Obra {o.codigo} · {o.nome}{o.acompanhamento ? ` (acompanhamento, ${o.visitas} ${o.visitas === 1 ? 'visita' : 'visitas'})` : ''} ·{' '}
            <Link to={`/com/contratos/novo?obraId=${o.id}&tipo=${o.acompanhamento ? 'acompanhamento' : 'preco_global'}&titulo=${encodeURIComponent(o.nome)}`}>Cadastrar contrato</Link>
          </li>
        ))}
        {d.laudos.map((l) => (
          <li key={l.id}>
            Laudo {l.tipo} nº {l.numero}{l.titulo ? ` · ${l.titulo}` : ''} · <Link to={`/com/contratos/novo?laudoId=${l.id}&tipo=laudo${l.titulo ? `&titulo=${encodeURIComponent(l.titulo)}` : ''}`}>Cadastrar contrato</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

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
          <Link className="btn" to="/com/contratos/novo">Novo contrato</Link>
          <Link className="btn btn-primario" to="/com/propostas/nova">Nova proposta</Link>
        </div>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      <ServicosSemContrato />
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
                  <td>{c.propostaId && c.propostaNumero !== null ? <Link to={`/com/propostas/${c.propostaId}`}>{numeroFmt(c.propostaNumero)}</Link> : <span className="muted">Direto</span>}</td>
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
  valorTotal: number; status: 'vigente' | 'encerrado' | 'cancelado'; propostaId: string | null; escopo: string | null; criadoEm?: string;
  origem: 'proposta' | 'direto'; dataInicio: string | null; dataFim: string | null; observacoes: string | null;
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

type ArquivoContrato = { id: string; nome: string; tipo: string; tamanho: number; criadoEm: string };

/** Arquivo do contrato assinado (PDF ou foto): só dono e gestor enviam e removem. */
function ArquivosContrato({ contratoId }: { contratoId: string }) {
  const { usuario } = useSessao();
  const gestao = usuario?.perfil === 'dono' || usuario?.perfil === 'gestor';
  const [lista, setLista] = useState<ArquivoContrato[] | null>(null);
  const [erro, setErro] = useState('');
  const carregar = () => api<{ anexos: ArquivoContrato[] }>(`/contratos-servico/${contratoId}/anexos`).then((r) => setLista(r.anexos)).catch((e) => setErro((e as Error).message));
  useEffect(() => { void carregar(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contratoId]);
  async function enviar(arquivo: File) {
    setErro('');
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(arquivo.type) || arquivo.size > 10 * 1024 * 1024) return setErro('Envie um PDF ou uma foto (JPG, PNG ou WEBP) de até 10 MB.');
    try {
      await api(`/contratos-servico/${contratoId}/anexos`, { metodo: 'POST', corpo: { nome: arquivo.name, tipo: arquivo.type, arquivo: await ARQUIVO_BASE64(arquivo) } });
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }
  async function remover(id: string) {
    try { await api(`/contratos-servico/${contratoId}/anexos/${id}`, { metodo: 'DELETE' }); await carregar(); } catch (e) { setErro((e as Error).message); }
  }
  return (
    <section className="card nao-imprimir">
      <h2>Contrato assinado (arquivo)</h2>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {lista && lista.length === 0 && <p className="muted">Nenhum arquivo anexado.</p>}
      {lista?.map((a) => (
        <p key={a.id} style={{ display: 'flex', gap: 12, alignItems: 'center', margin: '4px 0' }}>
          <a href={`/api/contratos-servico/${contratoId}/anexos/${a.id}`} target="_blank" rel="noreferrer">{a.nome}</a>
          <span className="small muted">{Math.max(1, Math.round(a.tamanho / 1024))} KB</span>
          {gestao && <button className="btn btn-sm" type="button" onClick={() => void remover(a.id)}>Remover</button>}
        </p>
      ))}
      {gestao && <input type="file" aria-label="Anexar arquivo do contrato" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void enviar(f); }} />}
    </section>
  );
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
        {c.propostaId && <Link className="btn btn-secundario" to={`/com/propostas/${c.propostaId}`}>Ver proposta</Link>}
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
      ) : c.origem === 'direto' ? (
        <section className="card">
          <h2>Contrato cadastrado direto</h2>
          <p>Vigência: {c.dataInicio ? formatarData(c.dataInicio) : 'não informada'}{c.dataFim ? ` a ${formatarData(c.dataFim)}` : ''}.</p>
          {c.observacoes && <p>{c.observacoes}</p>}
          <p className="small muted">O texto do contrato está no arquivo assinado, anexado abaixo.</p>
        </section>
      ) : (
        <div className="alerta alerta-aviso">Este contrato foi gerado antes da redação automática do escopo.</div>
      )}
      <ArquivosContrato contratoId={c.id} />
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