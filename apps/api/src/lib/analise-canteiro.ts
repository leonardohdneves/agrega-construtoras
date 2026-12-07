// Avisos de fluxo do canteiro: conflitos entre as centrais, a Obra e a subida vertical, calculados pelo que está
// lançado no planejamento. Regras fixas (sem IA), para aparecerem na hora. Funções puras. Datas em ISO.
import { diasEntre, somarDias } from './acompanhamento.ts';

/** Quantas atividades simultâneas uma central comporta antes do aviso. */
export const LIMITE_SIMULTANEAS = 3;

export type TarefaAnalise = {
  atividade: number;
  descricao: string;
  inicio: string;
  fim: string;
  predecessora: number | null;
  /** Central de preparo, se houver. */
  central: string | null;
  naObra: boolean;
};
export type OsAnalise = { codigo: string; atividade: number | null; descricao: string; destino: string; status: string; prazo: string | null };
export type CicloAnalise = { pavimento: string; ordem: number; etapa: string; inicio: string; fim: string };
export type AgendaAnalise = { equipamento: string; data: string; inicio: string; fim: string; pavimento: string };

export type Aviso = { gravidade: 'perigo' | 'aviso' | 'info'; area: 'planejamento' | 'centrais' | 'obra' | 'vertical'; titulo: string; detalhe: string };

const NOMES: Record<string, string> = { obra: 'Obra', argamassa: 'Argamassa', carpintaria: 'Carpintaria', armacao: 'Armação', almoxarifado: 'Almoxarifado' };
const br = (d: string) => d.split('-').reverse().slice(0, 2).join('/');
const cruzam = (a: { inicio: string; fim: string }, b: { inicio: string; fim: string }) => a.inicio <= b.fim && b.inicio <= a.fim;

/** Maior número de tarefas abertas ao mesmo tempo e o primeiro dia em que isso acontece. */
function pico(lista: TarefaAnalise[]): { n: number; dia: string; tarefas: TarefaAnalise[] } {
  let melhor = { n: 0, dia: '', tarefas: [] as TarefaAnalise[] };
  for (const dia of [...new Set(lista.map((t) => t.inicio))].sort()) {
    const abertas = lista.filter((t) => t.inicio <= dia && dia <= t.fim);
    if (abertas.length > melhor.n) melhor = { n: abertas.length, dia, tarefas: abertas };
  }
  return melhor;
}

const semRepetidos = (avisos: Aviso[]) => [...new Map(avisos.map((a) => [a.titulo + a.detalhe, a])).values()];

