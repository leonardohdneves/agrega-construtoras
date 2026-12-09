import { useEffect, useState, type ReactNode } from 'react';
import { useSessao } from '../sessao';
import { formatarCnpj, type Impressao } from '../api';
import { Simbolo } from './Logo';
import { CabecalhoImpresso } from './FolhaImpressa';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "2026-08" e "2026-10" → "agosto a outubro de 2026". */
export function textoPeriodo(de: string, ate: string): string {
  const [a1, m1] = de.split('-').map(Number);
  const [a2, m2] = ate.split('-').map(Number);
  if (a1 === a2 && m1 === m2) return `${MESES[m1 - 1]} de ${a1}`;
  if (a1 === a2) return `${MESES[m1 - 1]} a ${MESES[m2 - 1]} de ${a1}`;
  return `${MESES[m1 - 1]} de ${a1} a ${MESES[m2 - 1]} de ${a2}`;
}

// ---------------------------------------------------------------- impressão: orientação e papel

const TAMANHO: Record<Impressao['papel'], string> = { A4: 'A4', Carta: 'letter', Oficio: '216mm 330mm' };
export const NOMES_PAPEL: Record<Impressao['papel'], string> = { A4: 'A4', Carta: 'Carta', Oficio: 'Ofício' };
let ultimaEscolha: Impressao | null = null;

/** Escolha de página da sessão; começa no padrão da empresa (Configurações › Empresa). */
export function usePaginaImpressao(): [Impressao, (p: Impressao) => void] {
  const { empresa } = useSessao();
  const [p, setP] = useState<Impressao>(ultimaEscolha ?? empresa?.impressao ?? { orientacao: 'paisagem', papel: 'A4' });
  return [p, (n) => { ultimaEscolha = n; setP(n); }];
}

/** Aplica a página escolhida (sobrepõe o @page padrão) e abre a janela de impressão. */
export function imprimirPagina(p: Impressao, rodape?: string) {
  let el = document.getElementById('agrega-pagina') as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = 'agrega-pagina';
    document.head.appendChild(el);
  }
  // O rodapé da folha leva os dados de quem emitiu (texto montado na hora); a página é numerada à direita.
  const regraRodape = rodape
    ? ` @page { @bottom-left { content: ${JSON.stringify(rodape)}; width: 72%; font: 8pt 'IBM Plex Sans', sans-serif; color: #6B7078; } }`
    : '';
  el.textContent = `@page { size: ${TAMANHO[p.papel]} ${p.orientacao === 'retrato' ? 'portrait' : 'landscape'}; }${regraRodape}`;
  document.documentElement.dataset.orientacao = p.orientacao;
  // Chamada direta, dentro do toque: o iOS bloqueia abrir aba ou imprimir depois de um timer.
  imprimirNaTela();
}

/** iPhone e iPad (inclui o app instalado na tela inicial). */
export function ehIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/**
 * No iPhone, o Safari não abre a janela de impressão por script, e o app instalado na tela inicial também não.
 * Então a tela abre numa aba do Safari por um clique em link (aceito pelo iOS, mesmo no app instalado),
 * e a impressão ou o PDF sai do menu Compartilhar, opção Imprimir.
 */
export function imprimirNaTela(): void {
  if (ehIOS()) {
    const link = document.createElement('a');
    link.href = window.location.href;
    link.target = '_blank';
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return;
  }
  window.print();
}

