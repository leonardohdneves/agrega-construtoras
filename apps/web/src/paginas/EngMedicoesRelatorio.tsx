// Engenharia · Relatórios de campo · Medições físicas: cada medição registrada em Engenharia › Medições físicas,
// com as linhas da EAP medidas (% anterior, % da medição, % acumulado, quantidade, custo direto) e o avanço físico da obra.
import { useEffect, useMemo, useState } from 'react';
import { api, formatarData, formatarMoeda, formatarNumero } from '../api';
import { CabecalhoDocumento } from '../componentes/Documento';
import { baixarCsv } from '../componentes/Relatorio';

type Ref = { codigo: string; descricao: string } | null;
type LinhaMed = {
  eapNoId: string; codigo: string; descricao: string; etapa: Ref; subetapa: Ref;
  unidade: string | null; quantidadeOrcada: number | null; quantidadeMedicao: number | null; quantidadeAcumulada: number | null;
  percentualAnterior: number; percentualMedicao: number; percentualAcumulado: number;
  custoDiretoLinha: number | null; custoDireto: number | null;
};
type Med = { id: string; data: string; descricao: string | null; responsavel: string | null; avancoAnterior: number; avancoFisico: number; custoMedicao: number; linhas: LinhaMed[] };
type Dados = { obra: { id: string; codigo: string; nome: string }; custoTotal: number; avancoFisico: number; dataUltimaMedicao: string | null; medicoes: Med[] };

const pct = (n: number) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const pctSinal = (n: number) => `${n > 0 ? '+' : ''}${pct(n)}`;
const qtd = (n: number | null, un: string | null) => (n === null ? '—' : `${formatarNumero(n, 2)} ${un ?? ''}`.trim());
const rotuloRef = (r: Ref) => (r ? `${r.codigo} ${r.descricao}` : '—');

