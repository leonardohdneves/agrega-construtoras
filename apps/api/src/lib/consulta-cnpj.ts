// Consulta de CNPJ na base pública da Receita, pela BrasilAPI (gratuita, sem chave). Só o número do CNPJ sai do servidor.
import { cnpjValido, limparCnpj } from './cnpj.ts';
import { ErroHttp } from './erros.ts';

export type DadosCnpj = {
  cnpjCpf: string;
  razaoSocial: string;
  nomeFantasia: string;
  ramo: string;
  telefone: string;
  email: string;
  endereco: string;
  cidade: string;
  uf: string;
  situacao: string;
};

const URL_BASE = 'https://brasilapi.com.br/api/cnpj/v1';

const aparar = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** "ALFA" fica "Alfa": a Receita devolve tudo em maiúsculas. */
const titulo = (v: string) => v.toLowerCase().replace(/(^|[\s/(-])([a-zà-ú])/g, (_m, a: string, b: string) => a + b.toUpperCase()).replace(/\b(Da|De|Do|Das|Dos|E)\b/g, (m) => m.toLowerCase());

/** Telefone "6232221111" → "(62) 3222-1111"; vazio se não vier. */
function telefone(v: unknown): string {
  const d = aparar(v).replace(/\D/g, '');
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  return '';
}

/** Converte a resposta da BrasilAPI nos campos do cadastro de fornecedor. */
export function dadosDoCnpj(cnpj: string, r: Record<string, unknown>): DadosCnpj {
  const logradouro = [aparar(r.descricao_tipo_de_logradouro), aparar(r.logradouro)].filter(Boolean).join(' ');
  const numero = aparar(r.numero) || 's/n';
  const complemento = aparar(r.complemento);
  const cep = aparar(r.cep).replace(/\D/g, '');
  const cidade = titulo(aparar(r.municipio));
  const uf = aparar(r.uf).toUpperCase();
  const partes = [
    logradouro ? `${titulo(logradouro)}, ${numero}${complemento ? ` (${titulo(complemento)})` : ''}` : '',
    titulo(aparar(r.bairro)),
    cidade && uf ? `${cidade}/${uf}` : cidade,
    cep.length === 8 ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : '',
  ].filter(Boolean);
  return {
    cnpjCpf: cnpj,
    razaoSocial: aparar(r.razao_social),
    nomeFantasia: titulo(aparar(r.nome_fantasia)),
    ramo: titulo(aparar(r.cnae_fiscal_descricao)),
    telefone: telefone(r.ddd_telefone_1),
    email: aparar(r.email).toLowerCase(),
    endereco: partes.join(', '),
    cidade,
    uf,
    situacao: aparar(r.descricao_situacao_cadastral),
  };
}

export async function consultarCnpj(entrada: string): Promise<DadosCnpj> {
  const cnpj = limparCnpj(entrada);
  if (!cnpjValido(cnpj)) throw new ErroHttp(400, 'CNPJ inválido. Confira os números.');
  let resp: Response;
  try {
    resp = await fetch(`${URL_BASE}/${cnpj}`, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; AgregaConstrutoras/1.0)' }, signal: AbortSignal.timeout(12_000) });
  } catch {
    throw new ErroHttp(502, 'Não foi possível consultar o CNPJ agora. Preencha os dados manualmente ou tente de novo em instantes.');
  }
  if (resp.status === 404 || resp.status === 400) throw new ErroHttp(404, 'CNPJ não encontrado na Receita. Confira os números ou preencha manualmente.');
  if (resp.status === 429) throw new ErroHttp(503, 'A consulta de CNPJ está com muitos pedidos. Tente de novo em um minuto.');
  if (!resp.ok) throw new ErroHttp(502, 'A consulta de CNPJ não respondeu. Preencha os dados manualmente ou tente de novo em instantes.');
  return dadosDoCnpj(cnpj, (await resp.json()) as Record<string, unknown>);
}
