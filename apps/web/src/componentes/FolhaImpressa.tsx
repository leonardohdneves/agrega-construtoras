// Modelo dos documentos impressos (orçamento, RDO, contrato e medição): logo da empresa, tipo e número à direita, título e
// resumo. Só aparece na impressão; os estilos das seções e tabelas valem dentro de ".rel-doc".
import { formatarCnpj } from '../api';
import { useSessao } from '../sessao';
import { Simbolo } from './Logo';

export function CabecalhoImpresso({ tipo, numero, data, titulo, sub, resumo = [] }: { tipo: string; numero: string; data?: string; titulo: string; sub?: string; resumo?: [string, string][] }) {
  const { empresa } = useSessao();
  return (
    <div className="so-imprimir folha-topo">
      <div className="folha-cabeca">
        <div className="folha-empresa">
          {empresa?.temLogo ? <img src={`/api/empresa/logo?v=${empresa.logoVersao ?? 0}`} alt="" /> : <Simbolo tamanho={38} />}
          <div>
            <b>{empresa?.razaoSocial || empresa?.nomeFantasia || ''}</b>
            <span>{[empresa?.cnpj ? `CNPJ ${formatarCnpj(empresa.cnpj)}` : '', [empresa?.cidade, empresa?.uf].filter(Boolean).join('/')].filter(Boolean).join(' · ')}</span>
          </div>
        </div>
        <div className="folha-numero">
          <span>{tipo}</span>
          <b>{numero}</b>
          {data && <span>{data}</span>}
        </div>
      </div>
      <h1>{titulo}</h1>
      {sub && <p>{sub}</p>}
      {resumo.length > 0 && (
        <div className="folha-resumo">
          {resumo.map(([rotulo, valor]) => (
            <div key={rotulo}>
              <span>{rotulo}</span>
              <b>{valor}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
