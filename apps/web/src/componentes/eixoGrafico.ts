// Rótulos do eixo dos gráficos do painel gerencial. O eixo usa valores curtos ("R$ 1,5 mi") e a margem esquerda
// cresce com o rótulo mais longo, para nenhum valor ser cortado. A dica do cursor continua com o valor completo.

/** Valor em reais curto para o eixo: R$ 850, R$ 750 mil, R$ 1,25 mi, R$ 2 bi. */
export function formatarMoedaEixo(v: number): string {
  const abs = Math.abs(v);
  const sinal = v < 0 ? '-' : '';
  const num = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  if (abs >= 1e9) return `${sinal}R$ ${num(abs / 1e9)} bi`;
  if (abs >= 1e6) return `${sinal}R$ ${num(abs / 1e6)} mi`;
  if (abs >= 1e3) return `${sinal}R$ ${num(abs / 1e3)} mil`;
  return `${sinal}R$ ${num(abs)}`;
}

/**
 * Margem esquerda (em unidades do viewBox) que cabe o rótulo mais longo do eixo, com a fonte dada.
 * Nunca fica abaixo do mínimo, para o gráfico manter o desenho de antes quando os rótulos são curtos.
 */
export function margemEsquerdaEixo(rotulos: string[], tamanhoFonte = 12, minimo = 74): number {
  const maior = Math.max(0, ...rotulos.map((r) => r.length));
  // ~0,62 da altura da fonte por caractere, mais o recuo de 10 entre o texto e o gráfico e uma folga de 6.
  return Math.max(minimo, Math.ceil(maior * tamanhoFonte * 0.62) + 16);
}

/**
 * Alinhamento do rótulo de um ponto no eixo horizontal: o último ponto alinha pelo fim, para o texto não passar da
 * borda direita (o mês final aparecia cortado). Os demais ficam centralizados no ponto.
 */
export function ancoraRotuloX(i: number, n: number): 'middle' | 'end' {
  return n > 1 && i === n - 1 ? 'end' : 'middle';
}
