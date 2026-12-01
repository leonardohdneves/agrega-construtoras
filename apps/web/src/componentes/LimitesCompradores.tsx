// Gerencial › Aprovações: limite por pedido e teto mensal de cada comprador (definidos pelo dono ou pelo gestor).
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatarData, formatarMoeda, lerNumero } from '../api';

type Comprador = { id: string; nome: string; limite: number | null; tetoMensal: number | null; usadoNoMes: number };
type Aprovado = { id: string; numero: number; comprador: string; fornecedor: string; total: number; aprovadoEm: string };
type Dados = { compradores: Comprador[]; aprovados: Aprovado[] };

const campo = (v: number | null) => (v === null ? '' : v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

function Linha({ c, aoSalvar }: { c: Comprador; aoSalvar: () => void }) {
  const [limite, setLimite] = useState(campo(c.limite));
  const [teto, setTeto] = useState(campo(c.tetoMensal));
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const mudou = limite !== campo(c.limite) || teto !== campo(c.tetoMensal);

  async function salvar() {
    setErro('');
    const l = limite.trim() ? lerNumero(limite) : null;
    const t = teto.trim() ? lerNumero(teto) : null;
    if ((limite.trim() && l === null) || (teto.trim() && t === null)) return setErro('Valor inválido.');
    setOcupado(true);
    try {
      await api(`/ger/compradores/${c.id}`, { metodo: 'PUT', corpo: { limite: l, tetoMensal: t } });
      aoSalvar();
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }

  return (
    <tr>
      <td>
        {c.nome}
        {erro && <div className="small tom-perigo">{erro}</div>}
      </td>
      <td><input aria-label={`Limite por pedido de ${c.nome}`} className="mono" inputMode="decimal" placeholder="Sem limite próprio" value={limite} onChange={(e) => setLimite(e.target.value)} style={{ maxWidth: 160 }} /></td>
      <td><input aria-label={`Teto mensal de ${c.nome}`} className="mono" inputMode="decimal" placeholder="Sem teto" value={teto} onChange={(e) => setTeto(e.target.value)} style={{ maxWidth: 160 }} /></td>
      <td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(c.usadoNoMes)}</td>
      <td><button className="btn btn-link" type="button" disabled={!mudou || ocupado} onClick={salvar}>Salvar</button></td>
    </tr>
  );
}

export function LimitesCompradores() {
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(() => {
    api<Dados>('/ger/compradores').then(setD).catch((e) => setErro((e as Error).message));
  }, []);
  useEffect(carregar, [carregar]);

  return (
    <div className="card tabela-caixa">
      <h2>Limites dos compradores</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        Pedido de compra enviado pelo comprador, até o limite por pedido, sai aprovado. O teto mensal soma o que ele aprovou assim no mês. Sem limite preenchido, vale a regra geral abaixo.
      </p>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {!d ? (
        !erro && <p className="muted">Carregando…</p>
      ) : d.compradores.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>Nenhum usuário ativo com o perfil Comprador.</p>
      ) : (
        <table className="tabela">
          <thead>
            <tr><th>Comprador</th><th>Limite por pedido (R$)</th><th>Teto mensal (R$)</th><th style={{ textAlign: 'right' }}>Usado no mês</th><th /></tr>
          </thead>
          <tbody>
            {d.compradores.map((c) => <Linha key={`${c.id}-${c.limite}-${c.tetoMensal}`} c={c} aoSalvar={carregar} />)}
          </tbody>
        </table>
      )}
      {!!d?.aprovados.length && (
        <>
          <h3>Aprovados pelo limite neste mês</h3>
          <table className="tabela">
            <thead>
              <tr><th>Pedido</th><th>Comprador</th><th>Fornecedor</th><th>Data</th><th style={{ textAlign: 'right' }}>Total</th></tr>
            </thead>
            <tbody>
              {d.aprovados.map((p) => (
                <tr key={p.id}>
                  <td className="mono"><Link to={`/sup/pedidos/${p.id}`}>{String(p.numero).padStart(4, '0')}</Link></td>
                  <td>{p.comprador}</td>
                  <td>{p.fornecedor}</td>
                  <td>{formatarData(p.aprovadoEm.slice(0, 10))}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{formatarMoeda(p.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
