// Laudo estrutural: vistoria e análise de uma estrutura existente (fissuras, deformações, corrosão, mudança de uso).
// A situação e a conclusão começam vazias: o sistema nunca declara sozinho que uma estrutura está segura, quem decide é o
// responsável técnico. O texto de limitações do modelo vale quando o campo fica vazio.
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, formatarData } from '../api';
import { CabecalhoDocumento } from '../componentes/Documento';
import { AnexosLaudo, useAnexosLaudo } from '../componentes/AnexosLaudo';
import { FolhaLaudo, QuadroLaudo, TextoLaudo } from '../componentes/FolhaLaudo';
import { CartaoImportarLaudo } from '../componentes/ImportarLaudo';

type Gravidade = '' | 'menor' | 'importante' | 'critica';
type Manifestacao = { elemento: string; local: string; descricao: string; abertura: string; gravidade: Gravidade };
type Situacao = '' | 'sem_anomalias' | 'monitoramento' | 'reparo' | 'urgente';
type Estrutural = {
  solicitanteNome: string; solicitanteDocumento: string; obraNome: string; endereco: string; cep: string; cidade: string; uf: string;
  dataVistoria: string; objetoTexto: string; documentosTexto: string; sistemaEstrutural: string; pavimentos: string; usoEdificacao: string;
  idadeEdificacao: string; fck: string; tipoAco: string; classeAgressividade: string; vistoriaTexto: string; manifestacoes: Manifestacao[];
  analiseTexto: string; situacao: Situacao; conclusaoTexto: string; recomendacoesTexto: string; limitacoesTexto: string; art: string;
  dataLaudo: string; responsavelNome: string; responsavelRegistro: string; observacoes: string;
};

const SITUACAO: Record<Exclude<Situacao, ''>, string> = {
  sem_anomalias: 'Sem anomalias relevantes constatadas',
  monitoramento: 'Requer monitoramento',
  reparo: 'Requer reparo',
  urgente: 'Requer intervenção imediata',
};
const GRAVIDADE: Record<Exclude<Gravidade, ''>, string> = { menor: 'Menor', importante: 'Importante', critica: 'Crítica' };

const LIMITACOES_PADRAO =
  'Este laudo baseia-se na inspeção visual e na análise dos documentos disponibilizados até a data da vistoria. Não foram realizados ensaios destrutivos ou não destrutivos (esclerometria, pacometria, extração de testemunhos), prova de carga, avaliação das fundações nem verificação da conformidade entre o projeto e a estrutura executada, salvo quando expressamente indicado.\n\nAs conclusões referem-se às condições observadas no momento da vistoria e não constituem garantia de desempenho futuro. Indícios de comprometimento estrutural exigem investigação complementar, com vistoria detalhada e, se necessário, ensaios, por profissional habilitado.';

const MANIFESTACAO_VAZIA: Manifestacao = { elemento: '', local: '', descricao: '', abertura: '', gravidade: '' };

