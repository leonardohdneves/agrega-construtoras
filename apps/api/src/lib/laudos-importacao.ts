// Importação de laudos por IA: para cada tipo de laudo, a lista de campos que a IA preenche a partir de um
// arquivo (PDF, foto, Word, HTML...). A ferramenta enviada à IA e a limpeza da resposta saem desta mesma lista.
import type { ZodObject, ZodRawShape } from 'zod';

/** s = texto curto, l = texto longo (parágrafos), n = número, i = inteiro, b = sim/não, d = data AAAA-MM-DD, e = uma das opções. */
type Campo = { k: string; t: 's' | 'l' | 'n' | 'i' | 'b' | 'd' | 'e'; d: string; max?: number; op?: string[] };
export type TipoLaudo = 'glp' | 'avaliacao' | 'patologia' | 'estrutural';

const resp: Campo[] = [
  { k: 'art', t: 's', d: 'Número da ART vinculada.', max: 60 },
  { k: 'dataLaudo', t: 'd', d: 'Data de emissão do laudo.' },
  { k: 'responsavelNome', t: 's', d: 'Nome do responsável técnico que assina.', max: 200 },
  { k: 'responsavelRegistro', t: 's', d: 'Registro no conselho (CREA/CAU), como impresso.', max: 120 },
];
const local = (nome: string): Campo[] => [
  { k: nome, t: 's', d: 'Endereço, como impresso.', max: 300 },
  { k: 'cep', t: 's', d: 'CEP.', max: 12 },
  { k: 'cidade', t: 's', d: 'Cidade.', max: 120 },
  { k: 'uf', t: 's', d: 'Sigla da UF, 2 letras.', max: 2 },
];

