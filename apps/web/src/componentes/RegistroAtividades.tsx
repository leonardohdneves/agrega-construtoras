// Registro de atividades: cada ação com data e hora, quem fez, o responsável (pessoa designada), o cadastro e o que mudou.
// Fica em Configurações › Relatórios de uso, aba "Registro de atividades". Os filtros ficam no endereço da página.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, formatarDataHora } from '../api';
import type { Periodo } from './Periodo';
import { TabelaRelatorio } from './Relatorio';

type Linha = {
  id: string; dataHora: string; quem: string; responsavel: string; acao: string; cadastro: string;
  item: string | null; mudou: string; generico: boolean;
};
type Resp = { cortado: boolean; limite: number; linhas: Linha[]; opcoes: { quem: string[]; responsavel: string[]; acao: string[]; cadastro: string[] } };

export const NOMES_ACAO: Record<string, string> = {
  criar: 'Criou', alterar: 'Alterou', excluir: 'Excluiu ou cancelou', confirmar: 'Confirmou', entrar: 'Entrou', enviar: 'Enviou',
  aprovar: 'Aprovou', reprovar: 'Reprovou', cancelar: 'Cancelou', encerrar: 'Encerrou', receber: 'Recebeu', importar: 'Importou',
  finalizar_entrega: 'Finalizou a entrega', nao_amostrar: 'Dispensou a amostra', revogar: 'Revogou',
  sair: 'Saiu', ligar: 'Ligou', desligar: 'Desligou',
};

const NOMES_CADASTRO: Record<string, string> = {
  veiculos: 'Veículos', documentos_veiculo: 'Documentos de veículos', motoristas: 'Colaboradores', abastecimentos: 'Abastecimentos',
  ordens_servico: 'Ordens de serviço', os_itens: 'Itens de OS', planos_manutencao: 'Plano de manutenção', revisoes_veiculo: 'Revisões',
  fornecedores: 'Fornecedores', clientes: 'Clientes', contas_financeiras: 'Contas bancárias', plano_contas: 'Plano de contas',
  medicoes: 'Medições', medicoes_fotos: 'Fotos da medição', obra_medicoes: 'Medições da obra',
  centros_custo: 'Centros de custo', lancamentos: 'Lançamentos', parcelas: 'Parcelas (baixas)', transferencias: 'Transferências',
  notas_fiscais: 'Notas fiscais', notas_itens: 'Itens de nota', usuarios: 'Usuários', empresas: 'Empresa', sessao: 'Acessos', ambiente_teste: 'Ambiente de teste',
  acessos: 'Acessos', entrada_pelo_conta: 'Acessos pelo Agrega Conta', pedidos_compra: 'Pedidos de compra', solicitacoes_compra: 'Solicitações de compra',
  cotacoes: 'Cotações', contratos: 'Contratos', vendas: 'Vendas', obras: 'Obras', obra_visitas: 'Visitas à obra', obra_itens: 'Insumos da obra',
  autorizacoes_pagamento: 'Autorizações de pagamento', permutas: 'Permutas', patrimonio: 'Patrimônio', rdos: 'Diários de obra (RDO)',
  laudos: 'Laudos', propostas: 'Propostas', propostas_obra: 'Propostas de obra', unidades: 'Unidades', canteiro_os: 'Ordens de serviço do canteiro',
  equipes_servicos: 'Equipes e serviços', insumos: 'Insumos', avisos: 'Avisos', backups: 'Backups',
};

