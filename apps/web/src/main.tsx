import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import { AvisoVersao } from './componentes/AvisoVersao';
import { AvisoCobranca } from './componentes/AvisoCobranca';
import { AceiteTermos } from './componentes/AceiteTermos';
import { OfertaBiometria } from './componentes/OfertaBiometria';
import './estilos.css';
import type { Perfil } from './api';
import { ProvedorSessao, useSessao } from './sessao';
import { inicioDe, podeAcessar } from './acesso';
import { Layout } from './componentes/Layout';
import { Entrar } from './paginas/Entrar';
import { EsqueciSenha } from './paginas/EsqueciSenha';
import { ConviteUsuario } from './paginas/ConviteUsuario';
import { PortaEntrada } from './componentes/EscolhaTipo';
import { Painel } from './paginas/Painel';
import { Empresa } from './paginas/Empresa';
import { Usuarios } from './paginas/Usuarios';
import { Conta } from './paginas/Conta';
import { AdminEmpresas } from './paginas/AdminEmpresas';
import { AdminAcompanhamento } from './paginas/AdminAcompanhamento';
import { AdminContratoHistorico } from './paginas/AdminContratoHistorico';
import { AssinarVisita } from './paginas/AssinarVisita';
import { RelatorioVisitaPublico } from './paginas/RelatorioVisitaPublico';
import { MaterialPublicitario } from './paginas/MaterialPublicitario';
import { ContratosSistema, PropostasSistema } from './paginas/ComercialSistema';
import { ComercialInteressados } from './paginas/ComercialInteressados';
import { Interesse } from './paginas/Interesse';
import { Aceite } from './paginas/Aceite';
import { OAuthAutorizar } from './paginas/OAuthAutorizar';
import { Motoristas } from './paginas/Motoristas';
import { Fornecedores } from './paginas/Fornecedores';
import { ContasPagarReceber } from './paginas/ContasPagarReceber';
import { Lancamentos, RedirecionaNotas } from './paginas/Lancamentos';
import { Lancamento } from './paginas/Lancamento';
import { ContasFinanceiras } from './paginas/ContasFinanceiras';
import { PlanoContas } from './paginas/PlanoContas';
import { Nota } from './paginas/Nota';
import { FinMedicoes } from './paginas/FinMedicoes';
import { NovaSolicitacao, SolicitacaoDetalhe, SupSolicitacoes } from './paginas/SupSolicitacoes';
import { CotacaoDetalhe, NovaCotacao, SupCotacoes } from './paginas/SupCotacoes';
import { PedidoDetalhe, SupPedidos } from './paginas/SupPedidos';
import { SupPermutas, NovaPermuta, PermutaDetalhe, PermutaRomaneio } from './paginas/SupPermutas';
import { SupConferenciaUnidades } from './paginas/SupConferenciaUnidades';
import { SupAprovacoes } from './paginas/SupAprovacoes';
import { ContratoDetalhe, NovoContrato, SupContratos } from './paginas/SupContratos';
import { MedicaoDetalhe, NovaMedicao, SupMedicoes } from './paginas/SupMedicoes';
import { AutorizacaoDetalhe, SupAutorizacoes } from './paginas/SupAutorizacoes';
import { SupEstoque } from './paginas/SupEstoque';
import { EstoqueEtiquetasImprimir } from './paginas/EstoqueEtiquetas';
import { PatrimonioEtiquetasImprimir, SupPatrimonio } from './paginas/SupPatrimonio';
import { SupRelatorios } from './paginas/SupRelatorios';
import { Regras } from './paginas/Regras';
import { RelFinanceiro } from './paginas/RelFinanceiro';
import { RelAdm } from './paginas/RelAdm';
import { RelConfig } from './paginas/RelConfig';
import { RelGerencial } from './paginas/RelGerencial';
import { Conciliacao } from './paginas/Conciliacao';
import { ComVendas, EditarVenda, NovaVenda, VendaDetalhe } from './paginas/Comercial';
import { ComPropostas, PropostaDetalhe, PropostaEditar, PropostaImprimir, PropostaNova } from './paginas/Propostas';
import { ComContratoDetalhe } from './paginas/ComContratos';
import { ReciboRecebimento } from './paginas/ReciboRecebimento';
import { Campo } from './paginas/Campo';
import { modoAtual, PERFIS_CAMPO } from './modo';
import { ComContratos } from './paginas/ComContratos';
import { ComContratoNovo } from './paginas/ComContratoNovo';
import { ComRelatoriosContratos } from './paginas/ComRelatoriosContratos';
import { EngTabelas, EngTabelaDetalhe } from './paginas/EngTabelas';
import { EngObras, EngObraNova, EngObraDetalhe } from './paginas/EngObras';
import { EngApropriacao, EngEap, EngInsumos, EngServicos } from './paginas/EngSecoes';
import { EngImportarQuantitativos } from './paginas/EngImportarQuantitativos';
import { EngGruposInsumo } from './paginas/EngGruposInsumo';
import { EngUnidades } from './paginas/EngUnidades';
import { EngGruposServico } from './paginas/EngGruposServico';
import { EngPlanejamento } from './paginas/EngPlanejamento';
import { EngRelatorios } from './paginas/EngRelatorios';
import { EngRdoObras, EngRdoObra, EngRdoDetalhe } from './paginas/EngRdo';
import { EngVisitasObras, EngVisitasObra, EngVisitaDetalhe, EngVisitaRelatorio } from './paginas/EngVisitas';
import { EngCanteiroObras, EngCanteiroObra, EngCanteiroCentral, EngCanteiroBoletimImprimir } from './paginas/EngCanteiro';
import { EngCanteiroVertical } from './paginas/EngCanteiroVertical';
import { EngCanteiroOsEap } from './paginas/EngCanteiroOsEap';
import { EngCampoRelatorios, EngCanteiroOsImprimir } from './paginas/EngCampoRelatorios';
import { PortalTerceiro } from './paginas/PortalTerceiro';
import { EngCampoOs } from './paginas/EngCampoOs';
import { LaudosLista, LaudoGlp, LaudoPatologia, LaudoAvaliacao } from './paginas/Laudos';
import { LaudoEstrutural } from './paginas/LaudoEstrutural';
import { EngAcompanhamento } from './paginas/EngAcompanhamento';
import { GerAdministrativo, GerFinanceiro, GerObras } from './paginas/GerAbas';
import { MuralAvisos } from './paginas/Mural';