export const CAMPOS_LAUDO: Record<TipoLaudo, Campo[]> = {
  glp: [
    { k: 'proprietarioNome', t: 's', d: 'Proprietário ou contratante, como impresso.', max: 200 },
    { k: 'proprietarioDocumento', t: 's', d: 'CNPJ ou CPF do proprietário.', max: 30 },
    ...local('enderecoObra'),
    { k: 'instalacao', t: 'e', d: 'Material da tubulação: pex ou galvanizado.', op: ['pex', 'galvanizado'] },
    { k: 'projetoAprovadoCbm', t: 'b', d: 'Projeto aprovado pelo Corpo de Bombeiros.' },
    { k: 'tubulacaoEnvelopada', t: 'b', d: 'Tubulação embutida envelopada (torofita).' },
    { k: 'locaisAplicacao', t: 's', d: 'Locais de aplicação da rede.', max: 300 },
    { k: 'bitola', t: 's', d: 'Bitola(s) utilizada(s), como impressa.', max: 120 },
    { k: 'pressaoEnsaioPsi', t: 'n', d: 'Pressão do ensaio de estanqueidade, em psi.' },
    { k: 'tempoEnsaioHoras', t: 'n', d: 'Tempo do ensaio, em horas.' },
    { k: 'tempoNormativoHoras', t: 'n', d: 'Tempo exigido pela norma, em horas.' },
    { k: 'pressaoTrabalhoKgf', t: 'n', d: 'Pressão normal de trabalho, em kgf/cm².' },
    { k: 'manometroKgf', t: 'n', d: 'Escala do manômetro, em kgf/cm².' },
    { k: 'centralGlp', t: 's', d: 'Descrição da central de GLP, como impressa.', max: 300 },
    { k: 'pontosConsumo', t: 'i', d: 'Número de pontos de utilização.' },
    { k: 'notaPontos', t: 's', d: 'Nota sobre os demais pontos de utilização.', max: 300 },
    { k: 'notasGerais', t: 'l', d: 'Texto da seção de notas gerais, completo.', max: 8000 },
    { k: 'especificacoes', t: 'l', d: 'Texto da seção de especificações do material, completo.', max: 8000 },
    { k: 'conclusao', t: 'l', d: 'Texto da conclusão, completo.', max: 4000 },
    ...resp,
  ],
  patologia: [
    { k: 'proprietarioNome', t: 's', d: 'Proprietário, contratante ou solicitante.', max: 200 },
    { k: 'proprietarioDocumento', t: 's', d: 'CPF ou CNPJ.', max: 30 },
    { k: 'localObra', t: 's', d: 'Nome do condomínio ou da obra.', max: 200 },
    ...local('endereco'),
    { k: 'dataVistoria', t: 'd', d: 'Data da vistoria.' },
    { k: 'problemaTexto', t: 'l', d: 'Texto da seção "O problema" (manifestações observadas).', max: 8000 },
    { k: 'objetoTexto', t: 'l', d: 'Texto da seção "O objeto".', max: 8000 },
    { k: 'vistoriaTexto', t: 'l', d: 'Texto da vistoria realizada.', max: 8000 },
    { k: 'hipoteseTexto', t: 'l', d: 'Texto da hipótese técnica.', max: 8000 },
    { k: 'consideracoesTexto', t: 'l', d: 'Texto das considerações e orientações.', max: 12000 },
    { k: 'conclusaoTexto', t: 'l', d: 'Texto da conclusão.', max: 8000 },
    { k: 'acompanhamentoData', t: 'd', d: 'Data do acompanhamento das correções.' },
    { k: 'acompanhamentoTexto', t: 'l', d: 'Texto do acompanhamento técnico das correções.', max: 8000 },
    ...resp,
  ],
  avaliacao: [
    { k: 'solicitante', t: 's', d: 'Solicitante da avaliação.', max: 200 },
    { k: 'endereco', t: 's', d: 'Endereço do imóvel.', max: 300 },
    { k: 'matricula', t: 's', d: 'Matrícula do imóvel e cartório.', max: 200 },
    { k: 'tipoImovel', t: 's', d: 'Tipo do imóvel (ex.: chácara).', max: 120 },
    { k: 'descricaoImovel', t: 's', d: 'Descrição curta do imóvel.', max: 300 },
    { k: 'areaTerreno', t: 's', d: 'Área do terreno, como impressa.', max: 120 },
    { k: 'areaConstruida', t: 's', d: 'Área construída, como impressa.', max: 120 },
    { k: 'estadoConservacao', t: 's', d: 'Estado de conservação.', max: 60 },
    { k: 'idadeAparente', t: 's', d: 'Idade aparente.', max: 60 },
    { k: 'zoneamento', t: 's', d: 'Zoneamento.', max: 200 },
    { k: 'valorMercado', t: 'n', d: 'Valor de mercado, em reais, só o número.' },
    { k: 'valorMercadoExtenso', t: 's', d: 'Valor de mercado por extenso.', max: 400 },
    { k: 'dataBase', t: 'd', d: 'Data-base da avaliação.' },
    { k: 'resumoTexto', t: 'l', d: 'Resumo e conclusão da avaliação, completos.', max: 12000 },
    ...resp,
  ],
  estrutural: [
    { k: 'solicitanteNome', t: 's', d: 'Cliente, proprietário ou solicitante.', max: 200 },
    { k: 'solicitanteDocumento', t: 's', d: 'CPF ou CNPJ.', max: 30 },
    { k: 'obraNome', t: 's', d: 'Nome da edificação ou da obra.', max: 200 },
    ...local('endereco'),
    { k: 'dataVistoria', t: 'd', d: 'Data da vistoria.' },
    { k: 'objetoTexto', t: 'l', d: 'Objeto e escopo do laudo.', max: 8000 },
    { k: 'documentosTexto', t: 'l', d: 'Documentos e projetos analisados.', max: 4000 },
    { k: 'sistemaEstrutural', t: 's', d: 'Sistema estrutural (ex.: concreto armado, pórticos com lajes nervuradas).', max: 200 },
    { k: 'pavimentos', t: 's', d: 'Número de pavimentos.', max: 60 },
    { k: 'usoEdificacao', t: 's', d: 'Uso da edificação.', max: 200 },
    { k: 'idadeEdificacao', t: 's', d: 'Idade da edificação.', max: 60 },
    { k: 'fck', t: 's', d: 'Resistência do concreto (fck), como impressa.', max: 60 },
    { k: 'tipoAco', t: 's', d: 'Tipo de aço (ex.: CA-50).', max: 60 },
    { k: 'classeAgressividade', t: 's', d: 'Classe de agressividade ambiental.', max: 60 },
    { k: 'vistoriaTexto', t: 'l', d: 'Texto da vistoria e das manifestações observadas.', max: 12000 },
    { k: 'analiseTexto', t: 'l', d: 'Texto da análise e das verificações (cargas, normas, cálculos).', max: 12000 },
    { k: 'situacao', t: 'e', d: 'Situação da estrutura concluída no laudo: sem_anomalias, monitoramento, reparo ou urgente. Só se o laudo disser isso claramente.', op: ['sem_anomalias', 'monitoramento', 'reparo', 'urgente'] },
    { k: 'conclusaoTexto', t: 'l', d: 'Texto da conclusão.', max: 8000 },
    { k: 'recomendacoesTexto', t: 'l', d: 'Texto das recomendações e medidas corretivas.', max: 8000 },
    { k: 'limitacoesTexto', t: 'l', d: 'Texto de limitações, ressalvas e pendências.', max: 4000 },
    ...resp,
  ],
};

