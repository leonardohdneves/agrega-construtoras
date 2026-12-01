// Filtro padrão das listas: pílulas (com contador quando ele é exato) e busca ao lado.
type Opcao = { id: string; texto: string; n?: number };

export function FiltroLista({ opcoes, valor, aoMudar, busca, aoBuscar, placeholder }: { opcoes: Opcao[]; valor: string; aoMudar: (id: string) => void; busca: string; aoBuscar: (texto: string) => void; placeholder: string }) {
  return (
    <div className="filtro-lista nao-imprimir">
      <div className="filtros" role="group" aria-label="Situação">
        {opcoes.map((o) => (
          <button key={o.id} type="button" aria-pressed={valor === o.id} className={`chip ${valor === o.id ? 'chip-ativo' : ''}`} onClick={() => aoMudar(o.id)}>
            {o.texto}
            {o.n !== undefined && <span className="mono"> {o.n}</span>}
          </button>
        ))}
      </div>
      <input type="search" aria-label={placeholder} placeholder={placeholder} value={busca} onChange={(e) => aoBuscar(e.target.value)} />
    </div>
  );
}

const limpar = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Todas as palavras digitadas aparecem em algum dos campos (sem ligar para acentos e maiúsculas). */
export function combina(busca: string, ...campos: (string | number | null | undefined)[]): boolean {
  const alvo = limpar(campos.filter((c) => c !== null && c !== undefined).join(' '));
  return limpar(busca).split(/\s+/).every((p) => alvo.includes(p));
}
