// Engenharia · Campo · Relatórios: relatório das ordens de serviço, análise do fluxo (avisos e IA) e a OS impressa.
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, formatarData } from '../api';
import { CabecalhoDocumento } from '../componentes/Documento';
import { AvisosFluxo, NOMES_DESTINO } from '../componentes/CanteiroFluxo';
import { Assinatura } from '../componentes/Suprimentos';
import { useSessao } from '../sessao';
import { MedicoesFisicasRelatorio } from './EngMedicoesRelatorio';
import { abaRelatoriosCampo, abasRelatoriosCampo } from './campoRelatoriosAbas';

type OsRel = {
  id: string; codigo: string; status: string; destino: string; destinoNome: string; eapCodigo: string; servico: string; prioridade: string;
  executor: string; terceirizado: boolean; contratoNumero: number | null; quantidade: number | null; unidade: string;
  emissao: string; prazo: string | null; atrasada: boolean; aMedir: boolean; justificativa: string | null; problema: string | null; conclusaoInformada: boolean;
};
type Obra = { id: string; codigo: string; nome: string };
type AnaliseIa = { resumo: string; conflitos: { gravidade: 'alta' | 'media' | 'baixa'; titulo: string; detalhe: string; sugestao: string }[] };

const STATUS: Record<string, string> = { liberada: 'Liberada', em_execucao: 'Em execução', concluida: 'Concluída', cancelada: 'Cancelada' };
const SELO_STATUS: Record<string, string> = { liberada: 'selo-neutro', em_execucao: 'selo-aviso', concluida: 'selo-ok', cancelada: 'selo-neutro' };
const qtd = (o: OsRel) => (o.quantidade === null ? '—' : `${o.quantidade.toLocaleString('pt-BR')} ${o.unidade}`.trim());
const contrato = (n: number | null) => String(n ?? 0).padStart(4, '0');

export function EngCampoRelatorios() {
  const [params, setParams] = useSearchParams();
  const [obras, setObras] = useState<Obra[] | null>(null);
  const [erro, setErro] = useState('');
  const { empresa } = useSessao();
  const recursos = empresa?.contrato?.recursos;
  const abas = abasRelatoriosCampo(recursos);
  const temCentrais = abas.length > 1;
  const obraId = params.get('obra') ?? obras?.[0]?.id ?? '';
  // Sem o recurso Centrais de produção, OS e Análise das OS ficam de fora e a página abre nas Medições físicas.
  const aba = abaRelatoriosCampo(params.get('aba'), recursos);
  useEffect(() => {
    api<{ obras: Obra[] }>('/eng/obras').then((r) => setObras(r.obras)).catch((e) => setErro((e as Error).message));
  }, []);
  const mudar = (chave: string, valor: string) => {
    const p = new URLSearchParams(params);
    p.set(chave, valor);
    setParams(p, { replace: true });
  };
  const obra = obras?.find((o) => o.id === obraId);

  return (
    <>
      <div className="cabecalho nao-imprimir">
        <div className="titulo">
          <h1>Relatórios de campo</h1>
          <span className="muted">{temCentrais ? 'Ordens de serviço, análise do fluxo entre as centrais, a Obra e a subida vertical, e as medições físicas.' : 'Medições físicas da obra.'}</span>
        </div>
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {!obras ? (
        !erro && <p className="muted">Carregando…</p>
      ) : !obra ? (
        <p className="muted">Nenhuma obra disponível.</p>
      ) : (
        <>
          <div className="campo nao-imprimir" style={{ maxWidth: 420 }}>
            <label htmlFor="cr-obra">Obra</label>
            <select id="cr-obra" value={obraId} onChange={(e) => mudar('obra', e.target.value)}>
              {obras.map((o) => <option key={o.id} value={o.id}>{o.codigo} · {o.nome}</option>)}
            </select>
          </div>
          <div className="abas nao-imprimir" role="tablist" aria-label="Relatórios de campo">
            {abas.map(({ id, texto }) => (
              <button key={id} type="button" role="tab" aria-selected={aba === id} className={aba === id ? 'ativa' : ''} onClick={() => mudar('aba', id)}>{texto}</button>
            ))}
          </div>
          {aba === 'os' ? <RelatorioOs key={obra.id} obra={obra} /> : aba === 'medicoes' ? <MedicoesFisicasRelatorio key={obra.id} obra={obra} /> : <AnaliseOs key={obra.id} obra={obra} />}
        </>
      )}
    </>
  );
}

