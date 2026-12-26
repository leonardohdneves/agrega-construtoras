// "O que mudou" de uma linha do registro de atividades: os campos que mudaram entre o antes e o depois, em texto curto.
const IGNORADOS = new Set([
  'id', 'empresa_id', 'empresaId', 'criado_em', 'criadoEm', 'atualizado_em', 'atualizadoEm', 'excluido_em', 'criado_por', 'atualizado_por',
  'senha_hash', 'senha', 'token', 'token_hash', 'chave', 'segredo',
]);
const MAX_CAMPOS = 6;
const MAX_VALOR = 60;

// Os nomes das colunas vêm sem acento; as palavras mais comuns ganham o acento na tela.
const ACENTOS: Record<string, string> = {
  veiculo: 'veículo', numero: 'número', descricao: 'descrição', situacao: 'situação', observacao: 'observação',
  responsavel: 'responsável', codigo: 'código', preco: 'preço', endereco: 'endereço', razao: 'razão', traco: 'traço',
  usuario: 'usuário', funcao: 'função', emissao: 'emissão', previsao: 'previsão', unitario: 'unitário', servico: 'serviço',
  orcamento: 'orçamento', medicao: 'medição', inicio: 'início', termino: 'término', area: 'área', titulo: 'título',
};

function nomeDoCampo(c: string): string {
  const t = c.replace(/_centavos$|Centavos$/, '').replace(/_id$|Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase()
    .split(' ').map((p) => ACENTOS[p] ?? p).join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function valorEmTexto(campo: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'vazio';
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (typeof v === 'number' && /centavos$/i.test(campo)) return (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > MAX_VALOR ? `${s.slice(0, MAX_VALOR)}…` : s;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ehId = (v: unknown) => typeof v === 'string' && UUID.test(v);
const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function resumoAlteracoes(antes: unknown, depois: unknown): string {
  const a = antes && typeof antes === 'object' && !Array.isArray(antes) ? (antes as Record<string, unknown>) : null;
  const d = depois && typeof depois === 'object' && !Array.isArray(depois) ? (depois as Record<string, unknown>) : null;
  if (!a && !d) return '';
  const campos = [...new Set([...Object.keys(a ?? {}), ...Object.keys(d ?? {})])].filter((c) => !IGNORADOS.has(c));
  const partes: string[] = [];
  for (const c of campos) {
    const va = a?.[c];
    const vd = d?.[c];
    if (a && d) {
      if (!(c in d) || igual(va, vd)) continue;
      partes.push(ehId(va) || ehId(vd) ? `${nomeDoCampo(c)}: trocado` : `${nomeDoCampo(c)}: ${valorEmTexto(c, va)} → ${valorEmTexto(c, vd)}`);
    } else {
      const v = d ? vd : va;
      if (v === null || v === undefined || v === '' || typeof v === 'object' || ehId(v)) continue;
      partes.push(`${nomeDoCampo(c)}: ${valorEmTexto(c, v)}`);
    }
  }
  if (partes.length > MAX_CAMPOS) return `${partes.slice(0, MAX_CAMPOS).join('; ')}; e mais ${partes.length - MAX_CAMPOS}`;
  return partes.join('; ');
}
