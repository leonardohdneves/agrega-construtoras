// Área do terceirizado: as ordens de serviço dos contratos dele e a própria conta. Nada mais do sistema.
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, formatarData } from '../api';
import { useSessao } from '../sessao';
import { Conta } from './Conta';

type Os = {
  id: string; codigo: string; status: 'liberada' | 'em_execucao' | 'concluida'; nova: boolean; obra: string; eapCodigo: string; servico: string;
  quantidade: number | null; unidade: string; prazo: string | null; contratoNumero: number; problema: string | null; conclusaoInformada: boolean;
};

export function PortalTerceiro() {
  const { usuario, sair } = useSessao();
  const local = useLocation();
  const conta = local.pathname === '/conta' || !!usuario?.senhaProvisoria;
  return (
    <div style={{ maxWidth: 640, margin: '0 auto', padding: 16 }}>
      <div className="acoes nao-imprimir" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <b>{usuario?.nome}</b>
        <span className="acoes">
          <Link to={conta ? '/' : '/conta'}>{conta ? 'Minhas OS' : 'Minha conta'}</Link>
          <button className="btn btn-link" type="button" onClick={() => sair()}>Sair</button>
        </span>
      </div>
      {conta ? <Conta /> : <MinhasOs />}
    </div>
  );
}

function MinhasOs() {
  const [lista, setLista] = useState<Os[] | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [texto, setTexto] = useState<{ id: string; acao: 'problema' | 'concluir'; valor: string } | null>(null);

  const carregar = useCallback(() => api<{ os: Os[] }>('/terceiro/os').then((r) => setLista(r.os)).catch((e) => setErro((e as Error).message)), []);
  useEffect(() => {
    carregar();
  }, [carregar]);

  async function enviar(id: string, acao: 'iniciar' | 'problema' | 'concluir', corpo: Record<string, string> = {}) {
    setErro('');
    setOcupado(true);
    try {
      await api(`/terceiro/os/${id}/${acao}`, { metodo: 'POST', corpo });
      setTexto(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <>
      <h1 style={{ fontSize: 22 }}>Minhas ordens de serviço</h1>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {!lista ? (
        !erro && <p className="muted">Carregando…</p>
      ) : lista.length === 0 ? (
        <p className="muted">Nenhuma ordem de serviço liberada para os seus contratos.</p>
      ) : (
        lista.map((o) => (
          <section className="card" key={o.id}>
            <span className={`selo ${o.status === 'concluida' ? 'selo-ok' : o.status === 'em_execucao' ? 'selo-aviso' : 'selo-neutro'}`}>
              {o.status === 'concluida' ? 'Concluída' : o.status === 'em_execucao' ? 'Em execução' : o.nova ? 'Nova' : 'Liberada'}
            </span>{' '}
            <span className="mono">{o.codigo}</span>
            <div style={{ fontWeight: 600, marginTop: 6 }}>{o.eapCodigo} {o.servico}</div>
            <div>{o.quantidade === null ? '' : `${o.quantidade.toLocaleString('pt-BR')} ${o.unidade}`}{o.prazo ? ` · prazo ${formatarData(o.prazo)}` : ''}</div>
            <div className="small muted">{o.obra} · contrato {String(o.contratoNumero).padStart(4, '0')}</div>
            {o.problema && <div className="alerta alerta-aviso" style={{ marginTop: 8 }}>Problema enviado: {o.problema}</div>}
            {o.conclusaoInformada && o.status !== 'concluida' && <div className="alerta alerta-info" style={{ marginTop: 8 }}>Conclusão informada. Aguardando a conferência da obra.</div>}
            {texto?.id === o.id ? (
              <div className="campo" style={{ marginTop: 8 }}>
                <label htmlFor={`t-${o.id}`}>{texto.acao === 'problema' ? 'Qual é o problema?' : 'Observação (opcional)'}</label>
                <textarea id={`t-${o.id}`} rows={3} maxLength={500} value={texto.valor} onChange={(e) => setTexto({ ...texto, valor: e.target.value })} />
                <div className="acoes">
                  <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => enviar(o.id, texto.acao, texto.acao === 'problema' ? { texto: texto.valor } : { observacao: texto.valor })}>
                    {texto.acao === 'problema' ? 'Enviar problema' : 'Informar que terminei'}
                  </button>
                  <button className="btn btn-secundario" type="button" onClick={() => setTexto(null)}>Cancelar</button>
                </div>
              </div>
            ) : (
              o.status !== 'concluida' && !o.conclusaoInformada && (
                <div className="acoes" style={{ marginTop: 10 }}>
                  {o.status === 'liberada' ? (
                    <button className="btn btn-primario" type="button" disabled={ocupado} onClick={() => enviar(o.id, 'iniciar')}>Conferi, iniciar</button>
                  ) : (
                    <button className="btn btn-primario" type="button" onClick={() => setTexto({ id: o.id, acao: 'concluir', valor: '' })}>Informar conclusão</button>
                  )}
                  <button className="btn btn-secundario" type="button" onClick={() => setTexto({ id: o.id, acao: 'problema', valor: o.problema ?? '' })}>Apontar problema</button>
                </div>
              )
            )}
          </section>
        ))
      )}
    </>
  );
}
