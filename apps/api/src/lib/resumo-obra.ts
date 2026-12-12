// Resumo da obra para o Agrega Incorporadoras (somente leitura): avanço físico, Curva S, índices e avanço por etapa.
// Nunca inclui financeiro detalhado, fornecedores nem pessoas. Valores em reais; avanços em % (0 a 100).
import { curvaS, previstoXExecutado, valorExecutadoEm, type AtividadePlan, type Medicao, type NoEap } from './acompanhamento.ts';

type Dados = {
  nosEap: NoEap[];
  custos: Map<string, number>;
  planejado: AtividadePlan[];
  medicoes: Medicao[];
  despesas: { data: string; valor: number }[];
  custoTotal: number;
};

const reais = (centavos: number) => Math.round(centavos) / 100;
const pct = (parte: number, total: number) => (total > 0 ? Math.min(100, Math.max(0, (parte / total) * 100)) : 0);
const um = (n: number) => Math.round(n * 10) / 10;

export function montarResumoObra(
  obra: { id: string; nome: string; cidade: string | null; uf: string | null },
  d: Dados,
  hoje: string,
) {
  const ultima = d.medicoes.reduce((m, x) => (x.data > m ? x.data : m), '');
  const ref = ultima || hoje;
  const executado = ultima ? valorExecutadoEm(d.custos, d.medicoes, ultima) : 0;
  const realizado = d.despesas.filter((x) => x.data <= ref).reduce((s, x) => s + x.valor, 0);
  const inicio = d.planejado.reduce((m, a) => (!m || a.inicio < m ? a.inicio : m), '');
  const fim = d.planejado.reduce((m, a) => (a.fim > m ? a.fim : m), '');

  let curva: { data: string; previsto: number; executado: number | null }[] = [];
  let previstoAtual = 0;
  if (d.planejado.length) {
    const pontos = curvaS({ custos: d.custos, medicoes: d.medicoes, atividades: d.planejado, despesas: d.despesas, de: inicio.slice(0, 8) + '01', ate: fim, hoje });
    curva = pontos.slice(0, 400).map((p) => ({ data: p.data, previsto: um(pct(p.previsto, d.custoTotal)), executado: p.executado === null ? null : um(pct(p.executado, d.custoTotal)) }));
    previstoAtual = pontos.filter((p) => p.data <= ref).slice(-1)[0]?.previsto ?? 0;
  }

  const etapas = previstoXExecutado({ nos: d.nosEap, custos: d.custos, medicoes: d.medicoes, atividades: d.planejado, dataRef: ref })
    .filter((l) => l.nivel === 'etapa')
    .sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }))
    .map((l) => ({ nome: l.descricao, real: um(Math.min(100, l.percentualExecutado)), previsto: um(pct(l.previstoAte, l.custoPrevisto)) }));

  const cpi = realizado > 0 ? executado / realizado : null;
  const spi = previstoAtual > 0 ? executado / previstoAtual : null;
  return {
    obra: { id: obra.id, nome: obra.nome, cidade: obra.cidade ?? '', uf: obra.uf ?? '' },
    geradoEm: new Date().toISOString(),
    avancoFisico: um(pct(executado, d.custoTotal)),
    previstoAteHoje: um(pct(previstoAtual, d.custoTotal)),
    spi: spi === null ? null : Math.round(spi * 100) / 100,
    cpi: cpi === null ? null : Math.round(cpi * 100) / 100,
    inicio,
    terminoPrevisto: fim,
    // Custo direto do orçamento da obra (sem BDI). A projeção usa o índice de custo (CPI) quando há gasto apropriado.
    custoOrcado: reais(d.custoTotal),
    custoProjetado: reais(cpi && cpi > 0 ? d.custoTotal / cpi : d.custoTotal),
    custoGasto: reais(realizado),
    curva,
    etapas,
    // Fotos do diário ainda não são expostas: precisam de endereço público próprio.
    fotos: [] as { url: string; legenda: string; data: string }[],
  };
}