export function OpcoesPagina({ valor, aoMudar }: { valor: Impressao; aoMudar: (p: Impressao) => void }) {
  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
      <div className="segmentado" role="group" aria-label="Orientação" style={{ maxWidth: 260 }}>
        {(['retrato', 'paisagem'] as const).map((o) => (
          <button key={o} type="button" aria-pressed={valor.orientacao === o} className={valor.orientacao === o ? 'ativo' : ''} onClick={() => aoMudar({ ...valor, orientacao: o })}>
            {o === 'retrato' ? 'Retrato' : 'Paisagem'}
          </button>
        ))}
      </div>
      <label className="small" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        Papel
        <select value={valor.papel} onChange={(e) => aoMudar({ ...valor, papel: e.target.value as Impressao['papel'] })} style={{ height: 36 }}>
          {(Object.keys(NOMES_PAPEL) as Impressao['papel'][]).map((k) => (
            <option key={k} value={k}>{NOMES_PAPEL[k]}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

/**
 * Cabeçalho padrão de todo relatório do Agrega, na tela e na impressão:
 * faixa da marca, título, empresa, período, filtros e quem emitiu.
 */
export function CabecalhoDocumento({
  modulo,
  titulo,
  descricao,
  periodo,
  filtros = [],
  acoes,
  aoImprimir,
  logoDireita,
  minimalista,
  linhaTopo,
  folha,
  folhaResumo,
  folhaTipo,
  folhaNumero,
  folhaTitulo,
  retrato,
}: {
  modulo: string;
  titulo: string;
  descricao?: string;
  periodo?: string;
  filtros?: string[];
  acoes?: ReactNode;
  aoImprimir?: () => void;
  /** Logo pequena (2 cm) à direita do título, mesmo na impressão em retrato. */
  logoDireita?: boolean;
  /** Sem a faixa escura: logo à esquerda, na linha do título, que fica à direita dela. */
  minimalista?: boolean;
  /** Com o cabeçalho minimalista: o nome do módulo fica numa linha fina no topo, alinhado à direita, sobre a linha. */
  linhaTopo?: boolean;
  /** Impressão no modelo do orçamento sintético: faixa escura, empresa, tipo e data no canto, caixas de resumo e tabelas limpas. */
  folha?: boolean;
  /** Caixas de resumo do topo da folha impressa: [rótulo, valor]. */
  folhaResumo?: [string, string][];
  /** Canto direito da folha: por padrão o módulo e a palavra "Relatório". */
  folhaTipo?: string;
  folhaNumero?: string;
  /** Título impresso na folha, quando o da tela leva o número (que já sai no canto). */
  folhaTitulo?: string;
  /** Folha em retrato (documentos curtos: pedido, recibo, ordem). Sem isto, segue a folha padrão (paisagem). */
  retrato?: boolean;
}) {
  const { usuario, empresa } = useSessao();
  const [painel, setPainel] = useState(false);
  useEffect(() => {
    if (!folha) return;
    document.body.classList.add('folha-padrao');
    if (retrato) document.body.classList.add('folha-retrato');
    return () => document.body.classList.remove('folha-padrao', 'folha-retrato');
  }, [folha, retrato]);
  const [pagina, setPagina] = usePaginaImpressao();
  const agora = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  // Rodapé de cada folha impressa: marca, empresa, CNPJ e quem emitiu em que dia.
  const rodape = ['agrega · ERP para construtoras', empresa?.nomeFantasia || empresa?.razaoSocial, empresa?.cnpj ? `CNPJ ${formatarCnpj(empresa.cnpj)}` : null, `Emitido em ${agora}${usuario ? ` por ${usuario.nome}` : ''}`]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
    {folha && (
      <CabecalhoImpresso
        tipo={folhaTipo ?? modulo}
        numero={folhaNumero ?? 'Relatório'}
        data={new Date().toLocaleDateString('pt-BR')}
        titulo={folhaTitulo ?? titulo}
        sub={[descricao, periodo ? `Período: ${periodo}` : '', ...filtros].filter(Boolean).join(' · ')}
        resumo={folhaResumo}
      />
    )}
    <header className={`doc-cabecalho${logoDireita ? ' doc-cabecalho-logo-direita' : ''}${minimalista ? ' doc-cabecalho-minimo' : ''}`}>
      {!minimalista && (
        <div className="doc-faixa">
          {empresa?.temLogo ? (
            <img className="doc-logo-faixa" src={`/api/empresa/logo?v=${empresa.logoVersao ?? 0}`} alt={`Logo de ${empresa.nomeFantasia || empresa.razaoSocial}`} />
          ) : (
            <span className="doc-marca">
              <Simbolo tamanho={22} escuro />
              <span>agrega</span>
            </span>
          )}
          <span className="doc-modulo">{modulo}</span>
        </div>
      )}
      {linhaTopo && (
        <div className="doc-linha-topo">
          <span>{modulo}</span>
        </div>
      )}
      <div className="doc-corpo">
        {minimalista && (
          <div className="doc-logo-minimo">
            {empresa?.temLogo ? (
              <img src={`/api/empresa/logo?v=${empresa.logoVersao ?? 0}`} alt={`Logo de ${empresa.nomeFantasia || empresa.razaoSocial}`} />
            ) : (
              <span className="doc-marca">
                <Simbolo tamanho={40} />
                <span>agrega</span>
              </span>
            )}
          </div>
        )}
        <div className="doc-titulo">
          {minimalista && !linhaTopo && <span className="doc-modulo-minimo">{modulo}</span>}
          <h1>{titulo}</h1>
          {descricao && <p className="doc-descricao">{descricao}</p>}
          {(periodo || filtros.length > 0) && (
            <p className="doc-filtros">
              {periodo && (
                <span>
                  <b>Período:</b> {periodo}
                </span>
              )}
              {filtros.filter(Boolean).map((f) => (
                <span key={f}>{f}</span>
              ))}
            </p>
          )}
        </div>
      </div>
      <div className="doc-acoes nao-imprimir">
        {acoes}
        <button className="btn btn-secundario" type="button" onClick={aoImprimir ?? (() => setPainel(!painel))} aria-expanded={aoImprimir ? undefined : painel}>
          Imprimir
        </button>
      </div>
      {painel && !aoImprimir && (
        <div className="nao-imprimir painel-impressao card" style={{ margin: '0 18px 14px' }}>
          <OpcoesPagina valor={pagina} aoMudar={setPagina} />
          <div className="acoes" style={{ marginTop: 10 }}>
            <button className="btn btn-primario" type="button" onClick={() => { setPainel(false); imprimirPagina(pagina, rodape); }}>Imprimir</button>
            <button className="btn btn-link" type="button" onClick={() => setPainel(false)}>Fechar</button>
            <span className="small muted">Para salvar em PDF, escolha "Salvar como PDF" como impressora.</span>
          </div>
        </div>
      )}
    </header>
    </>
  );
}