/** Nome do cadastro para a tela: o da lista, ou o próprio nome técnico em texto corrido. */
export function nomeCadastro(c: string): string {
  if (NOMES_CADASTRO[c]) return NOMES_CADASTRO[c];
  const t = c.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const FILTROS = [
  { id: 'quem', rotulo: 'Quem fez', todos: 'Todas as pessoas', nome: (v: string) => v },
  { id: 'responsavel', rotulo: 'Responsável', todos: 'Todos os responsáveis', nome: (v: string) => v },
  { id: 'acao', rotulo: 'Ação', todos: 'Todas as ações', nome: (v: string) => NOMES_ACAO[v] ?? v },
  { id: 'cadastro', rotulo: 'Cadastro', todos: 'Todos os cadastros', nome: nomeCadastro },
] as const;

export function RegistroAtividades({ periodo }: { periodo: Periodo }) {
  const [params, setParams] = useSearchParams();
  const valor = (id: string) => params.get(id) ?? '';
  const [busca, setBusca] = useState(valor('busca'));
  const [dados, setDados] = useState<Resp | null>(null);
  const [erro, setErro] = useState('');
  const chave = ['quem', 'responsavel', 'acao', 'cadastro', 'busca'].map((k) => `${k}=${encodeURIComponent(valor(k))}`).join('&');

  useEffect(() => {
    let vivo = true;
    setDados(null);
    setErro('');
    api<Resp>(`/rel/configuracoes/atividades?de=${periodo.de}&ate=${periodo.ate}&${chave}`)
      .then((d) => vivo && setDados(d))
      .catch((e) => vivo && setErro((e as Error).message));
    return () => {
      vivo = false;
    };
  }, [periodo.de, periodo.ate, chave]);

  const mudar = (id: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(id, v);
    else n.delete(id);
    setParams(n, { replace: true });
  };

  return (
    <>
      <form className="filtros nao-imprimir" style={{ flexWrap: 'wrap', gap: 10 }} onSubmit={(e) => { e.preventDefault(); mudar('busca', busca.trim()); }}>
        {FILTROS.map((f) => (
          <label key={f.id} className="campo" style={{ minWidth: 180 }}>
            <span>{f.rotulo}</span>
            <select value={valor(f.id)} onChange={(e) => mudar(f.id, e.target.value)}>
              <option value="">{f.todos}</option>
              {(dados?.opcoes[f.id] ?? (valor(f.id) ? [valor(f.id)] : [])).map((o) => (
                <option key={o} value={o}>{f.nome(o)}</option>
              ))}
            </select>
          </label>
        ))}
        <label className="campo" style={{ minWidth: 200 }}>
          <span>Buscar item</span>
          <input type="search" value={busca} placeholder="Número, nome ou texto" onChange={(e) => setBusca(e.target.value)} onBlur={() => mudar('busca', busca.trim())} />
        </label>
      </form>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {!dados ? (
        !erro && <p className="muted">Carregando…</p>
      ) : (
        <TabelaRelatorio
          titulo="Registro de atividades"
          descricao={
            <>
              Cada ação feita no sistema, com quem fez, o responsável e a hora. O responsável é a pessoa designada para a demanda;
              sem ninguém designado, é quem fez. O registro não pode ser alterado nem apagado.
              {dados.cortado && <> Mostrando as {dados.limite.toLocaleString('pt-BR')} mais recentes: use os filtros ou um período menor para ver as outras.</>}
            </>
          }
          arquivo={`registro-de-atividades_${periodo.de}_${periodo.ate}`}
          vazio="Nenhuma atividade no período com esses filtros."
          limite={100}
          linhas={dados.linhas}
          colunas={[
            { titulo: 'Data e hora', valor: (x) => formatarDataHora(x.dataHora) },
            { titulo: 'Quem fez', valor: (x) => x.quem },
            { titulo: 'Responsável', valor: (x) => x.responsavel },
            { titulo: 'Ação', valor: (x) => NOMES_ACAO[x.acao] ?? x.acao },
            { titulo: 'Cadastro', valor: (x) => nomeCadastro(x.cadastro) },
            { titulo: 'Item', valor: (x) => x.item ?? '' },
            { titulo: 'O que mudou', valor: (x) => x.mudou || (x.generico ? 'Sem detalhe' : '') },
          ]}
        />
      )}
    </>
  );
}
