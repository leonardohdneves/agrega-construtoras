import { useState, type KeyboardEvent } from 'react';
import { normalizaBusca } from './SeletorBusca';

export type OpcaoMultipla = { id: string; rotulo: string; detalhe?: string; busca?: string };

/**
 * Escolha de várias opções por digitação: o que se digita filtra a lista a cada tecla, clicar (ou Enter, na primeira)
 * adiciona, e as escolhidas ficam como etiquetas com botão de remover.
 */
export function SeletorMultiplo({
  id,
  label,
  opcoes,
  selecionados,
  onChange,
  max,
  placeholder = 'Digite o nome para buscar',
  vazio = 'Nenhum escolhido ainda.',
}: {
  id: string;
  label: string;
  opcoes: OpcaoMultipla[];
  selecionados: string[];
  onChange: (ids: string[]) => void;
  max?: number;
  placeholder?: string;
  vazio?: string;
}) {
  const [busca, setBusca] = useState('');
  const termos = normalizaBusca(busca).split(/\s+/).filter(Boolean);
  const cheio = max !== undefined && selecionados.length >= max;
  const resultados = termos.length === 0 ? [] : opcoes.filter((o) => !selecionados.includes(o.id) && termos.every((t) => normalizaBusca(o.busca ?? `${o.rotulo} ${o.detalhe ?? ''}`).includes(t)));
  const escolhidas = selecionados.map((s) => opcoes.find((o) => o.id === s)).filter((o): o is OpcaoMultipla => !!o);

  function adicionar(opcaoId: string) {
    if (cheio) return;
    onChange([...selecionados, opcaoId]);
    setBusca('');
  }
  function aoTeclar(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault(); // Enter não envia o formulário: adiciona o primeiro resultado
      if (resultados[0]) adicionar(resultados[0].id);
    } else if (e.key === 'Escape') setBusca('');
  }

  return (
    <div className="campo">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="search" autoComplete="off" value={busca} placeholder={cheio ? `Limite de ${max} atingido` : placeholder} disabled={cheio} onChange={(e) => setBusca(e.target.value)} onKeyDown={aoTeclar} aria-controls={`${id}-resultados`} />
      {termos.length > 0 && (
        resultados.length === 0 ? (
          <p className="small muted" style={{ margin: '4px 0' }}>Nenhum fornecedor encontrado para a busca.</p>
        ) : (
          <ul id={`${id}-resultados`} aria-label={`Resultados para ${label.toLowerCase()}`} style={{ listStyle: 'none', margin: '4px 0', padding: 0, maxHeight: 240, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, background: 'var(--surface-card)' }}>
            {resultados.slice(0, 30).map((o) => (
              <li key={o.id}>
                <button type="button" className="btn btn-link" onClick={() => adicionar(o.id)} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', minHeight: 0, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                  {o.rotulo}
                  {o.detalhe && <span className="small muted" style={{ display: 'block', marginTop: 2 }}>{o.detalhe}</span>}
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      <p className="small muted" style={{ margin: '6px 0 4px' }} role="status">
        {escolhidas.length}{max !== undefined ? ` de ${max}` : ''} selecionado(s).{escolhidas.length === 0 ? ` ${vazio}` : ''}
      </p>
      {escolhidas.length > 0 && (
        <ul aria-label="Escolhidos" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {escolhidas.map((o) => (
            <li key={o.id} className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>{o.rotulo}</span>
              <button type="button" className="btn btn-link" aria-label={`Remover ${o.rotulo}`} onClick={() => onChange(selecionados.filter((x) => x !== o.id))} style={{ minHeight: 0, padding: '0 4px' }}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