export function LaudoEstrutural() {
  const { id = '' } = useParams();
  const { anexos, recarregar, erroCarga } = useAnexosLaudo(id);
  const importado = (useLocation().state as { importado?: boolean } | null)?.importado;
  const [d, setD] = useState<Estrutural | null>(null);
  const [numero, setNumero] = useState<number | null>(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState(importado ? 'Laudo importado. Confira os campos antes de salvar.' : '');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    api<{ numero?: number; dados: Estrutural }>(`/laudos/${id}`)
      .then((r) => { setD(r.dados); setNumero(r.numero ?? null); })
      .catch((e) => setErro(e.message));
  }, [id]);

  const alterar = (campo: Partial<Estrutural>) => setD((x) => (x ? { ...x, ...campo } : x));
  const alterarLinha = (i: number, campo: Partial<Manifestacao>) =>
    setD((x) => (x ? { ...x, manifestacoes: x.manifestacoes.map((m, k) => (k === i ? { ...m, ...campo } : m)) } : x));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!d) return;
    setOcupado(true);
    setErro('');
    setOk('');
    try {
      await api(`/laudos/${id}`, { metodo: 'PUT', corpo: { titulo: d.solicitanteNome, dados: d } });
      setOk('Laudo salvo.');
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  if (!d) return erro ? <div className="alerta alerta-erro" role="alert">{erro}</div> : <p className="muted">Carregando…</p>;

  const limitacoes = d.limitacoesTexto.trim() || LIMITACOES_PADRAO;
  const manifestacoes = d.manifestacoes.filter((m) => m.elemento.trim() || m.descricao.trim());
  const caracteristicas: [string, string][] = [
    ['Sistema estrutural', d.sistemaEstrutural], ['Número de pavimentos', d.pavimentos], ['Uso da edificação', d.usoEdificacao],
    ['Idade da edificação', d.idadeEdificacao], ['Resistência do concreto (fck)', d.fck], ['Tipo de aço', d.tipoAco],
    ['Classe de agressividade ambiental', d.classeAgressividade],
  ];
  const situacao = d.situacao ? SITUACAO[d.situacao] : '';
  const texto = (t: string) => (t.trim() ? <TextoLaudo texto={t} /> : null);

  return (
    <>
      <div className="nao-imprimir"><Link to="/laudos/estruturais" className="small">← Laudos estruturais</Link></div>
      <CabecalhoDocumento
        modulo="Laudos"
        titulo={`Laudo estrutural${numero ? ` nº ${numero}` : ''}`}
        descricao={`Cliente: ${d.solicitanteNome || '—'}${d.obraNome ? ` · ${d.obraNome}` : ''}`}
        logoDireita
      />
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {ok && <div className="alerta alerta-ok" role="status">{ok}</div>}

      <CartaoImportarLaudo tipo="estrutural" onPreencher={(lidos) => { setErro(''); setOk(''); alterar(lidos as Partial<Estrutural>); }} />

      <form className="card form nao-imprimir" onSubmit={salvar}>
        <h2>Identificação</h2>
        <div className="campos">
          <div className="campo"><label htmlFor="e-sol">Cliente / solicitante</label><input id="e-sol" value={d.solicitanteNome} onChange={(e) => alterar({ solicitanteNome: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-doc">CPF / CNPJ</label><input id="e-doc" value={d.solicitanteDocumento} onChange={(e) => alterar({ solicitanteDocumento: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-obra">Edificação / obra</label><input id="e-obra" value={d.obraNome} onChange={(e) => alterar({ obraNome: e.target.value })} placeholder="Ex.: Edifício Exemplo" /></div>
          <div className="campo"><label htmlFor="e-end">Endereço</label><input id="e-end" value={d.endereco} onChange={(e) => alterar({ endereco: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-cep">CEP</label><input id="e-cep" value={d.cep} onChange={(e) => alterar({ cep: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-cid">Cidade</label><input id="e-cid" value={d.cidade} onChange={(e) => alterar({ cidade: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-uf">UF</label><input id="e-uf" maxLength={2} value={d.uf} onChange={(e) => alterar({ uf: e.target.value.toUpperCase() })} /></div>
          <div className="campo"><label htmlFor="e-dv">Data da vistoria</label><input id="e-dv" type="date" value={d.dataVistoria} onChange={(e) => alterar({ dataVistoria: e.target.value })} /></div>
        </div>

        <h2>Objeto e documentos</h2>
        <div className="campo">
          <label htmlFor="e-obj">Objeto e escopo</label>
          <textarea id="e-obj" rows={5} value={d.objetoTexto} onChange={(e) => alterar({ objetoTexto: e.target.value })} placeholder="O que o cliente quer saber e o que foi contratado (ex.: avaliar as fissuras das vigas do térreo)." />
        </div>
        <div className="campo">
          <label htmlFor="e-docs">Documentos e projetos analisados</label>
          <textarea id="e-docs" rows={3} value={d.documentosTexto} onChange={(e) => alterar({ documentosTexto: e.target.value })} placeholder="Ex.: projeto estrutural (formas e armação), memorial de cálculo, ART do projeto." />
        </div>

        <h2>Características da estrutura</h2>
        <div className="campos">
          <div className="campo"><label htmlFor="e-sis">Sistema estrutural</label><input id="e-sis" value={d.sistemaEstrutural} onChange={(e) => alterar({ sistemaEstrutural: e.target.value })} placeholder="Ex.: Concreto armado, lajes nervuradas" /></div>
          <div className="campo"><label htmlFor="e-pav">Número de pavimentos</label><input id="e-pav" value={d.pavimentos} onChange={(e) => alterar({ pavimentos: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-uso">Uso da edificação</label><input id="e-uso" value={d.usoEdificacao} onChange={(e) => alterar({ usoEdificacao: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-idade">Idade da edificação</label><input id="e-idade" value={d.idadeEdificacao} onChange={(e) => alterar({ idadeEdificacao: e.target.value })} placeholder="Ex.: 12 anos" /></div>
          <div className="campo"><label htmlFor="e-fck">Resistência do concreto (fck)</label><input id="e-fck" value={d.fck} onChange={(e) => alterar({ fck: e.target.value })} placeholder="Ex.: 30 MPa" /></div>
          <div className="campo"><label htmlFor="e-aco">Tipo de aço</label><input id="e-aco" value={d.tipoAco} onChange={(e) => alterar({ tipoAco: e.target.value })} placeholder="Ex.: CA-50" /></div>
          <div className="campo"><label htmlFor="e-cla">Classe de agressividade ambiental</label><input id="e-cla" value={d.classeAgressividade} onChange={(e) => alterar({ classeAgressividade: e.target.value })} placeholder="Ex.: II" /></div>
        </div>

        <h2>Vistoria e manifestações</h2>
        <div className="campo">
          <label htmlFor="e-vis">Descrição da vistoria</label>
          <textarea id="e-vis" rows={6} value={d.vistoriaTexto} onChange={(e) => alterar({ vistoriaTexto: e.target.value })} placeholder="O que foi inspecionado e o que foi observado, em ordem." />
        </div>
        <p className="small muted">Quadro por elemento: uma linha para cada ocorrência (fissura, flecha, corrosão, desagregação...).</p>
        {d.manifestacoes.length > 0 && (
          <div className="tabela-caixa">
            <table className="tabela medir-linhas">
              <thead><tr><th>Elemento</th><th>Local</th><th>Manifestação</th><th>Abertura</th><th>Gravidade</th><th aria-label="Remover" /></tr></thead>
              <tbody>
                {d.manifestacoes.map((m, i) => (
                  <tr key={i}>
                    <td><input aria-label={`Elemento ${i + 1}`} style={{ textAlign: 'left', minWidth: 120 }} value={m.elemento} onChange={(e) => alterarLinha(i, { elemento: e.target.value })} placeholder="Viga V3" /></td>
                    <td><input aria-label={`Local ${i + 1}`} style={{ textAlign: 'left', minWidth: 140 }} value={m.local} onChange={(e) => alterarLinha(i, { local: e.target.value })} placeholder="Térreo, eixo B" /></td>
                    <td><input aria-label={`Manifestação ${i + 1}`} style={{ textAlign: 'left', minWidth: 240 }} value={m.descricao} onChange={(e) => alterarLinha(i, { descricao: e.target.value })} placeholder="Fissura inclinada no apoio" /></td>
                    <td><input aria-label={`Abertura ${i + 1}`} style={{ textAlign: 'left', minWidth: 96 }} value={m.abertura} onChange={(e) => alterarLinha(i, { abertura: e.target.value })} placeholder="0,40 mm" /></td>
                    <td>
                      <select aria-label={`Gravidade ${i + 1}`} style={{ minWidth: 110 }} value={m.gravidade} onChange={(e) => alterarLinha(i, { gravidade: e.target.value as Gravidade })}>
                        <option value="">—</option>
                        {(Object.keys(GRAVIDADE) as (keyof typeof GRAVIDADE)[]).map((g) => <option key={g} value={g}>{GRAVIDADE[g]}</option>)}
                      </select>
                    </td>
                    <td><button type="button" className="btn btn-link" onClick={() => alterar({ manifestacoes: d.manifestacoes.filter((_, k) => k !== i) })}>Remover</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="acoes">
          <button type="button" className="btn btn-secundario" disabled={d.manifestacoes.length >= 60} onClick={() => alterar({ manifestacoes: [...d.manifestacoes, { ...MANIFESTACAO_VAZIA }] })}>Adicionar manifestação</button>
        </div>

        <h2>Análise, conclusão e recomendações</h2>
        <div className="campo">
          <label htmlFor="e-ana">Análise e verificações</label>
          <textarea id="e-ana" rows={6} value={d.analiseTexto} onChange={(e) => alterar({ analiseTexto: e.target.value })} placeholder="Cargas consideradas, verificações feitas (NBR 6118, 6120, 8681), recálculo dos pontos críticos e hipóteses para as causas." />
        </div>
        <div className="campos">
          <div className="campo">
            <label htmlFor="e-sit">Situação da estrutura</label>
            <select id="e-sit" value={d.situacao} onChange={(e) => alterar({ situacao: e.target.value as Situacao })}>
              <option value="">A definir pelo responsável técnico</option>
              {(Object.keys(SITUACAO) as (keyof typeof SITUACAO)[]).map((s) => <option key={s} value={s}>{SITUACAO[s]}</option>)}
            </select>
          </div>
        </div>
        <div className="campo">
          <label htmlFor="e-con">Conclusão</label>
          <textarea id="e-con" rows={5} value={d.conclusaoTexto} onChange={(e) => alterar({ conclusaoTexto: e.target.value })} />
        </div>
        <div className="campo">
          <label htmlFor="e-rec">Recomendações e medidas corretivas</label>
          <textarea id="e-rec" rows={5} value={d.recomendacoesTexto} onChange={(e) => alterar({ recomendacoesTexto: e.target.value })} />
        </div>
        <div className="campo">
          <label htmlFor="e-lim">Limitações e pendências</label>
          <textarea id="e-lim" rows={5} value={d.limitacoesTexto} placeholder={LIMITACOES_PADRAO} onChange={(e) => alterar({ limitacoesTexto: e.target.value })} />
          <button type="button" className="btn btn-link" onClick={() => alterar({ limitacoesTexto: LIMITACOES_PADRAO })}>Usar texto padrão</button>
        </div>

        <h2>Responsável e assinatura</h2>
        <div className="campos">
          <div className="campo"><label htmlFor="e-art">ART (CREA/TO)</label><input id="e-art" value={d.art} onChange={(e) => alterar({ art: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-data">Data do laudo</label><input id="e-data" type="date" value={d.dataLaudo} onChange={(e) => alterar({ dataLaudo: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-rn">Responsável técnico</label><input id="e-rn" value={d.responsavelNome} onChange={(e) => alterar({ responsavelNome: e.target.value })} /></div>
          <div className="campo"><label htmlFor="e-rr">Registro no conselho</label><input id="e-rr" value={d.responsavelRegistro} onChange={(e) => alterar({ responsavelRegistro: e.target.value })} /></div>
        </div>
        <div className="campo"><label htmlFor="e-obs">Observações internas (não aparecem no laudo)</label><textarea id="e-obs" rows={2} value={d.observacoes} onChange={(e) => alterar({ observacoes: e.target.value })} /></div>

        <div className="acoes">
          <button className="btn btn-primario" type="submit" disabled={ocupado}>Salvar laudo</button>
        </div>
      </form>

      <AnexosLaudo laudoId={id} anexos={anexos} recarregar={recarregar} erroCarga={erroCarga} />

      <FolhaLaudo
        tipo="Laudo estrutural"
        numero={numero}
        data={d.dataLaudo ? formatarData(d.dataLaudo) : undefined}
        titulo={d.obraNome ? `Laudo estrutural – ${d.obraNome}` : 'Laudo estrutural'}
        sub={d.sistemaEstrutural || undefined}
        resumo={[['Data da vistoria', d.dataVistoria ? formatarData(d.dataVistoria) : ''], ['Situação', situacao], ['ART', d.art]]}
        partes={[
          ['Cliente', [d.solicitanteNome, d.solicitanteDocumento && `CPF/CNPJ ${d.solicitanteDocumento}`].filter(Boolean).join(' · ')],
          ['Edificação e endereço', [d.obraNome, d.endereco, d.cep && `CEP ${d.cep}`, d.cidade && `${d.cidade}${d.uf ? ` - ${d.uf}` : ''}`].filter(Boolean).join('; ')],
        ]}
        secoes={[
          { titulo: 'Objeto e escopo', conteudo: texto(d.objetoTexto) },
          { titulo: 'Documentos analisados', conteudo: texto(d.documentosTexto) },
          { titulo: 'Características da estrutura', conteudo: caracteristicas.some(([, v]) => v.trim()) ? <QuadroLaudo linhas={caracteristicas} /> : null },
          {
            titulo: 'Vistoria e manifestações',
            conteudo: d.vistoriaTexto.trim() || manifestacoes.length ? (
              <>
                {texto(d.vistoriaTexto)}
                {manifestacoes.length > 0 && (
                  <table className="tabela">
                    <thead><tr><th>Elemento</th><th>Local</th><th>Manifestação</th><th>Abertura</th><th>Gravidade</th></tr></thead>
                    <tbody>
                      {manifestacoes.map((m, i) => (
                        <tr key={i}><td>{m.elemento}</td><td>{m.local}</td><td>{m.descricao}</td><td>{m.abertura}</td><td>{m.gravidade ? GRAVIDADE[m.gravidade] : ''}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            ) : null,
          },
          { titulo: 'Análise e verificações', conteudo: texto(d.analiseTexto) },
          {
            titulo: 'Conclusão',
            conteudo: situacao || d.conclusaoTexto.trim() ? (
              <>
                {situacao && <p><strong>Situação: {situacao}.</strong></p>}
                {texto(d.conclusaoTexto)}
              </>
            ) : null,
          },
          { titulo: 'Recomendações', conteudo: texto(d.recomendacoesTexto) },
          { titulo: 'Limitações e pendências', conteudo: <TextoLaudo texto={limitacoes} /> },
        ]}
        cidade={d.cidade}
        dataLaudo={d.dataLaudo}
        art={d.art}
        responsavel={d.responsavelNome}
        registro={d.responsavelRegistro}
        laudoId={id}
        anexos={anexos}
      />
    </>
  );
}
