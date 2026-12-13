// Integração com o Agrega Conta (cobrança): situação da assinatura de cada empresa.
// Conta fora do ar ou não configurado: acesso LIBERADO (nunca bloqueamos por erro nosso).
import { timingSafeEqual } from 'node:crypto';

export type AcessoConta = {
  vinculado: boolean;
  linkPlanos?: string;
  situacao: string;
  diasAtraso?: number;
  diasParaBloqueio?: number | null;
  fimDoTeste?: string | null;
  regras: { podeEditar: boolean; podeVer: boolean; faixa: 'amarela' | 'vermelha' | null; popupNoLogin: boolean; motivo: string; diasRestantesTeste?: number | null };
  fatura?: { valorCentavos: number; vencimento: string; link: string } | null;
};

const url = () => (process.env.CONTA_URL ?? '').replace(/\/$/, '');
const chave = () => process.env.CONTA_APP_KEY ?? '';
const LIBERADO: AcessoConta = { vinculado: false, situacao: 'liberado', regras: { podeEditar: true, podeVer: true, faixa: null, popupNoLogin: false, motivo: 'liberado' } };
const cache = new Map<string, { ate: number; dados: AcessoConta }>();

export async function acessoDaEmpresa(empresaId: string): Promise<AcessoConta> {
  if (!url() || !chave()) return LIBERADO;
  const c = cache.get(empresaId);
  if (c && c.ate > Date.now()) return c.dados;
  try {
    const r = await fetch(`${url()}/api/acesso?ref=${encodeURIComponent(empresaId)}`, { headers: { 'x-app-key': chave() }, signal: AbortSignal.timeout(2500) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const dados = (await r.json()) as AcessoConta;
    cache.set(empresaId, { ate: Date.now() + 5 * 60_000, dados });
    return dados;
  } catch (e) {
    console.error('conta: indisponível, acesso liberado:', String((e as Error).message).slice(0, 100));
    cache.set(empresaId, { ate: Date.now() + 60_000, dados: LIBERADO });
    return LIBERADO;
  }
}

/** A chave enviada pelo Conta confere? */
export function chaveDoContaConfere(recebida: unknown): boolean {
  const k = Buffer.from(String(recebida ?? ''));
  const c = Buffer.from(chave());
  return c.length > 0 && k.length === c.length && timingSafeEqual(k, c);
}

/** Hash do Conta (scrypt$salt$hash, parâmetros padrão do Node) para o formato do ERP (scrypt$N$r$p$salt$hash). */
export function hashDoContaParaErp(h: string): string | null {
  const m = /^scrypt\$([A-Za-z0-9+/=]{16,40})\$([A-Za-z0-9+/=]{80,100})$/.exec(h);
  return m ? `scrypt$16384$8$1$${m[1]}$${m[2]}` : null;
}
