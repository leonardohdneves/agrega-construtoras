import { useEffect, useState } from 'react';
import { api, formatarDataHora } from '../api';

// Janela "Enviar ao cliente": destinatários, assunto, mensagem (com sugestão da IA) e histórico de envios da visita.
type Envio = { id: string; para: string[]; situacao: string; enviadoEm: string; enviadoPor: string | null };
type Info = {
  cliente: { nome: string; email: string | null; empresa: boolean } | null;
  contato: { nome: string | null; email: string } | null;
  anteriores: string[];
  envios: Envio[];
  donoAssinou: boolean;
  emailAtivo: boolean;
  ambienteTeste?: boolean;
  iaAtiva: boolean;
  assuntoPadrao: string;
  meuEmail: string;
};

export function EnviarRelatorioVisita({ obraId, visitaId, aoFechar, aoEnviar }: { obraId: string; visitaId: string; aoFechar: () => void; aoEnviar: (msg: string) => void }) {
  const base = `/eng/obras/${obraId}/visitas/${visitaId}`;
  const [info, setInfo] = useState<Info | null>(null);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [outros, setOutros] = useState('');
  const [copia, setCopia] = useState(false);
  const [assunto, setAssunto] = useState('');
  const [mensagem, setMensagem] = useState('');
  const [tom, setTom] = useState<'formal' | 'direto' | 'amigavel'>('formal');
  const [geradoPorIa, setGeradoPorIa] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  // Contato do cliente na obra (nome e e-mail), salvo para as próximas visitas.
  const [novoContato, setNovoContato] = useState({ nome: '', email: '' });

  function carregar() {
    return api<Info>(`${base}/envio`).then((r) => {
      setInfo(r);
      setMarcados((m) => (m.length ? m : r.contato ? [r.contato.email] : r.cliente?.email ? [r.cliente.email] : []));
      setAssunto((a) => a || r.assuntoPadrao);
    }).catch((e) => setErro((e as Error).message));
  }
  useEffect(() => { void carregar(); }, [obraId, visitaId]);

  const digitados = outros.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const destinatarios = [...new Set([...marcados, ...digitados])];

  async function gerarComIa() {
    setErro('');
    setGerando(true);
    try {
      const r = await api<{ assunto: string; mensagem: string }>(`${base}/mensagem-ia`, { metodo: 'POST', corpo: { tom, destinatario: info?.contato?.nome ?? info?.cliente?.nome ?? null, destinatarioEmpresa: !info?.contato?.nome && !!info?.cliente?.empresa } });
      setAssunto(r.assunto);
      setMensagem(r.mensagem);
      setGeradoPorIa(true);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setGerando(false);
    }
  }

  async function salvarContato() {
    setErro('');
    try {
      await api(`/eng/obras/${obraId}/contato-cliente`, { metodo: 'PUT', corpo: { nome: novoContato.nome || null, email: novoContato.email || null } });
      setNovoContato({ nome: '', email: '' });
      setMarcados([]);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function enviar() {
    setErro('');
    setEnviando(true);
    try {
      await api(`${base}/enviar`, { metodo: 'POST', corpo: { para: destinatarios, copiaParaMim: copia, assunto, mensagem: mensagem.trim() || null } });
      aoEnviar(`Relatório enviado para ${destinatarios.join(' e ')}.`);
    } catch (e) {
      setErro((e as Error).message);
      void carregar();
    } finally {
      setEnviando(false);
    }
  }

  const alternar = (email: string) => setMarcados((m) => (m.includes(email) ? m.filter((x) => x !== email) : [...m, email]));

  return (
    <div className="janela-fundo" role="dialog" aria-modal="true" aria-label="Enviar relatório ao cliente">
      <div className="janela">
        <h2>Enviar relatório ao cliente</h2>
        <p className="small muted" style={{ marginTop: 0 }}>O cliente recebe um e-mail com a marca Agrega e o link do relatório (fotos e assinaturas), que ele pode salvar em PDF.</p>
        {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
        {!info && !erro && <p className="muted">Carregando…</p>}
        {info && (
          <>
            {info.ambienteTeste && <div className="alerta alerta-aviso">No ambiente de teste nenhuma mensagem sai. Você pode preparar o envio e conferir o texto.</div>}
            {!info.emailAtivo && !info.ambienteTeste && <div className="alerta alerta-aviso">O envio de e-mail ainda não está ativo neste ambiente (falta configurar o Resend). Você pode preparar o envio, mas ele só sai depois.</div>}
            {!info.donoAssinou && <div className="alerta alerta-aviso">O dono da obra ainda não assinou esta visita. Você pode enviar assim mesmo, ou gerar o link de assinatura antes.</div>}

            <label>Destinatários</label>
            {info.contato && (
              <label className="envio-dest">
                <input type="checkbox" checked={marcados.includes(info.contato.email)} onChange={() => alternar(info.contato!.email)} />
                <span><b>{info.contato.nome || 'Cliente da obra'}</b> · contato da obra<br /><span className="small muted">{info.contato.email}</span></span>
              </label>
            )}
            {info.cliente?.email && info.cliente.email !== info.contato?.email && (
              <label className="envio-dest">
                <input type="checkbox" checked={marcados.includes(info.cliente.email)} onChange={() => alternar(info.cliente!.email!)} />
                <span><b>{info.cliente.nome}</b> · cliente do contrato<br /><span className="small muted">{info.cliente.email} · do cadastro de clientes</span></span>
              </label>
            )}
            {info.cliente && !info.cliente.email && !info.contato && (
              <div className="alerta alerta-aviso">O cadastro do cliente {info.cliente.nome} não tem e-mail. Cadastre o e-mail em Clientes ou informe um contato abaixo.</div>
            )}
            {info.anteriores.filter((e) => e !== info.cliente?.email).map((e) => (
              <label key={e} className="envio-dest">
                <input type="checkbox" checked={marcados.includes(e)} onChange={() => alternar(e)} />
                <span>{e}<br /><span className="small muted">usado em envio anterior desta obra</span></span>
              </label>
            ))}
            <div className="campo" style={{ marginTop: 8 }}>
              <label htmlFor="env-outros">Outros e-mails (separe por vírgula)</label>
              <input id="env-outros" value={outros} onChange={(e) => setOutros(e.target.value)} placeholder="cliente@empresa.com.br" />
            </div>
            {!info.contato && (
              <details style={{ margin: '8px 0' }}>
                <summary className="small">Salvar um contato do cliente nesta obra</summary>
                <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                  <input aria-label="Nome do contato" placeholder="Nome" value={novoContato.nome} onChange={(e) => setNovoContato({ ...novoContato, nome: e.target.value })} />
                  <input aria-label="E-mail do contato" placeholder="E-mail" value={novoContato.email} onChange={(e) => setNovoContato({ ...novoContato, email: e.target.value })} />
                  <button className="btn" type="button" onClick={() => void salvarContato()} disabled={!novoContato.email}>Salvar contato</button>
                </div>
              </details>
            )}
            <label className="envio-dest" style={{ borderBottom: 0 }}>
              <input type="checkbox" checked={copia} onChange={(e) => setCopia(e.target.checked)} />
              <span>Enviar uma cópia para mim ({info.meuEmail})</span>
            </label>

            <div className="campo">
              <label htmlFor="env-assunto">Assunto</label>
              <input id="env-assunto" value={assunto} onChange={(e) => setAssunto(e.target.value)} maxLength={200} />
            </div>
            <div className="campo">
              <label htmlFor="env-msg" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>Mensagem (opcional, aparece antes do resumo)</span>
                {info.iaAtiva && (
                  <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                    <select aria-label="Tom da mensagem" value={tom} onChange={(e) => setTom(e.target.value as typeof tom)}>
                      <option value="formal">Formal</option>
                      <option value="direto">Direto</option>
                      <option value="amigavel">Amigável</option>
                    </select>
                    <button className="btn btn-ia" type="button" onClick={() => void gerarComIa()} disabled={gerando}>
                      {gerando ? 'Gerando…' : geradoPorIa ? '↻ Gerar de novo' : '✨ Preencher com IA'}
                    </button>
                  </span>
                )}
              </label>
              <textarea id="env-msg" rows={6} maxLength={2000} value={mensagem} onChange={(e) => setMensagem(e.target.value)} placeholder="Escreva uma mensagem ao cliente, ou use a IA a partir das anotações da visita." />
              {geradoPorIa && <span className="small muted">Texto sugerido pela IA a partir das anotações. Revise antes de enviar.</span>}
            </div>

            <div className="acoes" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button className="btn" type="button" onClick={aoFechar}>Cancelar</button>
              <button className="btn btn-primario" type="button" onClick={() => void enviar()} disabled={enviando || !destinatarios.length || assunto.trim().length < 3 || !info.emailAtivo}>
                {enviando ? 'Enviando…' : `Enviar para ${destinatarios.length} ${destinatarios.length === 1 ? 'pessoa' : 'pessoas'}`}
              </button>
            </div>

            {info.envios.length > 0 && (
              <>
                <h3 style={{ marginTop: 18 }}>Envios desta visita</h3>
                <table className="tabela">
                  <thead><tr><th>Quando</th><th>Para</th><th>Por</th><th>Situação</th></tr></thead>
                  <tbody>
                    {info.envios.map((e) => (
                      <tr key={e.id}>
                        <td>{formatarDataHora(e.enviadoEm)}</td>
                        <td>{e.para.join(', ')}</td>
                        <td>{e.enviadoPor ?? '—'}</td>
                        <td><span className={`selo ${e.situacao === 'enviado' ? 'selo-ok' : 'selo-perigo'}`}>{e.situacao === 'enviado' ? 'Enviado' : 'Falhou'}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