// Service worker: confere de hora em hora se há build novo (a aba pode ficar aberta o dia todo).
registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    if (reg) setInterval(() => reg.update().catch(() => undefined), 60 * 60 * 1000);
  },
});

const COMERCIAL: Perfil[] = ['dono', 'gestor', 'vendedor'];

function Protegido({ children, perfis }: { children: ReactNode; perfis?: Perfil[] }) {
  const { carregando, usuario } = useSessao();
  const local = useLocation();
  if (carregando) return <div className="carregando">Carregando…</div>;
  if (!usuario) return <Navigate to="/entrar" replace state={{ de: local.pathname }} />;
  // Primeiro acesso: antes de qualquer outra tela, a pessoa troca a senha inicial.
  if (usuario.senhaProvisoria && local.pathname !== '/conta') return <Navigate to="/conta" replace />;
  if (!podeAcessar(usuario, perfis, local.pathname)) {
    // Volta para a tela inicial do perfil. Se nem ela abre, mostra o aviso em vez de redirecionar sem fim (tela em branco).
    const inicio = inicioDe(usuario);
    if (local.pathname === inicio) return <SemAcesso />;
    return <Navigate to={inicio} replace />;
  }
  return <>{children}</>;
}

function SemAcesso() {
  return (
    <div className="card" style={{ margin: 24 }}>
      <h1 style={{ fontSize: 24 }}>Sem acesso a esta tela</h1>
      <p className="muted">Peça ao dono ou a um administrador para liberar o módulo no seu usuário.</p>
    </div>
  );
}

