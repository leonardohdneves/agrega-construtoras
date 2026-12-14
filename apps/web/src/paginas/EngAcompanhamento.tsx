// Engenharia · Acompanhamento de obra: medições físicas por linha da EAP (etapas e subetapas do orçamento e do planejamento).
// Cada medição é uma data. Em cada linha folha informa-se o % acumulado, ou a quantidade executada na unidade do serviço.
import { useEffect, useState, type FormEvent } from 'react';
import { api, ErroApi, formatarMoeda } from '../api';
import { SecaoObra } from './EngSecoes';
import { ROTULO_NIVEL } from './EngObras';

type LinhaPlanilha = {
  id: string; paiId: string | null; nivel: string; codigo: string; descricao: string; folha: boolean;
  unidade: string | null; quantidadeOrcada: number | null; custoDireto: number; percentualAtual: number | null;
};
type MedicaoResumo = { id: string; data: string; descricao: string | null; linhas: number };
type Planilha = { hoje: string; ultimaData: string | null; linhas: LinhaPlanilha[]; medicoes: MedicaoResumo[] };

const dataBr = (iso: string) => iso.split('-').reverse().join('/');
const pct = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`);
const profundidade = (codigo: string) => codigo.split('.').length - 1;

export function EngAcompanhamento() {
  return (
    <SecaoObra titulo="Acompanhamento de obra" ajuda="Registre as medições físicas. Em cada linha da EAP, informe o % executado acumulado ou a quantidade executada na unidade do serviço. As etapas e subetapas são as do orçamento e do planejamento.">
      {(c) => <PainelAcompanhamento obraId={c.obra.id} setErro={c.setErro} />}
    </SecaoObra>
  );
}

function PainelAcompanhamento({ obraId, setErro }: { obraId: string; setErro: (m: string) => void }) {
  const [planilha, setPlanilha] = useState<Planilha | null>(null);
  const [data, setData] = useState('');
  const [descricao, setDescricao] = useState('');
  const [modo, setModo] = useState<'percentual' | 'quantidade'>('percentual');
  const [valores, setValores] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState('');

  async function carregar() {
    try {
      const r = await api<Planilha>(`/eng/obras/${obraId}/acompanhamento/planilha`);
      setPlanilha(r);
      if (!data) setData(r.hoje);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  useEffect(() => {
    setPlanilha(null);
    setValores({});
    carregar();
  }, [obraId]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setAviso('');
    const itens = Object.entries(valores)
      .filter(([, v]) => v.trim() !== '')
      .map(([eapNoId, v]) => {
        const n = Number(v.replace(',', '.'));
        const linha = planilha?.linhas.find((l) => l.id === eapNoId);
        if (!Number.isFinite(n) || n < 0) throw new Error(`Valor inválido em ${linha?.codigo ?? 'uma linha'}.`);
        return modo === 'quantidade' && linha?.unidade ? { eapNoId, quantidade: n } : { eapNoId, percentual: n };
      });
    if (!itens.length) return setErro('Preencha o % ou a quantidade de ao menos uma linha.');
    setOcupado(true);
    try {
      const corpo = { data, descricao: descricao.trim() || null, itens };
      try {
        await api(`/eng/obras/${obraId}/acompanhamento/medicoes`, { metodo: 'POST', corpo });
      } catch (e) {
        // Já há medição na data: pergunta antes de substituir (a API não substitui sem confirmação).
        if (!(e instanceof ErroApi) || !e.dados.jaExiste) throw e;
        if (!window.confirm(`${e.message}\n\nSubstituir a medição de ${dataBr(data)} por esta?`)) return;
        await api(`/eng/obras/${obraId}/acompanhamento/medicoes`, { metodo: 'POST', corpo: { ...corpo, substituir: true } });
      }
      setAviso(`Medição de ${dataBr(data)} registrada com ${itens.length} linha(s).`);
      setValores({});
      setDescricao('');
      await carregar();
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function excluir(m: MedicaoResumo) {
    if (!window.confirm(`Excluir a medição de ${dataBr(m.data)}?`)) return;
    setErro('');
    try {
      await api(`/eng/obras/${obraId}/acompanhamento/medicoes/${m.id}`, { metodo: 'DELETE' });
      await carregar();
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  if (!planilha) return <p className="muted">Carregando…</p>;
  const pendentes = planilha.linhas.filter((l) => l.folha).length;

  return (
    <>
      <ChaveIncorporadoras obraId={obraId} />
      <form className="card form" onSubmit={salvar}>
        <div className="acoes" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0 }}>Nova medição</h2>
            <span className="small muted">
              Última medição: {planilha.ultimaData ? dataBr(planilha.ultimaData) : 'nenhuma'} · {pendentes} linhas de serviço
            </span>
          </div>
          <div className="segmentado" role="group" aria-label="Forma de medição">
            <button type="button" aria-pressed={modo === 'percentual'} className={modo === 'percentual' ? 'ativo' : ''} onClick={() => setModo('percentual')}>% executado</button>
            <button type="button" aria-pressed={modo === 'quantidade'} className={modo === 'quantidade' ? 'ativo' : ''} onClick={() => setModo('quantidade')}>Unidade do serviço</button>
          </div>
        </div>
        <div className="campos" style={{ marginTop: 12 }}>
          <div className="campo">
            <label htmlFor="ac-data">Data da medição</label>
            <input id="ac-data" type="date" value={data} onChange={(e) => setData(e.target.value)} />
          </div>
          <div className="campo" style={{ gridColumn: 'span 2' }}>
            <label htmlFor="ac-desc">Descrição (opcional)</label>
            <input id="ac-desc" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: 3ª medição de outubro" />
          </div>
        </div>
        {aviso && <p className="small" role="status" style={{ marginTop: 8 }}>{aviso}</p>}

        <div style={{ overflowX: 'auto', marginTop: 12 }}>
          <table className="tabela">
            <thead>
              <tr>
                <th>EAP</th>
                <th>Descrição</th>
                <th>Un.</th>
                <th className="num">Qtd. orçada</th>
                <th className="num">Custo direto</th>
                <th className="num">% atual</th>
                <th className="num">{modo === 'quantidade' ? 'Qtd. executada (acumulada)' : '% executado (acumulado)'}</th>
              </tr>
            </thead>
            <tbody>
              {planilha.linhas.map((l) => {
                const usaQuantidade = modo === 'quantidade' && !!l.unidade;
                return (
                  <tr key={l.id} style={l.folha ? undefined : { fontWeight: 600, background: 'var(--surface-sunken, transparent)' }}>
                    <td className="mono small" style={{ paddingLeft: 12 + profundidade(l.codigo) * 14 }}>{l.codigo} <span className="muted">{ROTULO_NIVEL[l.nivel as keyof typeof ROTULO_NIVEL] ?? ''}</span></td>
                    <td>{l.descricao}</td>
                    <td>{l.unidade ?? '—'}</td>
                    <td className="num">{l.quantidadeOrcada === null ? '—' : l.quantidadeOrcada.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</td>
                    <td className="num">{formatarMoeda(l.custoDireto)}</td>
                    <td className="num">{pct(l.percentualAtual)}</td>
                    <td className="num">
                      {l.folha ? (
                        <input
                          aria-label={`${usaQuantidade ? 'Quantidade' : 'Percentual'} executado de ${l.codigo}`}
                          inputMode="decimal"
                          style={{ width: 120, textAlign: 'right' }}
                          value={valores[l.id] ?? ''}
                          placeholder={usaQuantidade ? (l.quantidadeOrcada !== null ? `até ${l.quantidadeOrcada}` : '') : 'até 100'}
                          onChange={(e) => setValores({ ...valores, [l.id]: e.target.value })}
                        />
                      ) : (
                        <span className="muted small">média dos filhos</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="acoes" style={{ marginTop: 12 }}>
          <button className="btn btn-primario" type="submit" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar medição'}</button>
        </div>
      </form>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Medições registradas</h2>
        {planilha.medicoes.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Nenhuma medição ainda.</p>
        ) : (
          <table className="tabela">
            <thead>
              <tr>
                <th>Data</th>
                <th>Descrição</th>
                <th className="num">Linhas</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...planilha.medicoes].reverse().map((m) => (
                <tr key={m.id}>
                  <td>{dataBr(m.data)}</td>
                  <td>{m.descricao ?? '—'}</td>
                  <td className="num">{m.linhas}</td>
                  <td className="acoes"><button className="btn" type="button" onClick={() => excluir(m)}>Excluir</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

type EstadoChave = { ativa: boolean; prefixo?: string; criadaEm?: string; ultimoUsoEm?: string | null; chave?: string };

/** Integração com o Agrega Incorporadoras: chave somente leitura para a incorporadora acompanhar o avanço desta obra. */
function ChaveIncorporadoras({ obraId }: { obraId: string }) {
  const [e, setE] = useState<EstadoChave | null>(null);
  // Erros da chave aparecem dentro do próprio cartão, citando a integração, e nunca na tarja geral da tela de medição.
  const [erroChave, setErroChave] = useState('');
  const setErro = (m: string) => setErroChave(m ? `Integração com o Agrega Incorporadoras: ${m}` : '');
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [semPermissao, setSemPermissao] = useState(false);

  useEffect(() => {
    setE(null);
    setSemPermissao(false);
    setErroChave('');
    api<EstadoChave>(`/eng/obras/${obraId}/chave-acompanhamento`).then(setE).catch((x) => {
      if (x instanceof ErroApi && x.status === 403) setSemPermissao(true);
      else setErro((x as Error).message);
    });
  }, [obraId]);

  async function gerar() {
    if (e?.ativa && !confirm('Gerar uma nova chave desativa a atual. Quem usa a chave atual precisará colar a nova. Continuar?')) return;
    setOcupado(true);
    setCopiado(false);
    try {
      setE(await api<EstadoChave>(`/eng/obras/${obraId}/chave-acompanhamento`, { metodo: 'POST' }));
    } catch (x) {
      setErro((x as Error).message);
    } finally {
      setOcupado(false);
    }
  }
  async function revogar() {
    if (!confirm('Revogar a chave? O Agrega Incorporadoras deixa de ler esta obra imediatamente.')) return;
    setOcupado(true);
    try {
      setE(await api<EstadoChave>(`/eng/obras/${obraId}/chave-acompanhamento`, { metodo: 'DELETE' }));
    } catch (x) {
      setErro((x as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  if (!e && !semPermissao && !erroChave) return null;
  if (!e) {
    return (
      <section className="card" aria-label="Integração com o Agrega Incorporadoras">
        <h2 style={{ margin: 0 }}>Integração com o Agrega Incorporadoras</h2>
        <p className="small muted" style={{ marginTop: 4 }}>
          {semPermissao ? 'Seu perfil não pode gerenciar a chave desta integração. Só o dono ou o gestor da empresa gera e revoga a chave. A medição abaixo não é afetada.' : erroChave}
        </p>
      </section>
    );
  }
  return (
    <section className="card" aria-label="Integração com o Agrega Incorporadoras">
      <h2 style={{ margin: 0 }}>Integração com o Agrega Incorporadoras</h2>
      <p className="small muted" style={{ marginTop: 4 }}>
        A chave de acompanhamento deixa a incorporadora ler o avanço físico, a Curva S e as datas desta obra. É somente leitura: não dá acesso a financeiro, fornecedores nem pessoas.
      </p>
      {erroChave && <p role="alert" className="small" style={{ color: 'var(--erro, #b3261e)' }}>{erroChave}</p>}
      {e.chave && (
        <div role="status" style={{ margin: '10px 0' }}>
          <p className="small" style={{ margin: '0 0 4px' }}><b>Copie agora.</b> Por segurança, esta chave não aparece de novo.</p>
          <code style={{ display: 'block', padding: 8, wordBreak: 'break-all', background: 'var(--fundo-suave, #f2f3f5)', borderRadius: 6 }}>{e.chave}</code>
          <button type="button" className="btn" style={{ marginTop: 6 }} onClick={() => navigator.clipboard?.writeText(e.chave!).then(() => setCopiado(true)).catch(() => {})}>
            {copiado ? 'Copiada' : 'Copiar chave'}
          </button>
        </div>
      )}
      {e.ativa && !e.chave && (
        <p className="small" style={{ margin: '8px 0' }}>
          Chave ativa <code>{e.prefixo}…</code> · criada em {dataBr((e.criadaEm ?? '').slice(0, 10))}
          {e.ultimoUsoEm ? ` · último uso em ${dataBr(e.ultimoUsoEm.slice(0, 10))}` : ' · ainda não usada'}
        </p>
      )}
      <div className="acoes">
        <button type="button" className="btn btn-primario" disabled={ocupado} onClick={gerar}>{e.ativa ? 'Gerar nova chave' : 'Gerar chave de acompanhamento'}</button>
        {e.ativa && <button type="button" className="btn" disabled={ocupado} onClick={revogar}>Revogar</button>}
      </div>
    </section>
  );
}
