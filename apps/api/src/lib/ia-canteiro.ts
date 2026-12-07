// IA do canteiro (API da Anthropic): sugere o destino das atividades (central e/ou Obra) e analisa o fluxo.
// A IA só recomenda; nada é gravado sem a confirmação do usuário, e a resposta é validada no código.
import { z } from 'zod';
import { ErroIa } from './ia-nota.ts';

const CENTRAL = z.enum(['argamassa', 'carpintaria', 'armacao', 'almoxarifado']);

const esquemaSugestoes = z.object({
  sugestoes: z.array(z.object({ n: z.number().int(), central: CENTRAL.nullable().catch(null), obra: z.boolean().catch(false), motivo: z.string().catch('') })),
});
const esquemaAnalise = z.object({
  resumo: z.string(),
  conflitos: z.array(z.object({ gravidade: z.enum(['alta', 'media', 'baixa']).catch('media'), titulo: z.string(), detalhe: z.string().catch(''), sugestao: z.string().catch('') })),
});
export type AnaliseIa = z.infer<typeof esquemaAnalise>;

/** Primeiro objeto JSON do texto, validado pelo esquema; null se não der. */
export function lerJson<T>(texto: string, esquema: z.ZodType<T, z.ZodTypeDef, unknown>): T | null {
  const ini = texto.indexOf('{');
  const fim = texto.lastIndexOf('}');
  if (ini < 0 || fim < ini) return null;
  try {
    const r = esquema.safeParse(JSON.parse(texto.slice(ini, fim + 1)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

async function pedir<T>(conteudo: string, esquema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T> {
  const chave = process.env.ANTHROPIC_API_KEY?.trim();
  if (!chave) throw new ErroIa('A IA não está configurada.');
  let resp: Response;
  try {
    resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': chave, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL?.trim() || 'claude-sonnet-5-5', max_tokens: 16000, messages: [{ role: 'user', content: conteudo }] }),
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new ErroIa('Não consegui falar com o serviço de IA agora. Tente de novo em instantes.');
  }
  if (!resp.ok) {
    const detalhe = await resp.json().then((j: { error?: { message?: string } }) => j?.error?.message ?? '').catch(() => '');
    console.error(`[ia-canteiro] Anthropic ${resp.status}: ${detalhe}`);
    if (/credit balance/i.test(detalhe)) throw new ErroIa('A conta da IA está sem créditos. Adicione saldo e tente de novo.');
    if (resp.status === 429 || resp.status === 529) throw new ErroIa('O serviço de IA está ocupado. Tente de novo em instantes.');
    throw new ErroIa(`A IA não respondeu (código ${resp.status}).`);
  }
  const corpo = (await resp.json()) as { content?: { type: string; text?: string }[] };
  const lido = lerJson((corpo.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join(''), esquema);
  if (!lido) throw new ErroIa('A IA respondeu fora do formato esperado. Tente de novo.');
  return lido;
}

export async function sugerirDestinosIa(tarefas: { n: number; servico: string; etapa: string }[]) {
  const r = await pedir(
    'Você é engenheiro de planejamento de obras. Para cada serviço abaixo, indique onde ele passa no canteiro:\n' +
      '- "central": central de preparo ("argamassa": produção de argamassa/concreto virado em obra; "carpintaria": fabricação de formas e peças de madeira; ' +
      '"armacao": corte e dobra de aço; "almoxarifado": só separação e entrega de material) ou null se não há preparo em central;\n' +
      '- "obra": true quando há execução em campo (quase todo serviço executado na edificação).\n' +
      'Concreto usinado não passa pela central de argamassa. Responda somente com JSON: {"sugestoes":[{"n":1,"central":"armacao","obra":true,"motivo":"até 12 palavras"}]}\n\n' +
      `Serviços:\n${tarefas.map((t) => `${t.n}. [${t.etapa}] ${t.servico}`).join('\n')}`,
    esquemaSugestoes,
  );
  return r.sugestoes;
}

export async function analisarFluxoIa(dados: unknown): Promise<AnaliseIa> {
  return pedir(
    'Você é engenheiro de obras experiente. Analise o fluxo do canteiro abaixo (atividades do planejamento com destino, ordens de serviço, ' +
      'ciclo dos pavimentos e agenda de grua/guincho, e os avisos já calculados pelo sistema). Aponte conflitos e gargalos entre as centrais, ' +
      'o serviço de campo ("obra") e a subida vertical, com uma ação prática para cada um. Use só o que está nos dados; não invente datas nem equipes. ' +
      'Se faltarem dados para concluir algo, diga. No máximo 8 conflitos, em português simples.\n' +
      'Responda somente com JSON: {"resumo":"...","conflitos":[{"gravidade":"alta|media|baixa","titulo":"...","detalhe":"...","sugestao":"..."}]}\n\n' +
      `Dados:\n${JSON.stringify(dados).slice(0, 60_000)}`,
    esquemaAnalise,
  );
}