function NaoEncontrado() {
  return (
    <div className="card">
      <h1 style={{ fontSize: 24 }}>Página não encontrada</h1>
      <p className="muted">O endereço pode ter mudado.</p>
      <Link to="/">Voltar ao painel</Link>
    </div>
  );
}

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    <ProvedorSessao>
      <AvisoCobranca />
      <PortaEntrada>
      <BrowserRouter>
        <Routes>
          <Route path="/entrar" element={<Entrar />} />
          <Route path="/esqueci" element={<EsqueciSenha />} />
          <Route path="/convite/:token" element={<ConviteUsuario />} />
          <Route path="/interesse" element={<Interesse />} />
          <Route path="/aceite/:codigo" element={<Aceite />} />
          <Route path="/oauth/authorize" element={<OAuthAutorizar />} />
          <Route path="/assinar/:token" element={<AssinarVisita />} />
          <Route path="/relatorio/:token" element={<RelatorioVisitaPublico />} />
          <Route
            element={
              <Protegido>
                <Casca />
              </Protegido>
            }
          >
            <Route index element={<InicioModo />} />
            <Route path="campo" element={<Protegido perfis={[...PERFIS_CAMPO]}><Campo /></Protegido>} />
            <Route path="empresa" element={<Protegido perfis={['dono', 'gestor']}><Empresa /></Protegido>} />
            <Route path="usuarios" element={<Protegido perfis={['dono', 'gestor']}><Usuarios /></Protegido>} />
            <Route path="fin/pagar-receber" element={<Protegido perfis={['dono', 'gestor']}><ContasPagarReceber /></Protegido>} />
            <Route path="fin/parcelas/:id/recibo" element={<Protegido perfis={['dono', 'gestor']}><ReciboRecebimento /></Protegido>} />
            <Route path="fin/lancamentos" element={<Protegido perfis={['dono', 'gestor']}><Lancamentos /></Protegido>} />
            <Route path="fin/lancamentos/:id" element={<Protegido perfis={['dono', 'gestor']}><Lancamento /></Protegido>} />
            <Route path="fin/contas" element={<Protegido perfis={['dono', 'gestor']}><ContasFinanceiras /></Protegido>} />
            <Route path="fin/notas" element={<Protegido perfis={['dono', 'gestor']}><RedirecionaNotas /></Protegido>} />
            <Route path="fin/medicoes-aprovadas" element={<Protegido perfis={['dono', 'gestor']}><FinMedicoes /></Protegido>} />
            <Route path="fin/notas/:id" element={<Protegido perfis={['dono', 'gestor']}><Nota /></Protegido>} />
            <Route path="fin/relatorios" element={<Protegido perfis={['dono', 'gestor']}><RelFinanceiro /></Protegido>} />
            <Route path="adm/relatorios" element={<Protegido perfis={['dono', 'gestor']}><RelAdm /></Protegido>} />
            <Route path="config/relatorios" element={<Protegido perfis={['dono', 'gestor']}><RelConfig /></Protegido>} />
            <Route path="ger/financeiro" element={<Protegido perfis={['dono', 'gestor']}><GerFinanceiro /></Protegido>} />
            <Route path="ger/obras" element={<Protegido perfis={['dono', 'gestor']}><GerObras /></Protegido>} />
            <Route path="ger/administrativo" element={<Protegido perfis={['dono', 'gestor']}><GerAdministrativo /></Protegido>} />
            <Route path="ger/relatorios" element={<Protegido perfis={['dono', 'gestor']}><RelGerencial /></Protegido>} />
            {/* Endereços antigos: as telas viraram abas do Gerencial (assim o menu destaca o item certo). */}
            <Route path="ger/acompanhamento" element={<Navigate to="/ger/obras?aba=acompanhamento" replace />} />
            <Route path="ger/indicadores" element={<Navigate to="/ger/administrativo?aba=indicadores" replace />} />
            <Route path="ger/dre" element={<Navigate to="/ger/financeiro?aba=dre" replace />} />
            <Route path="ger/fluxo" element={<Navigate to="/ger/financeiro?aba=fluxo" replace />} />
            <Route path="fin/conciliacao" element={<Protegido perfis={['dono', 'gestor']}><Conciliacao /></Protegido>} />
            <Route path="fin/regras" element={<Protegido perfis={['dono', 'gestor']}><Regras /></Protegido>} />
            <Route path="fin/plano-contas" element={<Protegido perfis={['dono', 'gestor']}><PlanoContas /></Protegido>} />
            <Route path="adm/clientes" element={<Protegido perfis={['dono', 'gestor']}><Fornecedores key="clientes" categoria="cliente" /></Protegido>} />
            <Route path="adm/fornecedores" element={<Protegido perfis={['dono', 'gestor']}><Fornecedores categoria="fornecedor" /></Protegido>} />
            <Route path="adm/credores" element={<Protegido perfis={['dono', 'gestor']}><Fornecedores categoria="credor" /></Protegido>} />
            <Route path="adm/colaboradores" element={<Protegido perfis={['dono', 'gestor']}><Motoristas key="colaboradores" modo="colaboradores" /></Protegido>} />
            <Route path="sup/solicitacoes" element={<Protegido perfis={['dono', 'gestor']}><SupSolicitacoes /></Protegido>} />
            <Route path="sup/solicitacoes/nova" element={<Protegido perfis={['dono', 'gestor']}><NovaSolicitacao /></Protegido>} />
            <Route path="sup/solicitacoes/:id" element={<Protegido perfis={['dono', 'gestor']}><SolicitacaoDetalhe /></Protegido>} />
            <Route path="sup/solicitacoes-servico/:id" element={<Protegido perfis={['dono', 'gestor']}><SolicitacaoDetalhe /></Protegido>} />
            <Route path="sup/solicitacoes-servico" element={<Protegido perfis={['dono', 'gestor']}><SupSolicitacoes tipo="servico" /></Protegido>} />
            <Route path="sup/solicitacoes-servico/nova" element={<Protegido perfis={['dono', 'gestor']}><NovaSolicitacao tipo="servico" /></Protegido>} />
            <Route path="sup/cotacoes" element={<Protegido perfis={['dono', 'gestor']}><SupCotacoes /></Protegido>} />
            <Route path="sup/cotacoes/nova" element={<Protegido perfis={['dono', 'gestor']}><NovaCotacao /></Protegido>} />
            <Route path="sup/cotacoes/:id" element={<Protegido perfis={['dono', 'gestor']}><CotacaoDetalhe /></Protegido>} />
            <Route path="sup/pedidos" element={<Protegido perfis={['dono', 'gestor', 'almoxarife']}><SupPedidos /></Protegido>} />
            <Route path="sup/pedidos/:id" element={<Protegido perfis={['dono', 'gestor', 'almoxarife']}><PedidoDetalhe /></Protegido>} />
            <Route path="sup/conferencia-unidades" element={<Protegido perfis={['dono', 'gestor', 'almoxarife']}><SupConferenciaUnidades /></Protegido>} />
            <Route path="sup/permutas" element={<Protegido perfis={['dono', 'gestor']}><SupPermutas /></Protegido>} />
            <Route path="sup/permutas/nova" element={<Protegido perfis={['dono', 'gestor']}><NovaPermuta /></Protegido>} />
            <Route path="sup/permutas/:id" element={<Protegido perfis={['dono', 'gestor']}><PermutaDetalhe /></Protegido>} />
            <Route path="sup/permutas/:id/editar" element={<Protegido perfis={['dono', 'gestor']}><NovaPermuta /></Protegido>} />
            <Route path="sup/permutas/:id/romaneio" element={<Protegido perfis={['dono', 'gestor']}><PermutaRomaneio /></Protegido>} />
            <Route path="sup/contratos" element={<Protegido perfis={['dono', 'gestor']}><SupContratos /></Protegido>} />
            <Route path="sup/contratos/novo" element={<Protegido perfis={['dono', 'gestor']}><NovoContrato /></Protegido>} />
            <Route path="sup/contratos/:id" element={<Protegido perfis={['dono', 'gestor']}><ContratoDetalhe /></Protegido>} />
            <Route path="sup/medicoes" element={<Protegido perfis={['dono', 'gestor']}><SupMedicoes /></Protegido>} />
            <Route path="sup/medicoes/nova" element={<Protegido perfis={['dono', 'gestor']}><NovaMedicao /></Protegido>} />
            <Route path="sup/medicoes/:id" element={<Protegido perfis={['dono', 'gestor']}><MedicaoDetalhe /></Protegido>} />
            <Route path="sup/estoque" element={<Protegido perfis={['dono', 'gestor', 'almoxarife']}><SupEstoque /></Protegido>} />
            <Route path="sup/patrimonio" element={<Protegido perfis={['dono', 'gestor', 'almoxarife', 'engenheiro_obra']}><SupPatrimonio /></Protegido>} />
            <Route path="sup/patrimonio/etiquetas/imprimir" element={<Protegido perfis={['dono', 'gestor', 'almoxarife', 'engenheiro_obra']}><PatrimonioEtiquetasImprimir /></Protegido>} />
            <Route path="sup/estoque/etiquetas/imprimir" element={<Protegido perfis={['dono', 'gestor', 'almoxarife']}><EstoqueEtiquetasImprimir /></Protegido>} />
            <Route path="sup/autorizacoes" element={<Protegido perfis={['dono', 'gestor']}><SupAutorizacoes /></Protegido>} />
            <Route path="sup/autorizacoes/:id" element={<Protegido perfis={['dono', 'gestor']}><AutorizacaoDetalhe /></Protegido>} />
            <Route path="ger/aprovacoes" element={<Protegido perfis={['dono', 'gestor']}><SupAprovacoes /></Protegido>} />
            <Route path="sup/aprovacoes" element={<Navigate to="/ger/aprovacoes" replace />} />
            <Route path="sup/relatorios" element={<Protegido perfis={['dono', 'gestor']}><SupRelatorios /></Protegido>} />
            <Route path="com/propostas" element={<Protegido perfis={COMERCIAL}><ComPropostas /></Protegido>} />
            <Route path="com/propostas/nova" element={<Protegido perfis={COMERCIAL}><PropostaNova /></Protegido>} />
            <Route path="com/propostas/:id" element={<Protegido perfis={COMERCIAL}><PropostaDetalhe /></Protegido>} />
            <Route path="com/contratos" element={<Protegido perfis={COMERCIAL}><ComContratos /></Protegido>} />
            <Route path="com/contratos/novo" element={<Protegido perfis={['dono', 'gestor']}><ComContratoNovo /></Protegido>} />
            <Route path="com/contratos/:id" element={<Protegido perfis={COMERCIAL}><ComContratoDetalhe /></Protegido>} />
            <Route path="com/propostas/:id/editar" element={<Protegido perfis={COMERCIAL}><PropostaEditar /></Protegido>} />
            <Route path="com/propostas/:id/imprimir" element={<Protegido perfis={COMERCIAL}><PropostaImprimir /></Protegido>} />
            <Route path="eng/tabelas" element={<Protegido perfis={['dono', 'gestor']}><EngTabelas /></Protegido>} />
            <Route path="eng/tabelas/:id" element={<Protegido perfis={['dono', 'gestor']}><EngTabelaDetalhe /></Protegido>} />
            <Route path="eng/obras" element={<Protegido perfis={['dono', 'gestor']}><EngObras /></Protegido>} />
            <Route path="eng/obras/nova" element={<Protegido perfis={['dono', 'gestor']}><EngObraNova /></Protegido>} />
            <Route path="eng/obras/:id" element={<Protegido perfis={['dono', 'gestor']}><EngObraDetalhe /></Protegido>} />
            <Route path="eng/insumos" element={<Protegido perfis={['dono', 'gestor']}><EngInsumos /></Protegido>} />
            <Route path="eng/unidades" element={<Protegido perfis={['dono', 'gestor', 'orcamentista']}><EngUnidades /></Protegido>} />
            <Route path="eng/grupos-insumos" element={<Protegido perfis={['dono', 'gestor']}><EngGruposInsumo /></Protegido>} />
            <Route path="eng/grupos-servicos" element={<Protegido perfis={['dono', 'gestor']}><EngGruposServico /></Protegido>} />
            <Route path="eng/servicos" element={<Protegido perfis={['dono', 'gestor']}><EngServicos /></Protegido>} />
            <Route path="eng/apropriacao" element={<Protegido perfis={['dono', 'gestor']}><EngApropriacao /></Protegido>} />
            <Route path="eng/eap" element={<Protegido perfis={['dono', 'gestor']}><EngEap /></Protegido>} />
            <Route path="eng/importar-quantitativos" element={<Protegido perfis={['dono', 'gestor']}><EngImportarQuantitativos /></Protegido>} />
            <Route path="eng/planejamento" element={<Protegido perfis={['dono', 'gestor']}><EngPlanejamento /></Protegido>} />
            <Route path="eng/relatorios" element={<Protegido perfis={['dono', 'gestor']}><EngRelatorios /></Protegido>} />
            <Route path="laudos/glp" element={<Protegido perfis={['dono', 'gestor']}><LaudosLista tipo="glp" titulo="Laudo de GLP" descricao="Laudos de rede e central de gás (instalações em PEX ou galvanizado)." /></Protegido>} />
            <Route path="laudos/glp/:id" element={<Protegido perfis={['dono', 'gestor']}><LaudoGlp /></Protegido>} />
            <Route path="laudos/avaliacoes/:id" element={<Protegido perfis={['dono', 'gestor']}><LaudoAvaliacao /></Protegido>} />
            <Route path="laudos/patologias/:id" element={<Protegido perfis={['dono', 'gestor']}><LaudoPatologia /></Protegido>} />
            <Route path="laudos/avaliacoes" element={<Protegido perfis={['dono', 'gestor']}><LaudosLista tipo="avaliacao" titulo="Laudo de avaliações" descricao="Laudos de avaliação de imóveis e bens." /></Protegido>} />
            <Route path="laudos/patologias" element={<Protegido perfis={['dono', 'gestor']}><LaudosLista tipo="patologia" titulo="Laudo de patologias" descricao="Laudos de patologias da construção." /></Protegido>} />
            <Route path="laudos/estruturais" element={<Protegido perfis={['dono', 'gestor']}><LaudosLista tipo="estrutural" titulo="Laudo estrutural" descricao="Vistoria e análise de estruturas existentes: fissuras, deformações, corrosão e mudança de uso." /></Protegido>} />
            <Route path="laudos/estruturais/:id" element={<Protegido perfis={['dono', 'gestor']}><LaudoEstrutural /></Protegido>} />
            <Route path="eng/rdo" element={<Protegido perfis={['dono', 'gestor']}><EngRdoObras /></Protegido>} />
            <Route path="eng/rdo/:obraId" element={<Protegido perfis={['dono', 'gestor']}><EngRdoObra /></Protegido>} />
            <Route path="eng/rdo/:obraId/:rdoId" element={<Protegido perfis={['dono', 'gestor']}><EngRdoDetalhe /></Protegido>} />
            <Route path="eng/campo-os" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCampoOs /></Protegido>} />
            <Route path="eng/campo-relatorios" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCampoRelatorios /></Protegido>} />
            <Route path="eng/canteiro/:obraId/os/:osId" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCanteiroOsImprimir /></Protegido>} />
            <Route path="eng/canteiro" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCanteiroObras /></Protegido>} />
            <Route path="eng/canteiro/:obraId" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCanteiroObra /></Protegido>} />
            <Route path="eng/canteiro/:obraId/vertical" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCanteiroVertical /></Protegido>} />
            <Route path="eng/canteiro/:obraId/os-eap" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCanteiroOsEap /></Protegido>} />
            <Route path="eng/canteiro/:obraId/:tipo" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCanteiroCentral /></Protegido>} />
            <Route path="eng/canteiro/:obraId/:tipo/boletins/:boletimId" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra', 'mestre_obra']}><EngCanteiroBoletimImprimir /></Protegido>} />
            <Route path="eng/visitas" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra']}><EngVisitasObras /></Protegido>} />
            <Route path="eng/visitas/:obraId" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra']}><EngVisitasObra /></Protegido>} />
            <Route path="eng/visitas/:obraId/:visitaId" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra']}><EngVisitaDetalhe /></Protegido>} />
            <Route path="eng/visitas/:obraId/:visitaId/relatorio" element={<Protegido perfis={['dono', 'gestor', 'engenheiro_obra']}><EngVisitaRelatorio /></Protegido>} />
            <Route path="eng/acompanhamento" element={<Protegido perfis={['dono', 'gestor']}><EngAcompanhamento /></Protegido>} />
            <Route path="com/vendas" element={<Protegido perfis={COMERCIAL}><ComVendas /></Protegido>} />
            <Route path="com/vendas/nova" element={<Protegido perfis={COMERCIAL}><NovaVenda /></Protegido>} />
            <Route path="com/vendas/:id" element={<Protegido perfis={COMERCIAL}><VendaDetalhe /></Protegido>} />
            <Route path="com/vendas/:id/editar" element={<Protegido perfis={COMERCIAL}><EditarVenda /></Protegido>} />
            <Route path="com/relatorios" element={<Protegido perfis={COMERCIAL}><ComRelatoriosContratos /></Protegido>} />
            <Route path="ger/producao-equipe" element={<Navigate to="/ger/obras?aba=producao" replace />} />
            <Route path="mural" element={<MuralAvisos />} />
            <Route path="conta" element={<Conta />} />
            <Route path="admin/empresas" element={<Protegido perfis={['admin_sistema']}><AdminEmpresas /></Protegido>} />
            <Route path="admin/empresas/:id/historico" element={<Protegido perfis={['admin_sistema']}><AdminContratoHistorico /></Protegido>} />
            <Route path="admin/acompanhamento" element={<Protegido perfis={['admin_sistema']}><AdminAcompanhamento /></Protegido>} />
            <Route path="comercial-sistema/propostas" element={<Protegido perfis={['admin_sistema']}><PropostasSistema /></Protegido>} />
            <Route path="comercial-sistema/contratos" element={<Protegido perfis={['admin_sistema']}><ContratosSistema /></Protegido>} />
            <Route path="comercial-sistema/material" element={<Protegido perfis={['admin_sistema']}><MaterialPublicitario /></Protegido>} />
            <Route path="comercial-sistema/interessados" element={<Protegido perfis={['admin_sistema']}><ComercialInteressados /></Protegido>} />
            <Route path="*" element={<NaoEncontrado />} />
          </Route>
        </Routes>
      </BrowserRouter>
      </PortaEntrada>
      <AvisoVersao />
      <AceiteTermos />
      <OfertaBiometria />
    </ProvedorSessao>
  </StrictMode>,
);

/** O terceirizado não tem o sistema por trás: só a área das ordens de serviço dele. */
function Casca() {
  const { usuario } = useSessao();
  return usuario?.perfil === 'terceirizado' ? <PortalTerceiro /> : <Layout />;
}

/** Tela inicial: no modo campo (e para quem tem telas de campo), abre o modo campo; senão, o painel. */
function InicioModo() {
  const { usuario } = useSessao();
  if (usuario && (PERFIS_CAMPO as readonly string[]).includes(usuario.perfil) && modoAtual() === 'campo') return <Navigate to="/campo" replace />;
  return <Painel />;
}