export function analisarCanteiro(d: { tarefas: TarefaAnalise[]; os: OsAnalise[]; ciclo: CicloAnalise[]; agenda: AgendaAnalise[]; vertical: boolean; hoje: string }): Aviso[] {
  const avisos: Aviso[] = [];
  const porNumero = new Map(d.tarefas.map((t) => [t.atividade, t]));
  const nome = (t: TarefaAnalise) => `#${t.atividade} ${t.descricao}`;

  const semDestino = d.tarefas.filter((t) => !t.central && !t.naObra && t.fim >= d.hoje);
  if (semDestino.length) avisos.push({ gravidade: 'info', area: 'planejamento', titulo: `${semDestino.length} atividade(s) sem destino no canteiro`, detalhe: `Sem central nem Obra não há cartão nem OS: ${semDestino.slice(0, 5).map(nome).join('; ')}${semDestino.length > 5 ? '…' : ''}.` });

  for (const central of ['argamassa', 'carpintaria', 'armacao', 'almoxarifado']) {
    const p = pico(d.tarefas.filter((t) => t.central === central && t.fim >= d.hoje));
    if (p.n > LIMITE_SIMULTANEAS)
      avisos.push({ gravidade: 'aviso', area: 'centrais', titulo: `${NOMES[central]} com ${p.n} atividades ao mesmo tempo em ${br(p.dia)}`, detalhe: `${p.tarefas.map(nome).join('; ')}. Defina a prioridade ou escalone as datas.` });
  }

  // Passagem de uma central para o campo sem folga: a sucessora começa no dia seguinte ao fim do preparo.
  for (const t of d.tarefas) {
    const p = t.predecessora === null ? undefined : porNumero.get(t.predecessora);
    if (!p || t.inicio < d.hoje || !p.central || !t.naObra || p.atividade === t.atividade) continue;
    if (diasEntre(p.fim, t.inicio) <= 1)
      avisos.push({ gravidade: 'aviso', area: 'obra', titulo: `Sem folga entre ${NOMES[p.central]} e Obra na atividade #${t.atividade}`, detalhe: `${nome(t)} começa em ${br(t.inicio)}, logo após ${nome(p)} (${br(p.fim)}). Um atraso na central para o campo.` });
  }

  // Preparo na central e execução no campo da mesma atividade: o campo não pode andar na frente.
  for (const campo of d.os.filter((o) => o.destino === 'obra' && o.status === 'em_execucao' && o.atividade !== null)) {
    const preparo = d.os.find((o) => o.destino !== 'obra' && o.atividade === campo.atividade && (o.status === 'liberada' || o.status === 'em_execucao'));
    if (preparo) avisos.push({ gravidade: 'perigo', area: 'obra', titulo: `${campo.codigo} em campo antes de terminar o preparo`, detalhe: `${campo.descricao}: a ${preparo.codigo} da ${NOMES[preparo.destino]} ainda não foi concluída.` });
  }
  const atrasadas = d.os.filter((o) => (o.status === 'liberada' || o.status === 'em_execucao') && o.prazo && o.prazo < d.hoje);
  if (atrasadas.length) avisos.push({ gravidade: 'perigo', area: 'obra', titulo: `${atrasadas.length} OS com prazo vencido`, detalhe: atrasadas.map((o) => `${o.codigo} (${NOMES[o.destino]}, ${br(o.prazo!)})`).join('; ') + '.' });

  if (!d.vertical) return semRepetidos(avisos);

  const futuras = d.ciclo.filter((c) => c.fim >= d.hoje);
  const concretagens = futuras.filter((c) => c.etapa === 'concretagem').sort((a, b) => a.inicio.localeCompare(b.inicio));
  for (let i = 1; i < concretagens.length; i++) {
    const [a, b] = [concretagens[i - 1], concretagens[i]];
    if (cruzam(a, b)) avisos.push({ gravidade: 'aviso', area: 'vertical', titulo: `Duas concretagens no mesmo período (${br(b.inicio)})`, detalhe: `${a.pavimento} e ${b.pavimento} disputam concreto, equipe e transporte vertical.` });
  }
  for (const c of futuras) {
    const abaixo = d.ciclo.find((x) => x.ordem === c.ordem - 1 && x.etapa === 'concretagem');
    if (c.etapa === 'formas' && abaixo && c.inicio <= abaixo.fim)
      avisos.push({ gravidade: 'perigo', area: 'vertical', titulo: `Formas do ${c.pavimento} antes da concretagem do pavimento de baixo`, detalhe: `Formas começam em ${br(c.inicio)} e a concretagem do ${abaixo.pavimento} termina em ${br(abaixo.fim)}.` });
  }
  // Concretagem nos próximos 14 dias sem grua nem guincho reservado.
  for (const c of concretagens.filter((x) => x.inicio >= d.hoje && x.inicio <= somarDias(d.hoje, 14))) {
    if (!d.agenda.some((a) => a.pavimento === c.pavimento && a.data >= c.inicio && a.data <= c.fim))
      avisos.push({ gravidade: 'aviso', area: 'vertical', titulo: `Concretagem do ${c.pavimento} sem grua ou guincho agendado`, detalhe: `Prevista para ${br(c.inicio)}. Reserve o equipamento no canteiro vertical.` });
  }
  const agenda = d.agenda.filter((a) => a.data >= d.hoje);
  for (const [i, a] of agenda.entries()) {
    const choque = agenda.slice(i + 1).find((b) => b.equipamento === a.equipamento && b.data === a.data && a.inicio < b.fim && b.inicio < a.fim);
    if (choque) avisos.push({ gravidade: 'perigo', area: 'vertical', titulo: `Conflito de horário no ${a.equipamento} em ${br(a.data)}`, detalhe: `${a.pavimento} (${a.inicio}–${a.fim}) e ${choque.pavimento} (${choque.inicio}–${choque.fim}).` });
  }
  return semRepetidos(avisos);
}