function RelatorioOs({ obra }: { obra: Obra }) {
  const [lista, setLista] = useState<OsRel[] | null>(null);
  const [erro, setErro] = useState('');
  const [destino, setDestino] = useState('');
  const [status, setStatus] = useState('');
  const [executor, setExecutor] = useState('');
  useEffect(() => {
    api<{ os: OsRel[] }>(`/eng/obras/${obra.id}/canteiro/relatorio-os`).then((r) => setLista(r.os)).catch((e) => setErro((e as Error).message));
  }, [obra.id]);
  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!lista) return <p className="muted">Carregando…</p>;

  const nomeExecutor = (o: OsRel) => o.executor || 'Sem equipe informada';
  const executores = [...new Set(lista.map(nomeExecutor))].sort((a, b) => a.localeCompare(b));
  // Sem filtro de status, as canceladas ficam de fora.
  const filtrada = lista.filter(
    (o) => (!destino || o.destino === destino) && (!executor || nomeExecutor(o) === executor)
      && (status === 'atrasada' ? o.atrasada : status === 'a_medir' ? o.aMedir : status ? o.status === status : o.status !== 'cancelada'),
  );
  const filtros: [string, string, string, (v: string) => void, [string, string][]][] = [
    ['cr-destino', 'Quadro', destino, setDestino, [['', 'Todos'], ...Object.entries(NOMES_DESTINO)]],
    ['cr-status', 'Situação', status, setStatus, [['', 'Todas, menos canceladas'], ...Object.entries(STATUS), ['atrasada', 'Prazo vencido'], ['a_medir', 'A medir (terceirizado)']]],
    ['cr-exec', 'Executor', executor, setExecutor, [['', 'Todos'], ...executores.map((x): [string, string] => [x, x])]],
  ];

  return (
    <>
      <CabecalhoDocumento
        modulo="Engenharia · Campo"
        titulo="Relatório de ordens de serviço"
        folha
        descricao={`Obra ${obra.codigo} · ${obra.nome}`}
        filtros={[`${filtrada.length} OS`, destino ? `Quadro: ${NOMES_DESTINO[destino]}` : '', executor ? `Executor: ${executor}` : ''].filter(Boolean)}
      />
      <div className="nao-imprimir" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', marginBottom: 12 }}>
        {filtros.map(([id, rotulo, valor, definir, opcoes]) => (
          <div className="campo" key={id} style={{ flex: '1 1 180px' }}>
            <label htmlFor={id}>{rotulo}</label>
            <select id={id} value={valor} onChange={(e) => definir(e.target.value)}>
              {opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="card">
        {filtrada.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>{lista.length ? 'Nenhuma OS com estes filtros.' : 'Nenhuma OS emitida nesta obra. Gere a primeira no canteiro de obra.'}</p>
        ) : (
          <div className="tabela-caixa">
            <table className="tabela tabela-compacta">
              <thead>
                <tr><th>OS</th><th>Serviço</th><th>Quadro</th><th>Executor</th><th className="num">Quantidade</th><th>Prazo</th><th>Situação</th></tr>
              </thead>
              <tbody>
                {filtrada.map((o) => (
                  <tr key={o.id}>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}><Link to={`/eng/canteiro/${obra.id}/os/${o.id}`}>{o.codigo}</Link></td>
                    <td><span className="mono small muted">{o.eapCodigo} </span>{o.servico}</td>
                    <td>{NOMES_DESTINO[o.destino]}</td>
                    <td>{nomeExecutor(o)}{o.contratoNumero !== null && <div className="small muted">Contrato {contrato(o.contratoNumero)}</div>}</td>
                    <td className="num">{qtd(o)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{o.prazo ? formatarData(o.prazo) : '—'}{o.atrasada && <div className="small tom-perigo">vencido</div>}</td>
                    <td><span className={`selo ${SELO_STATUS[o.status]}`}>{STATUS[o.status]}</span>{o.aMedir && <div className="small muted">a medir</div>}{o.problema && <div className="small tom-perigo">Problema: {o.problema}</div>}{o.conclusaoInformada && o.status === 'em_execucao' && <div className="small muted">término informado: conferir</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

const GRAVIDADE = { alta: ['selo-perigo', 'Alta'], media: ['selo-aviso', 'Média'], baixa: ['selo-neutro', 'Baixa'] } as const;

function AnaliseOs({ obra }: { obra: Obra }) {
  const [analise, setAnalise] = useState<AnaliseIa | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  async function analisar() {
    setErro('');
    setOcupado(true);
    try {
      setAnalise((await api<{ analise: AnaliseIa }>(`/eng/obras/${obra.id}/canteiro/analise/ia`, { metodo: 'POST' })).analise);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }
  return (
    <>
      <CabecalhoDocumento modulo="Engenharia · Campo" titulo="Análise das ordens de serviço" folha descricao={`Obra ${obra.codigo} · ${obra.nome}`} />
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Avisos do sistema</h2>
        <AvisosFluxo obraId={obra.id} sempre />
      </div>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Análise com IA</h2>
        <p className="small muted nao-imprimir">A IA lê o planejamento, as OS e a subida vertical e recomenda ações. Confira antes de decidir; nada é alterado no sistema.</p>
        <div className="acoes nao-imprimir">
          <button className="btn btn-primario" type="button" onClick={analisar} disabled={ocupado}>{ocupado ? 'Analisando…' : analise ? 'Analisar de novo' : 'Analisar com IA'}</button>
        </div>
        {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
        {analise && (
          <>
            <p>{analise.resumo}</p>
            {analise.conflitos.map((c, i) => (
              <div key={i} style={{ marginBottom: 12 }}>
                <span className={`selo ${GRAVIDADE[c.gravidade][0]}`}>{GRAVIDADE[c.gravidade][1]}</span> <b>{c.titulo}</b>
                <div>{c.detalhe}</div>
                {c.sugestao && <div className="small">Sugestão: {c.sugestao}</div>}
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
}

/** A ordem de serviço para entregar em campo, com o terceirizado e o contrato quando houver. */
export function EngCanteiroOsImprimir() {
  const { obraId = '', osId = '' } = useParams();
  const { empresa } = useSessao();
  const [dados, setDados] = useState<{ obra: Obra; os: OsRel[] } | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api<{ obra: Obra; os: OsRel[] }>(`/eng/obras/${obraId}/canteiro/relatorio-os`).then(setDados).catch((e) => setErro((e as Error).message));
  }, [obraId]);
  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!dados) return <p className="muted">Carregando…</p>;
  const o = dados.os.find((x) => x.id === osId);
  if (!o) return <p className="muted">OS não encontrada.</p>;
  const linhas: [string, string][] = [
    ['Serviço', `${o.eapCodigo} ${o.servico}`],
    ['Quadro', o.destinoNome],
    [o.terceirizado ? 'Terceirizado' : 'Equipe', o.executor || '—'],
    ...(o.contratoNumero !== null ? [['Contrato', contrato(o.contratoNumero)] as [string, string]] : []),
    ['Quantidade', qtd(o)],
    ['Emitida em', formatarData(o.emissao)],
    ['Prazo', o.prazo ? formatarData(o.prazo) : '—'],
    ['Situação', STATUS[o.status]],
    ...(o.justificativa ? [['Justificativa acima do saldo', o.justificativa] as [string, string]] : []),
  ];
  return (
    <>
      <div className="acoes nao-imprimir">
        <Link to={`/eng/canteiro/${obraId}`} className="small">← Canteiro da obra</Link>
      </div>
      <CabecalhoDocumento modulo="Engenharia · Campo" titulo={`Ordem de serviço ${o.codigo}`} folha retrato folhaTipo="Ordem de serviço" folhaNumero={o.codigo} folhaTitulo="Ordem de serviço" descricao={`Obra ${dados.obra.codigo} · ${dados.obra.nome}`} />
      <div className="card">
        <table className="tabela">
          <tbody>
            {linhas.map(([rotulo, valor]) => (
              <tr key={rotulo}><th scope="row" style={{ width: 220, textAlign: 'left' }}>{rotulo}</th><td>{valor}</td></tr>
            ))}
          </tbody>
        </table>
        <p style={{ marginTop: 24 }}>Observações de campo:</p>
        {[1, 2, 3, 4].map((n) => <div key={n} style={{ borderBottom: '1px solid currentColor', height: 28, opacity: 0.4 }} />)}
      </div>
      <div className="assinaturas">
        <Assinatura nome="" papel={`Engenharia · ${empresa?.nomeFantasia || empresa?.razaoSocial || ''}`} />
        <Assinatura nome={o.terceirizado ? o.executor : ''} papel={o.terceirizado ? 'Terceirizado · recebido' : 'Encarregado · recebido'} />
        <Assinatura nome="" papel="Mestre de obra · conferido" />
      </div>
    </>
  );
}
