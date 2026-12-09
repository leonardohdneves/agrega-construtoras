// Impressão dos laudos no padrão da proposta comercial: cabeçalho da folha (empresa, número, resumo), quadro de partes,
// seções numeradas com a barra azul, fecho com assinatura. Os quatro tipos de laudo usam esta mesma folha.
import type { ReactNode } from 'react';
import { CabecalhoImpresso } from './FolhaImpressa';
import { Assinatura } from './Suprimentos';
import { AnexosImpressao, type Anexo } from './AnexosLaudo';

export type SecaoLaudo = { titulo: string; conteudo: ReactNode };

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const dataExtenso = (iso: string) => {
  if (!iso) return '';
  const [a, m, d] = iso.split('-').map(Number);
  return `${d} de ${MESES[m - 1]} de ${a}`;
};

/** Texto em parágrafos: linha em branco separa parágrafos; quebras simples e marcadores "• " são mantidos. */
export function TextoLaudo({ texto }: { texto: string }) {
  return (
    <>
      {texto.split('\n\n').filter((p) => p.trim()).map((p, i) => (
        <p key={i} style={{ whiteSpace: 'pre-line' }}>{p}</p>
      ))}
    </>
  );
}

/** Quadro de duas colunas (rótulo e valor) para identificação e características. */
export function QuadroLaudo({ linhas }: { linhas: [string, ReactNode][] }) {
  const cheias = linhas.filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false);
  if (!cheias.length) return null;
  return (
    <table className="tabela">
      <tbody>
        {cheias.map(([r, v]) => (
          <tr key={r}><th style={{ width: '32%', textAlign: 'left' }}>{r}</th><td>{v}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

export function FolhaLaudo({
  tipo, numero, data, titulo, sub, resumo, partes, secoes, cidade, dataLaudo, art, responsavel, registro, laudoId, anexos,
}: {
  tipo: string; numero: number | null; data?: string; titulo: string; sub?: string; resumo: [string, string][];
  partes: [string, string][]; secoes: SecaoLaudo[]; cidade: string; dataLaudo: string; art: string;
  responsavel: string; registro: string; laudoId: string; anexos: Anexo[] | null;
}) {
  const visiveis = secoes.filter((s) => s.conteudo);
  const linhaDe = (valor: string) => valor.trim() || '—';
  return (
    <div className="rel-doc rel-proposta rel-laudo so-imprimir">
      <CabecalhoImpresso
        tipo={tipo}
        numero={numero ? `nº ${String(numero).padStart(3, '0')}` : ''}
        data={data}
        titulo={titulo}
        sub={sub}
        resumo={resumo.map(([r, v]) => [r, linhaDe(v)])}
      />
      <div className="card doc-partes">
        {partes.map(([rotulo, valor]) => (
          <div key={rotulo}>
            <span className="rotulo">{rotulo}</span>
            <strong>{linhaDe(valor)}</strong>
          </div>
        ))}
      </div>
      {visiveis.map((s, i) => (
        <section className="card" key={s.titulo}>
          <h2>{i + 1}. {s.titulo}</h2>
          {s.conteudo}
        </section>
      ))}
      <div className="prop-fecho laudo-fecho">
        {art && <p>Laudo vinculado à ART – CREA/TO nº {art}.</p>}
        {(cidade || dataLaudo) && <p className="laudo-data">{[cidade, dataLaudo ? dataExtenso(dataLaudo) : ''].filter(Boolean).join(', ')}.</p>}
        <div className="prop-assinaturas">
          <Assinatura nome={responsavel} papel={registro || 'Engenheiro responsável'} />
        </div>
      </div>
      <AnexosImpressao laudoId={laudoId} anexos={anexos} numero={String(visiveis.length + 1)} />
    </div>
  );
}
