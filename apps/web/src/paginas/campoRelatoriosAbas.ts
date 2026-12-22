// Abas de Engenharia › Relatórios (Campo). Ordens de serviço e Análise das OS dependem do recurso Centrais de produção;
// sem ele, a página mostra só as Medições físicas, em vez de abrir com o erro do recurso.

export type AbaCampo = 'os' | 'analise' | 'medicoes';

const TODAS: { id: AbaCampo; texto: string; precisaCentrais: boolean }[] = [
  { id: 'os', texto: 'Ordens de serviço', precisaCentrais: true },
  { id: 'analise', texto: 'Análise das OS (IA)', precisaCentrais: true },
  { id: 'medicoes', texto: 'Medições físicas', precisaCentrais: false },
];

/** Abas que o contrato da empresa libera (recursos já efetivos, como vêm em empresa.contrato.recursos). */
export function abasRelatoriosCampo(recursos: readonly string[] | null | undefined): { id: AbaCampo; texto: string }[] {
  const temCentrais = (recursos ?? []).includes('centrais');
  return TODAS.filter((a) => temCentrais || !a.precisaCentrais).map(({ id, texto }) => ({ id, texto }));
}

/** Aba a mostrar: a pedida no endereço, se estiver liberada; senão a primeira liberada. */
export function abaRelatoriosCampo(pedida: string | null, recursos: readonly string[] | null | undefined): AbaCampo {
  const abas = abasRelatoriosCampo(recursos);
  return abas.find((a) => a.id === pedida)?.id ?? abas[0].id;
}