export function MedicoesFisicasRelatorio({ obra }: { obra: { id: string; codigo: string; nome: string } }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState('');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [medicaoId, setMedicaoId] = useState('');
  const [etapa, setEtapa] = useState('');
  useEffect(() => {
    setDados(null);
    setErro('');
    api<Dados>(`/eng/obras/${obra.id}/acompanhamento/relatorio`).then(setDados).catch((e) => setErro((e as Error).message));
  }, [obra.id]);

  const etapas = useMemo(() => {
    const m = new Map<string, string>();
    for (const med of dados?.medicoes ?? []) for (const l of med.linhas) if (l.etapa) m.set(l.etapa.codigo, rotuloRef(l.etapa));
    return [...m].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR', { numeric: true }));
  }, [dados]);

  const visiveis = useMemo(() => {
    if (!dados) return [];
    return dados.medicoes
      .filter((m) => (!de || m.data >= de) && (!ate || m.data <= ate) && (!medicaoId || m.id === medicaoId))
      .map((m) => ({ ...m, linhas: m.linhas.filter((l) => !etapa || l.etapa?.codigo === etapa) }))
      .filter((m) => m.linhas.length > 0 || !etapa)
      .reverse(); // a mais recente primeiro
  }, [dados, de, ate, medicaoId, etapa]);

  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!dados) return <p className="muted">Carregando…</p>;

  const custoPeriodo = visiveis.reduce((s, m) => s + m.linhas.reduce((t, l) => t + (l.custoDireto ?? 0), 0), 0);
  const filtros = [
    `${visiveis.length} medição(ões)`,
    de || ate ? `Período: ${de ? formatarData(de) : 'início'} a ${ate ? formatarData(ate) : 'hoje'}` : '',
    medicaoId ? `Medição de ${formatarData(dados.medicoes.find((m) => m.id === medicaoId)?.data ?? '')}` : '',
    etapa ? `Etapa: ${etapas.find(([c]) => c === etapa)?.[1] ?? etapa}` : '',
  ].filter(Boolean);

  function exportar() {
    const esc = (s: string) => (/[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const n = (v: number | null) => (v === null ? '' : String(Math.round(v * 10000) / 10000).replace('.', ','));
    const cab = ['Data', 'Descrição da medição', 'Responsável', 'EAP', 'Serviço', 'Etapa', 'Subetapa', 'Unidade', '% anterior', '% da medição', '% acumulado', 'Quantidade da medição', 'Quantidade acumulada', 'Custo direto da medição (R$)', 'Avanço físico da obra (%)'];
    const linhas = visiveis.flatMap((m) => m.linhas.map((l) => [
      formatarData(m.data), m.descricao ?? '', m.responsavel ?? '', l.codigo, l.descricao, rotuloRef(l.etapa), rotuloRef(l.subetapa), l.unidade ?? '',
      n(l.percentualAnterior), n(l.percentualMedicao), n(l.percentualAcumulado), n(l.quantidadeMedicao), n(l.quantidadeAcumulada), n(l.custoDireto), n(m.avancoFisico),
    ]));
    baixarCsv(`medicoes-fisicas-${obra.codigo}`, [cab, ...linhas].map((l) => l.map((c) => esc(String(c))).join(';')).join('\n'));
  }

  return (
    <>
      <CabecalhoDocumento
        modulo="Engenharia · Campo"
        titulo="Medições físicas"
        folha
        folhaResumo={[
          ['Avanço físico da obra', pct(dados.avancoFisico)],
          ['Última medição', dados.dataUltimaMedicao ? formatarData(dados.dataUltimaMedicao) : '—'],
          ['Custo direto medido no filtro', formatarMoeda(custoPeriodo)],
        ]}
        descricao={`Obra ${obra.codigo} · ${obra.nome}`}
        filtros={filtros}
        acoes={dados.medicoes.length > 0 && <button className="btn btn-secundario" type="button" onClick={exportar}>Baixar planilha (CSV)</button>}
      />
      {dados.medicoes.length === 0 ? (
        <p className="muted">Nenhuma medição física registrada nesta obra. Registre a primeira em Engenharia › Medições físicas.</p>
      ) : (
        <>
          <div className="nao-imprimir" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', marginBottom: 12 }}>
            <div className="campo" style={{ flex: '1 1 150px' }}>
              <label htmlFor="mf-de">De</label>
              <input id="mf-de" type="date" value={de} onChange={(e) => setDe(e.target.value)} />
            </div>
            <div className="campo" style={{ flex: '1 1 150px' }}>
              <label htmlFor="mf-ate">Até</label>
              <input id="mf-ate" type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
            </div>
            <div className="campo" style={{ flex: '1 1 220px' }}>
              <label htmlFor="mf-med">Medição</label>
              <select id="mf-med" value={medicaoId} onChange={(e) => setMedicaoId(e.target.value)}>
                <option value="">Todas</option>
                {[...dados.medicoes].reverse().map((m) => <option key={m.id} value={m.id}>{formatarData(m.data)}{m.descricao ? ` · ${m.descricao}` : ''}</option>)}
              </select>
            </div>
            <div className="campo" style={{ flex: '1 1 220px' }}>
              <label htmlFor="mf-etapa">Etapa</label>
              <select id="mf-etapa" value={etapa} onChange={(e) => setEtapa(e.target.value)}>
                <option value="">Todas</option>
                {etapas.map(([c, t]) => <option key={c} value={c}>{t}</option>)}
              </select>
            </div>
            {(de || ate || medicaoId || etapa) && <button className="btn btn-link" type="button" onClick={() => { setDe(''); setAte(''); setMedicaoId(''); setEtapa(''); }}>Limpar filtros</button>}
          </div>
          {visiveis.length === 0 && <p className="muted">Nenhuma medição com estes filtros.</p>}
          {visiveis.map((m) => (
            <section className="card relatorio" key={m.id} style={{ breakInside: 'avoid-page' }}>
              <div className="cartao-topo">
                <h2>Medição de {formatarData(m.data)}{m.descricao ? ` · ${m.descricao}` : ''}</h2>
                <span className="small muted">Responsável: {m.responsavel ?? '—'}</span>
              </div>
              <p className="small" style={{ marginTop: 0 }}>
                Avanço físico da obra: <b>{pct(m.avancoAnterior)}</b> → <b>{pct(m.avancoFisico)}</b> ({pctSinal(m.avancoFisico - m.avancoAnterior)}) · Custo direto medido: <b>{formatarMoeda(m.linhas.reduce((s, l) => s + (l.custoDireto ?? 0), 0))}</b>
              </p>
              <div className="tabela-caixa">
                <table className="tabela tabela-compacta">
                  <thead>
                    <tr>
                      <th>EAP</th><th>Serviço</th><th>Etapa / subetapa</th>
                      <th className="num">% anterior</th><th className="num">% da medição</th><th className="num">% acumulado</th>
                      <th className="num">Quantidade</th><th className="num">Custo direto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.linhas.map((l) => (
                      <tr key={l.eapNoId}>
                        <td className="mono" style={{ whiteSpace: 'nowrap' }}>{l.codigo}</td>
                        <td>{l.descricao}</td>
                        <td className="small">{rotuloRef(l.etapa)}{l.subetapa && <div className="muted">{rotuloRef(l.subetapa)}</div>}</td>
                        <td className="num">{pct(l.percentualAnterior)}</td>
                        <td className="num"><b>{pctSinal(l.percentualMedicao)}</b></td>
                        <td className="num">{pct(l.percentualAcumulado)}</td>
                        <td className="num">{qtd(l.quantidadeMedicao, l.unidade)}{l.quantidadeAcumulada !== null && <div className="small muted">acum. {qtd(l.quantidadeAcumulada, l.unidade)}</div>}</td>
                        <td className="num">{l.custoDireto === null ? '—' : formatarMoeda(l.custoDireto)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th colSpan={7} style={{ textAlign: 'right' }}>Custo direto da medição</th>
                      <th className="num">{formatarMoeda(m.linhas.reduce((s, l) => s + (l.custoDireto ?? 0), 0))}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          ))}
          <p className="small muted">Custo direto sem BDI: custo da linha no orçamento × % da medição. Avanço físico da obra: média dos % acumulados ponderada pelo custo direto (total da obra {formatarMoeda(dados.custoTotal)}).</p>
        </>
      )}
    </>
  );
}