const MANIFESTACOES = {
  type: ['array', 'null'],
  description: 'Quadro de manifestações por elemento estrutural (vigas, pilares, lajes...), uma linha por ocorrência, se o laudo tiver.',
  items: {
    type: 'object',
    properties: {
      elemento: { type: 'string', description: 'Elemento (ex.: Viga V3, Pilar P7).' },
      local: { type: 'string', description: 'Localização (pavimento, eixo).' },
      descricao: { type: 'string', description: 'Manifestação observada.' },
      abertura: { type: 'string', description: 'Abertura da fissura, como impressa (ex.: 0,40 mm).' },
      gravidade: { type: 'string', enum: ['menor', 'importante', 'critica', ''] },
    },
  },
};

const NOME_TIPO: Record<TipoLaudo, string> = {
  glp: 'laudo técnico de rede e central de GLP',
  avaliacao: 'relatório técnico de avaliação de imóvel',
  patologia: 'laudo de vistoria técnica de patologia da construção',
  estrutural: 'laudo estrutural (vistoria e análise de estrutura)',
};

export function ferramentaLaudo(tipo: TipoLaudo) {
  const properties: Record<string, unknown> = {};
  for (const c of CAMPOS_LAUDO[tipo]) {
    const base =
      c.t === 'n' ? { type: ['number', 'null'] } : c.t === 'i' ? { type: ['integer', 'null'] } : c.t === 'b' ? { type: ['boolean', 'null'] } :
      c.t === 'e' ? { type: ['string', 'null'], enum: [...(c.op ?? []), null] } : { type: ['string', 'null'] };
    properties[c.k] = { ...base, description: c.t === 'd' ? `${c.d} Formato AAAA-MM-DD.` : c.d };
  }
  if (tipo === 'estrutural') properties.manifestacoes = MANIFESTACOES;
  return {
    name: 'registrar_laudo',
    description: `Registra os campos do ${NOME_TIPO[tipo]} lido. Use null para o que não estiver no documento.`,
    input_schema: { type: 'object', properties, required: [] },
  };
}

export function instrucaoLaudo(tipo: TipoLaudo, nome?: string): string {
  return (
    `Este é um ${NOME_TIPO[tipo]}${nome ? ` (arquivo ${nome})` : ''}. Leia-o inteiro e registre os dados chamando a ferramenta registrar_laudo. ` +
    'Copie números e textos exatamente como estão no documento, sem inventar nada. Se um campo não existir no documento, use null. ' +
    'Nos campos de texto longo, transcreva o conteúdo completo da seção, sem resumir, sem o número e o título da seção, ' +
    'separando os parágrafos por uma linha em branco; listas com marcadores ficam uma por linha, começando com "• ". ' +
    'Não copie capa, sumário, cabeçalhos e rodapés. Se o documento já estiver em outro modelo, coloque cada trecho no campo que melhor corresponde.'
  );
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Limpa a resposta da IA: só ficam os campos preenchidos e válidos para o esquema do tipo. */
export function limparLeitura(tipo: TipoLaudo, bruto: Record<string, unknown>, esquema: ZodObject<ZodRawShape>): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  for (const c of CAMPOS_LAUDO[tipo]) {
    const v = bruto[c.k];
    if (v === null || v === undefined) continue;
    let valor: unknown;
    if (c.t === 's' || c.t === 'l') {
      if (typeof v !== 'string' || !v.trim()) continue;
      valor = v.trim().slice(0, c.max ?? 300);
      if (c.k === 'uf') valor = (valor as string).toUpperCase();
    } else if (c.t === 'n' || c.t === 'i') {
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      valor = c.t === 'i' ? Math.round(v) : v;
    } else if (c.t === 'b') {
      if (typeof v !== 'boolean') continue;
      valor = v;
    } else if (c.t === 'd') {
      if (typeof v !== 'string' || !DATA.test(v.trim())) continue;
      valor = v.trim();
    } else {
      if (typeof v !== 'string' || !c.op?.includes(v)) continue;
      valor = v;
    }
    // Rede de segurança: o valor tem de passar no esquema do campo (limites de número, tamanho).
    if (esquema.shape[c.k]?.safeParse(valor).success) saida[c.k] = valor;
  }
  if (tipo === 'estrutural' && Array.isArray(bruto.manifestacoes)) {
    const t = (x: unknown, n: number) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
    const lista = (bruto.manifestacoes as Record<string, unknown>[])
      .filter((m) => m && typeof m === 'object')
      .map((m) => ({
        elemento: t(m.elemento, 120),
        local: t(m.local, 200),
        descricao: t(m.descricao, 600),
        abertura: t(m.abertura, 40),
        gravidade: ['menor', 'importante', 'critica'].includes(String(m.gravidade)) ? String(m.gravidade) : '',
      }))
      .filter((m) => m.elemento || m.descricao)
      .slice(0, 60);
    if (lista.length) saida.manifestacoes = lista;
  }
  return saida;
}
