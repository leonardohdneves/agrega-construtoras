// Escolha do contrato com o cliente ao criar um serviço (obra, acompanhamento por visitas ou laudo).
// Todo serviço precisa de contrato: a lista traz só os contratos vigentes do tipo certo e ainda sem serviço ligado.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';

export type ServicoContrato = 'execucao' | 'acompanhamento' | 'laudo';
type Opcao = { id: string; numero: number; titulo: string; tipoNome: string; cliente: string };

export function SeletorContrato({ servico, valor, aoMudar, id = 'contrato-servico' }: { servico: ServicoContrato; valor: string; aoMudar: (id: string, obrigatorio: boolean) => void; id?: string }) {
  const [opcoes, setOpcoes] = useState<Opcao[] | null>(null);
  const [obrigatorio, setObrigatorio] = useState(true);
  const [erro, setErro] = useState('');
  useEffect(() => {
    setOpcoes(null);
    api<{ obrigatorio: boolean; contratos: Opcao[] }>(`/contratos-servico/disponiveis?servico=${servico}`)
      .then((r) => {
        setOpcoes(r.contratos);
        setObrigatorio(r.obrigatorio);
        aoMudar('', r.obrigatorio);
      })
      .catch((e) => setErro((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servico]);

  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!opcoes) return <p className="muted">Carregando contratos…</p>;
  return (
    <div className="campo">
      <label htmlFor={id}>Contrato com o cliente{obrigatorio ? ' *' : ''}</label>
      <select id={id} value={valor} onChange={(e) => aoMudar(e.target.value, obrigatorio)} required={obrigatorio}>
        <option value="">{opcoes.length ? 'Escolha o contrato…' : 'Nenhum contrato disponível'}</option>
        {opcoes.map((o) => (
          <option key={o.id} value={o.id}>Nº {String(o.numero).padStart(4, '0')} · {o.cliente} · {o.titulo} ({o.tipoNome})</option>
        ))}
      </select>
      {opcoes.length === 0 && (
        <span className="small muted">
          Todo serviço precisa de contrato. <Link to={`/com/contratos/novo?servico=${servico}`}>Cadastrar contrato</Link> ou aceite a proposta em <Link to="/com/propostas">Comercial › Propostas</Link>.
        </span>
      )}
    </div>
  );
}
