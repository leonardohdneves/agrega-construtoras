// Lista de unidades do cadastro (Engenharia › Unidades), no lugar da digitação livre.
import { useEffect, useState, type CSSProperties } from 'react';
import { api } from '../api';

export type Unidade = { id: string; sigla: string; nome: string; apelidos: string[]; ativo: boolean; usos: number };

let cache: Promise<Unidade[]> | null = null;
let quando = 0;
/** Várias linhas na mesma tela dividem uma só consulta; a lista é renovada depois de alguns segundos. */
export function carregarUnidades(): Promise<Unidade[]> {
  if (!cache || Date.now() - quando > 15_000) {
    quando = Date.now();
    cache = api<{ unidades: Unidade[] }>('/eng/unidades').then((r) => r.unidades);
    cache.catch(() => (cache = null));
  }
  return cache;
}
export const esquecerUnidades = () => (cache = null);

export function SelectUnidade({ id, value, onChange, style, 'aria-label': rotulo }: { id?: string; value: string; onChange: (sigla: string) => void; style?: CSSProperties; 'aria-label'?: string }) {
  const [unidades, setUnidades] = useState<Unidade[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  useEffect(() => {
    carregarUnidades().then(setUnidades).catch(() => setFalhou(true));
  }, []);

  // Sem acesso ao cadastro, não trava o formulário: volta a digitar.
  if (falhou) return <input id={id} aria-label={rotulo} maxLength={20} value={value} style={style} onChange={(e) => onChange(e.target.value)} />;

  const alvo = value.trim().toLowerCase();
  // Grafia antiga ou apelido (ex.: "BR") aparece como a unidade do cadastro, sem mudar o valor sozinho.
  const doCadastro = (unidades ?? []).find((u) => u.ativo && u.sigla.toLowerCase() === alvo);
  return (
    <select id={id} aria-label={rotulo} value={doCadastro ? doCadastro.sigla : value} style={style} onChange={(e) => onChange(e.target.value)}>
      <option value="">Escolha a unidade</option>
      {value && !doCadastro && <option value={value}>{value} (fora do cadastro)</option>}
      {(unidades ?? []).filter((u) => u.ativo).map((u) => (
        <option key={u.id} value={u.sigla}>{u.sigla}{u.nome ? ` · ${u.nome}` : ''}</option>
      ))}
    </select>
  );
}
