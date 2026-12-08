// Parcelas da proposta em reais e com data: o valor total já está definido; aqui só se divide.
import { useState, type KeyboardEvent } from 'react';
import { formatarMoeda, lerNumero, somarDias } from '../api';

export type ParcelaForm = { descricao: string; vencimento: string; valor: string };

type Intervalo = 'mensal' | 'quinzenal' | 'semanal' | 'dias';
export const dinheiro = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (texto: string) => Math.round((lerNumero(texto) ?? 0) * 100);

/** Mesmo dia nos meses seguintes; dia 31 vira o último dia do mês. */
function somarMeses(data: string, meses: number) {
  const [a, m, d] = data.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m + meses, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + meses, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

/** Divide em partes iguais; a sobra dos centavos fica na última. */
function dividir(total: number, n: number) {
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? total - base * (n - 1) : base));
}

export function ParcelasProposta({ parcelas, totalCentavos, dataBase, aoMudar }: {
  parcelas: ParcelaForm[]; totalCentavos: number; dataBase: string; aoMudar: (p: ParcelaForm[]) => void;
}) {
  const [entrada, setEntrada] = useState('');
  const [numero, setNumero] = useState('');
  const [primeiro, setPrimeiro] = useState('');
  const [intervalo, setIntervalo] = useState<Intervalo>('mensal');
  const [dias, setDias] = useState('30');
  const [aviso, setAviso] = useState('');

  const soma = parcelas.reduce((s, p) => s + centavos(p.valor), 0);
  const falta = totalCentavos - soma;

  const alterar = (i: number, parcial: Partial<ParcelaForm>) => {
    setAviso('');
    aoMudar(parcelas.map((p, k) => (k === i ? { ...p, ...parcial } : p)));
  };

  function gerar() {
    const n = Math.trunc(lerNumero(numero) ?? 0);
    const ent = centavos(entrada);
    const passo = intervalo === 'quinzenal' ? 15 : intervalo === 'semanal' ? 7 : Math.trunc(lerNumero(dias) ?? 0);
    if (totalCentavos <= 0) return setAviso('Informe primeiro o valor da proposta, no bloco acima.');
    if (n < 1 || n > 120) return setAviso('Informe o número de parcelas (1 a 120).');
    if (!primeiro) return setAviso('Marque a data do 1º vencimento.');
    if (ent < 0 || ent >= totalCentavos) return setAviso('A entrada precisa ser menor que o valor total.');
    if (intervalo === 'dias' && passo < 1) return setAviso('Informe de quantos em quantos dias.');
    if (parcelas.length && !window.confirm('Substituir as parcelas já lançadas?')) return;
    const novas = dividir(totalCentavos - ent, n).map((c, i) => ({
      descricao: `Parcela ${i + 1}/${n}`,
      vencimento: intervalo === 'mensal' ? somarMeses(primeiro, i) : somarDias(primeiro, passo * i),
      valor: dinheiro(c),
    }));
    setAviso('');
    aoMudar(ent > 0 ? [{ descricao: 'Entrada', vencimento: dataBase || primeiro, valor: dinheiro(ent) }, ...novas] : novas);
  }

  function dividirOQueFalta() {
    const vazias = parcelas.map((p, i) => (centavos(p.valor) === 0 ? i : -1)).filter((i) => i >= 0);
    if (!vazias.length) return setAviso('Apague o valor das parcelas que quer recalcular (ou adicione uma) e clique de novo.');
    if (falta <= 0) return setAviso('Não sobra valor para dividir.');
    const partes = dividir(falta, vazias.length);
    setAviso('');
    aoMudar(parcelas.map((p, i) => (vazias.includes(i) ? { ...p, valor: dinheiro(partes[vazias.indexOf(i)]) } : p)));
  }

  // Enter nos campos do gerador monta as parcelas em vez de salvar a proposta.
  const aoTeclar = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    gerar();
  };

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, alignItems: 'end', marginBottom: 12 }}>
        <div className="campo">
          <label htmlFor="pc-ent">Entrada (R$)</label>
          <input id="pc-ent" inputMode="decimal" placeholder="0,00" value={entrada} onChange={(e) => setEntrada(e.target.value)} onKeyDown={aoTeclar} />
        </div>
        <div className="campo">
          <label htmlFor="pc-num">Número de parcelas</label>
          <input id="pc-num" inputMode="numeric" value={numero} onChange={(e) => setNumero(e.target.value)} onKeyDown={aoTeclar} />
        </div>
        <div className="campo">
          <label htmlFor="pc-pri">1º vencimento</label>
          <input id="pc-pri" type="date" value={primeiro} onChange={(e) => setPrimeiro(e.target.value)} onKeyDown={aoTeclar} />
        </div>
        <div className="campo">
          <label htmlFor="pc-int">Intervalo</label>
          <select id="pc-int" value={intervalo} onChange={(e) => setIntervalo(e.target.value as Intervalo)}>
            <option value="mensal">Mensal</option>
            <option value="quinzenal">Quinzenal</option>
            <option value="semanal">Semanal</option>
            <option value="dias">A cada N dias</option>
          </select>
        </div>
        {intervalo === 'dias' && (
          <div className="campo">
            <label htmlFor="pc-dias">De quantos em quantos dias</label>
            <input id="pc-dias" inputMode="numeric" value={dias} onChange={(e) => setDias(e.target.value)} onKeyDown={aoTeclar} />
          </div>
        )}
        <div className="campo">
          <button type="button" className="btn btn-secundario" onClick={gerar}>Gerar parcelas</button>
        </div>
      </div>

      {parcelas.length === 0 ? (
        <p className="muted small">Nenhuma parcela. Preencha os campos acima e clique em Gerar parcelas, ou adicione uma a uma.</p>
      ) : (
        <div className="tabela-caixa">
          <table className="tabela tabela-compacta medir-linhas">
            <thead>
              <tr>
                <th>Descrição</th>
                <th>Vencimento</th>
                <th style={{ textAlign: 'right' }}>Valor (R$)</th>
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {parcelas.map((p, i) => (
                <tr key={i}>
                  <td><input aria-label={`Descrição da parcela ${i + 1}`} style={{ minWidth: 140, textAlign: 'left' }} value={p.descricao} onChange={(e) => alterar(i, { descricao: e.target.value })} /></td>
                  <td><input aria-label={`Vencimento da parcela ${i + 1}`} type="date" style={{ minWidth: 150 }} value={p.vencimento} onChange={(e) => alterar(i, { vencimento: e.target.value })} /></td>
                  <td style={{ textAlign: 'right' }}><input aria-label={`Valor da parcela ${i + 1}`} className="mono" inputMode="decimal" style={{ width: 120, textAlign: 'right' }} value={p.valor} onChange={(e) => alterar(i, { valor: e.target.value })} onBlur={() => lerNumero(p.valor) !== null && alterar(i, { valor: dinheiro(centavos(p.valor)) })} /></td>
                  <td><button type="button" className="btn btn-link" aria-label={`Remover parcela ${i + 1}`} onClick={() => aoMudar(parcelas.filter((_, k) => k !== i))}>Remover</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {aviso && <div className="alerta alerta-aviso" role="alert" style={{ marginTop: 8 }}>{aviso}</div>}
      <div className="acoes" style={{ justifyContent: 'space-between', marginTop: 10 }}>
        <div className="acoes">
          <button type="button" className="btn btn-secundario" onClick={() => aoMudar([...parcelas, { descricao: `Parcela ${parcelas.length + 1}`, vencimento: '', valor: '' }])}>Adicionar parcela</button>
          {parcelas.length > 0 && <button type="button" className="btn btn-secundario" onClick={dividirOQueFalta}>Dividir o que falta</button>}
        </div>
        {parcelas.length > 0 && (
          <span className={`alerta ${falta === 0 ? 'alerta-ok' : 'alerta-aviso'}`} role="status" style={{ margin: 0 }}>
            {falta === 0 ? 'As parcelas fecham com o total' : falta > 0 ? `Falta ${formatarMoeda(falta / 100)}` : `Passou ${formatarMoeda(-falta / 100)} do total`}
          </span>
        )}
      </div>
    </div>
  );
}
