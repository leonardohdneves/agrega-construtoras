// Leitura por IA da nota de serviço (NFS-e) ou do documento do prestador, para preencher a autorização de pagamento:
// número, vencimento, forma de pagamento, retenções de tributos e dados bancários. Só funciona com ANTHROPIC_API_KEY.
// Quem chama deve mostrar os dados no formulário para conferência antes de emitir a autorização.
import { blocoDocumento, chamarIaComFerramenta } from './ia-documento.ts';
import { valorDaIa } from './ia-lancamento.ts';

export const FORMAS_LIDAS = ['pix', 'boleto', 'transferencia', 'cartao', 'dinheiro', 'cheque', 'debito_automatico'] as const;
export type FormaLida = (typeof FORMAS_LIDAS)[number];

export type AutorizacaoLida = {
  documento: string | null;
  vencimento: string | null;
  formaPagamento: FormaLida | null;
  /** Valores em reais retidos na nota; null = a nota não menciona; 0 = a nota diz que não reteve. */
  iss: number | null;
  inss: number | null;
  ir: number | null;
  pcc: number | null;
  /** Valor bruto da nota, para o usuário conferir com a medição. */
  valorBruto: number | null;
  observacao: string | null;
  duvidas: string[];
};

const FERRAMENTA = {
  name: 'registrar_nota_servico',
  description: 'Registra os dados da nota de serviço ou do documento de cobrança do prestador, para a autorização de pagamento.',
  input_schema: {
    type: 'object',
    properties: {
      documento: { type: 'string', description: 'Número da nota de serviço (NFS-e), fatura ou recibo, como impresso (ex.: "NFS-e 1234").' },
      vencimento: { type: 'string', description: 'Data de vencimento do pagamento no formato AAAA-MM-DD. Vazio se o documento não traz vencimento.' },
      formaPagamento: { type: 'string', enum: [...FORMAS_LIDAS], description: 'Forma de pagamento indicada (pix, boleto, transferência...). Vazio se não aparecer.' },
      valorBruto: { type: 'number', description: 'Valor total (bruto) do serviço na nota, em reais.' },
      iss: { type: 'number', description: 'Valor do ISS RETIDO na fonte pelo tomador, em reais. 0 se a nota diz que não há retenção; vazio se a nota não informa.' },
      inss: { type: 'number', description: 'Valor do INSS retido, em reais. 0 se não há retenção; vazio se a nota não informa.' },
      ir: { type: 'number', description: 'Valor do IRRF retido, em reais. 0 se não há retenção; vazio se a nota não informa.' },
      pcc: { type: 'number', description: 'Soma de PIS, COFINS e CSLL retidos, em reais. 0 se não há retenção; vazio se a nota não informa.' },
      observacao: { type: 'string', description: 'Dados bancários ou de pagamento do prestador (banco, agência, conta, chave PIX), em uma linha curta. Vazio se não houver.' },
      duvidas: { type: 'array', items: { type: 'string' }, description: 'Campos que não deu para ler com segurança.' },
    },
  },
};

const texto = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const data = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);
/** Retenção: 0 é um valor válido (a nota diz que não reteve); ausente ou inválido vira null. */
const retencao = (v: unknown) => (v === 0 || v === '0' ? 0 : valorDaIa(v));

/** Limpa o que veio da IA. Nunca inventa dado: campo inválido vira null. */
export function autorizacaoDaIa(bruto: Record<string, unknown>): AutorizacaoLida {
  const forma = typeof bruto.formaPagamento === 'string' ? bruto.formaPagamento.trim() : '';
  return {
    documento: texto(bruto.documento, 80),
    vencimento: data(bruto.vencimento),
    formaPagamento: (FORMAS_LIDAS as readonly string[]).includes(forma) ? (forma as FormaLida) : null,
    valorBruto: valorDaIa(bruto.valorBruto),
    iss: retencao(bruto.iss),
    inss: retencao(bruto.inss),
    ir: retencao(bruto.ir),
    pcc: retencao(bruto.pcc),
    observacao: texto(bruto.observacao, 500),
    duvidas: Array.isArray(bruto.duvidas) ? bruto.duvidas.filter((x): x is string => typeof x === 'string').slice(0, 20) : [],
  };
}

export async function lerNotaServicoComIa(arquivo: Buffer, tipoArquivo: string): Promise<AutorizacaoLida> {
  const entrada = await chamarIaComFerramenta({
    bloco: blocoDocumento(arquivo, tipoArquivo),
    ferramenta: FERRAMENTA,
    instrucao:
      'Este documento brasileiro é uma nota fiscal de serviço (NFS-e), fatura ou recibo de um prestador de serviço de obra. ' +
      'Registre os dados chamando a ferramenta registrar_nota_servico. Copie números e valores exatamente como impressos. ' +
      'Nas retenções, informe só o que foi RETIDO na fonte (campos como ISS retido, INSS, IRRF, PIS/COFINS/CSLL retidos). ' +
      'Se a nota mostra o campo e o valor é zero, informe 0; se a nota não traz o campo, deixe vazio. Se algo estiver ilegível, deixe vazio e inclua em "duvidas". ' +
      'Não invente dados. Datas no formato AAAA-MM-DD.',
  });
  return autorizacaoDaIa(entrada);
}
