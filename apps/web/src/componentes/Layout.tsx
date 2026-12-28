import { FaixaTeste } from './AmbienteTeste';
import { useEffect, useState, type ReactNode, Fragment } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { NOMES_PERFIL, type Modulo as ModuloApp, type Perfil } from '../api';
import { podeAcessar, temModulo } from '../acesso';
import { useSessao } from '../sessao';
import { Logo } from './Logo';
import { lerEscolha } from './EscolhaTipo';
import { modoAtual, PERFIS_CAMPO, salvarModo } from '../modo';
import { abrirNovidades, iniciarAjuda, iniciarNovidades } from '../novidades';

const ORDEM_CONSTRUTORA = ['engenharia', 'suprimentos', 'financeiro', 'comercial', 'laudos', 'gerencial', 'administrativo', 'configuracoes'];
import {
  IconeCapacete,
  IconeCarrinho,
  IconeBomba,
  IconeConta,
  IconeDinheiro,
  IconeEngrenagem,
  IconeGrafico,
  IconeInicio,
  IconeMenu,
  IconePasta,
  IconeEmpresa,
  IconeVenda,
} from './Icones';

type Item = { rotulo: string; para?: string; arquivo?: string; etapa?: number; perfis?: Perfil[]; soDemo?: boolean; soAdmin?: boolean; livre?: boolean; soConstrutora?: boolean; soConcreteira?: boolean; secao?: string; tambem?: string[] };
/** A tela atual é deste item (ou de uma tela que só se abre a partir dele, em `tambem`)? */
const ehDoItem = (i: Item, caminho: string) =>
  [i.para, ...(i.tambem ?? [])].some((p) => p && (caminho === p || caminho.startsWith(`${p}/`)));
type Modulo = { id: string; numero?: number; titulo: string; icone: ReactNode; perfis?: Perfil[]; itens: Item[] };

const GESTAO: Perfil[] = ['dono', 'gestor'];

export const MODULOS: Modulo[] = [
  {
    id: 'admin',
    titulo: 'Construtoras',
    icone: <IconeEmpresa />,
    perfis: ['admin_sistema'],
    itens: [
      { rotulo: 'Construtoras clientes', para: '/admin/empresas' },
      { rotulo: 'Acompanhamento', para: '/admin/acompanhamento' },
    ],
  },
  {
    id: 'comercial-sistema',
    titulo: 'Comercial',
    icone: <IconeVenda />,
    perfis: ['admin_sistema'],
    itens: [
      { rotulo: 'Propostas do sistema', para: '/comercial-sistema/propostas' },
      { rotulo: 'Contratos do sistema', para: '/comercial-sistema/contratos' },
      { rotulo: 'Material publicitário', para: '/comercial-sistema/material' },
      { rotulo: 'Interessados (QR code)', para: '/comercial-sistema/interessados' },
    ],
  },
  {
    id: 'comercial',
    titulo: 'Comercial',
    icone: <IconeVenda />,
    perfis: ['dono', 'gestor', 'vendedor'],
    itens: [
      { rotulo: 'Propostas', para: '/com/propostas', tambem: ['/com/vendas'] },
      { rotulo: 'Contratos', para: '/com/contratos' },
      { rotulo: 'Relatórios', para: '/com/relatorios' },
    ],
  },
  {
    id: 'laudos',
    titulo: 'Laudos',
    icone: <IconePasta />,
    perfis: ['dono', 'gestor'],
    itens: [
      { rotulo: 'Laudo de GLP', para: '/laudos/glp' },
      { rotulo: 'Laudo de Avaliações', para: '/laudos/avaliacoes' },
      { rotulo: 'Laudo de Patologias', para: '/laudos/patologias' },
      { rotulo: 'Laudo Estrutural', para: '/laudos/estruturais' },
    ],
  },
  {
    id: 'engenharia',
    titulo: 'Engenharia',
    icone: <IconeCapacete />,
    perfis: GESTAO,
    itens: [
      { rotulo: 'Obras', para: '/eng/obras', secao: 'Obra' },
      { rotulo: 'EAP e orçamento', para: '/eng/eap', secao: 'Obra', tambem: ['/eng/apropriacao'] },
      { rotulo: 'Planejamento', para: '/eng/planejamento', secao: 'Obra' },
      { rotulo: 'Importar quantitativos', para: '/eng/importar-quantitativos', secao: 'Obra' },
      { rotulo: 'Canteiro de obra', para: '/eng/canteiro', secao: 'Campo' },
      { rotulo: 'OS em campo', para: '/eng/campo-os', secao: 'Campo', perfis: ['dono', 'gestor', 'engenheiro_obra', 'mestre_obra'] },
      { rotulo: 'Diário de obra (RDO)', para: '/eng/rdo', secao: 'Campo' },
      { rotulo: 'Visitas de acompanhamento', para: '/eng/visitas', secao: 'Campo' },
      { rotulo: 'Medições físicas', para: '/eng/acompanhamento', secao: 'Campo' },
      { rotulo: 'Relatórios', para: '/eng/campo-relatorios', secao: 'Campo' },
      { rotulo: 'Insumos', para: '/eng/insumos', secao: 'Cadastros' },
      { rotulo: 'Grupos de insumos', para: '/eng/grupos-insumos', secao: 'Cadastros' },
      { rotulo: 'Serviços', para: '/eng/servicos', secao: 'Cadastros' },
      { rotulo: 'Grupos de serviços', para: '/eng/grupos-servicos', secao: 'Cadastros' },
      { rotulo: 'Tabelas de referência', para: '/eng/tabelas', secao: 'Cadastros' },
      { rotulo: 'Unidades', para: '/eng/unidades', secao: 'Cadastros' },
      { rotulo: 'Relatórios', para: '/eng/relatorios', secao: '' },
    ],
  },
  {
    id: 'suprimentos',
    titulo: 'Suprimentos',
    icone: <IconeCarrinho />,
    perfis: GESTAO,
    itens: [
      { rotulo: 'Solicitações de compra', para: '/sup/solicitacoes' },
      { rotulo: 'Solicitação de serviços', para: '/sup/solicitacoes-servico' },
      { rotulo: 'Cotações e mapa', para: '/sup/cotacoes' },
      { rotulo: 'Pedidos de compra', para: '/sup/pedidos' },
      { rotulo: 'Contratos', para: '/sup/contratos' },
      { rotulo: 'Permutas', para: '/sup/permutas' },
      { rotulo: 'Conferência de unidades', para: '/sup/conferencia-unidades' },
      { rotulo: 'Medições', para: '/sup/medicoes' },
      { rotulo: 'Estoque', para: '/sup/estoque' },
      { rotulo: 'Ferramentas e equipamentos', para: '/sup/patrimonio' },
      { rotulo: 'Relatórios', para: '/sup/relatorios' },
    ],
  },
  {
    id: 'financeiro',
    titulo: 'Financeiro',
    icone: <IconeDinheiro />,
    perfis: GESTAO,
    itens: [
      { rotulo: 'Contas a pagar e receber', para: '/fin/pagar-receber' },
      { rotulo: 'Medições aprovadas', para: '/fin/medicoes-aprovadas' },
      { rotulo: 'Lançamentos', para: '/fin/lancamentos', tambem: ['/fin/regras'] },
      { rotulo: 'Bancos e caixa', para: '/fin/contas' },
      { rotulo: 'Conciliação OFX', para: '/fin/conciliacao' },
      { rotulo: 'Plano de contas', para: '/fin/plano-contas' },
      { rotulo: 'Relatórios', para: '/fin/relatorios' },
    ],
  },
  {
    id: 'gerencial',
    titulo: 'Gerencial',
    icone: <IconeGrafico />,
    perfis: GESTAO,
    itens: [
      { rotulo: 'Gerencial Financeiro', para: '/ger/financeiro' },
      { rotulo: 'Gerencial Obras', para: '/ger/obras' },
      { rotulo: 'Gerencial Administrativo', para: '/ger/administrativo' },
      { rotulo: 'Relatórios gerais', para: '/ger/relatorios' },
      { rotulo: 'Autorizações de pagamento', para: '/sup/autorizacoes' },
      { rotulo: 'Aprovações', para: '/ger/aprovacoes' },
    ],
  },
  {
    id: 'administrativo',
    titulo: 'Administrativo',
    icone: <IconePasta />,
    perfis: GESTAO,
    itens: [
      { rotulo: 'Clientes', para: '/adm/clientes' },
      { rotulo: 'Fornecedores', para: '/adm/fornecedores' },
      { rotulo: 'Credores', para: '/adm/credores' },
      { rotulo: 'Colaboradores', para: '/adm/colaboradores' },
      { rotulo: 'Relatórios', para: '/adm/relatorios' },
    ],
  },
  {
    id: 'configuracoes',
    titulo: 'Configurações',
    icone: <IconeEngrenagem />,
    itens: [
      { rotulo: 'Empresa', para: '/empresa', perfis: GESTAO },
      { rotulo: 'Usuários e acessos', para: '/usuarios', soAdmin: true },
      { rotulo: 'Mural de avisos', para: '/mural', livre: true },
      { rotulo: 'Minha conta', para: '/conta', livre: true },
      { rotulo: 'Relatórios de uso', para: '/config/relatorios', perfis: GESTAO },
      { rotulo: 'Manual de operação', arquivo: '/manual/agrega-construtoras-manual-de-operacao.pdf', livre: true, soConstrutora: true },
      { rotulo: 'Extrato OFX de demonstração', arquivo: '/api/demo/extrato.ofx', perfis: GESTAO, soDemo: true },
      { rotulo: 'NF-e de demonstração (XML)', arquivo: '/api/demo/nfe-posto.xml', perfis: GESTAO, soDemo: true, soConcreteira: true },
    ],
  },
];

function permitido(perfis: Perfil[] | undefined, perfil: Perfil) {
  return !perfis || perfis.includes(perfil);
}

function MenuModulos({ perfil, caminho, aoNavegar }: { perfil: Perfil; caminho: string; aoNavegar?: () => void }) {
  const { empresa, usuario } = useSessao();
  const demo = empresa?.plano === 'demonstracao';
  // Sanfona: um clique no módulo abre os itens; outro clique fecha. O módulo da tela atual abre sozinho.
  const [aberto, setAberto] = useState<string | null>(null);
  const [secoes, setSecoes] = useState<Record<string, boolean>>({});
  // Módulos liberados para o usuário; dentro deles, as telas do perfil (ou todas, se o módulo foi dado a mais).
  const itemOk = (m: Modulo, i: Item) => {
    if (i.soDemo && !demo) return false;
    if (i.soConcreteira && lerEscolha() === 'construtora') return false;
    if (i.soConstrutora && lerEscolha() !== 'construtora') return false;
    if (i.livre) return true;
    if (i.soAdmin) return !!usuario?.administrador;
    if (i.arquivo) return permitido(i.perfis, perfil) && temModulo(usuario, 'configuracoes');
    return podeAcessar(usuario, i.perfis ?? m.perfis, i.para ?? '');
  };
  // Construtora: menu próprio, nesta ordem; os módulos da concreteira não aparecem.
  const construtora = lerEscolha() === 'construtora';
  // Engenharia é um módulo como os outros. O engenheiro de obra vê também Suprimentos, só com Contratos e Medições das obras dele.
  const modulos = MODULOS.filter((m) =>
    m.id === 'admin' || m.id === 'comercial-sistema' ? perfil === 'admin_sistema' : m.id === 'configuracoes' || temModulo(usuario, m.id as ModuloApp) || (m.id === 'suprimentos' && perfil === 'engenheiro_obra'),
  )
    .filter((m) => !construtora || m.id === 'admin' || m.id === 'comercial-sistema' || ORDEM_CONSTRUTORA.includes(m.id))
    .sort((a, b) => (construtora ? ORDEM_CONSTRUTORA.indexOf(a.id) - ORDEM_CONSTRUTORA.indexOf(b.id) : 0))
    .map((m) => ({ ...m, itens: m.itens.filter((i) => itemOk(m, i)) }))
    .filter((m) => m.itens.length);
  const ehAtual = (m: Modulo) => m.itens.some((i) => ehDoItem(i, caminho));
  const idAtual = modulos.find(ehAtual)?.id ?? null;
  useEffect(() => {
    if (idAtual) setAberto(idAtual);
  }, [idAtual]);

  return (
    <>
      <NavLink to="/" end className={({ isActive }) => `modulo-topo inicio ${isActive ? 'ativo' : ''}`} onClick={aoNavegar}>
        <IconeInicio />
        <span>Painel</span>
      </NavLink>
      {modulos.map((m) => {
        const atual = m.id === idAtual;
        return (
          <div key={m.id} className={`modulo ${aberto === m.id ? 'aberto' : ''} ${atual ? 'atual' : ''}`}>
            <button
              type="button"
              className="modulo-topo"
              aria-expanded={aberto === m.id}
              aria-controls={`sub-${m.id}`}
              onClick={() => {
                // Ao abrir o módulo, as seções voltam ao estado inicial (fechadas).
                setSecoes({});
                setAberto((a) => (a === m.id ? null : m.id));
              }}
            >
              {m.icone}
              <span>{m.titulo}</span>
              <svg className="seta" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
            <div className="sub" id={`sub-${m.id}`}>
              <div className="sub-dentro">
                {m.itens.map((it, n) => {
                  const nova = it.secao && it.secao !== m.itens[n - 1]?.secao;
                  const semSecao = it.secao === '' && m.itens[n - 1]?.secao;
                  // Seção começa fechada (menos a da tela atual) e cada clique abre ou fecha. Item sem seção aparece sempre.
                  const aberta = !it.secao || (secoes[it.secao] ?? m.itens.some((x) => x.secao === it.secao && ehDoItem(x, caminho)));
                  const link = it.arquivo ? (
                    <a key={it.rotulo} href={it.arquivo} download onClick={aoNavegar}>
                      {it.rotulo}
                    </a>
                  ) : it.para ? (
                    <NavLink key={it.rotulo} to={it.para} className={({ isActive }) => (isActive || ehDoItem(it, caminho) ? 'ativo' : undefined)} onClick={aoNavegar}>
                      {it.rotulo}
                    </NavLink>
                  ) : (
                    <span key={it.rotulo} className="item-off" title="Em breve">
                      {it.rotulo}
                      <span className="etapa">em breve</span>
                    </span>
                  );
                  return (
                    <Fragment key={it.rotulo}>
                      {nova && (
                        <button type="button" className="sub-secao" aria-expanded={aberta} onClick={() => setSecoes((s) => ({ ...s, [it.secao!]: !aberta }))}>
                          {aberta ? '▾' : '▸'} {it.secao} ({m.itens.filter((x) => x.secao === it.secao).length})
                        </button>
                      )}
                      {semSecao && <span className="sub-secao" />}
                      {aberta && link}
                    </Fragment>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

export function Layout() {
  const { usuario, empresa, cobranca, ambienteTeste, carregando, sair } = useSessao();
  const navegar = useNavigate();
  const local = useLocation();
  const [gaveta, setGaveta] = useState(false);

  useEffect(() => setGaveta(false), [local.pathname]);

  const nomeEmpresa = empresa?.nomeFantasia || empresa?.razaoSocial || '';
  const novidadesOpcoes = usuario
    ? { org: nomeEmpresa, admin: ['dono', 'gestor', 'admin_sistema'].includes(usuario.perfil) || !!usuario.administrador, nome: usuario.nome, usuario: usuario.id }
    : null;
  // Depois do login (e da troca da senha provisória), mostra as novidades da Agrega uma vez por acesso.
  // Não empilha com o aviso de plano (teste acabando, atraso, somente leitura): nesses casos só aparece o aviso.
  const pularNovidades = !!cobranca && (cobranca.regras.popupNoLogin || !cobranca.regras.podeEditar);
  useEffect(() => {
    if (novidadesOpcoes && !carregando && !usuario?.senhaProvisoria) iniciarNovidades({ ...novidadesOpcoes, pular: pularNovidades });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usuario?.id, usuario?.senhaProvisoria, nomeEmpresa, carregando, pularNovidades]);

  // Botão "Ajuda em vídeo" (menu lateral e gaveta do celular): aparece só se o Leo cadastrou a playlist no Conta.
  useEffect(() => {
    if (usuario) document.querySelectorAll<HTMLAnchorElement>('a.ajuda').forEach((a) => void iniciarAjuda(a));
  }, [usuario?.id, gaveta]);

  if (!usuario) return null;
  const perfil = usuario.perfil;
  const gestao = perfil === 'dono' || perfil === 'gestor';
  // Quem tem módulos a mais (ou é administrador) usa o menu completo no celular.
  const menuCompleto = gestao || !!usuario.administrador || !!usuario.modulos || !!usuario.perfilSecundario || ['financeiro', 'administrativo', 'vendedor'].includes(perfil);

  function alternarModo() {
    const proximo = modoAtual() === 'campo' ? 'erp' : 'campo';
    salvarModo(proximo);
    navegar(proximo === 'campo' ? '/campo' : '/');
  }

  async function aoSair() {
    await sair();
    navegar('/entrar');
  }

  const rodape = (
    <div className="rodape">
      <strong>{empresa?.nomeFantasia || empresa?.razaoSocial || 'Agrega'}</strong>
      <span>
        {usuario.nome} · {NOMES_PERFIL[perfil]}{usuario.perfilSecundario ? ` · ${NOMES_PERFIL[usuario.perfilSecundario]}` : ''}
      </span>
      {(PERFIS_CAMPO as readonly string[]).includes(perfil) && (
        <button type="button" onClick={alternarModo}>
          {modoAtual() === 'campo' ? 'Usar ERP completo' : 'Modo campo'}
        </button>
      )}
      <button type="button" onClick={() => novidadesOpcoes && abrirNovidades(novidadesOpcoes)}>
        Novidades
      </button>
      <a className="ajuda" hidden>
        Ajuda em vídeo
      </a>
      <button type="button" onClick={aoSair}>
        Sair
      </button>
    </div>
  );

  const tela = (
    <div className="app">
      <nav className="lateral" aria-label="Menu principal">
        <div className="marca">
          <Logo escuro />
        </div>
        <MenuModulos perfil={perfil} caminho={local.pathname} />
        {rodape}
      </nav>

      {gaveta && (
        <div className="gaveta-fundo" onClick={() => setGaveta(false)}>
          <nav className="lateral gaveta" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
            <div className="marca" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Logo escuro />
              <button type="button" className="fechar" aria-label="Fechar menu" onClick={() => setGaveta(false)}>
                ×
              </button>
            </div>
            <MenuModulos perfil={perfil} caminho={local.pathname} aoNavegar={() => setGaveta(false)} />
            {rodape}
          </nav>
        </div>
      )}

      <header className="topo-celular">
        <Logo escuro tamanho={26} />
        <span className="empresa">
          {empresa?.nomeFantasia || empresa?.razaoSocial || NOMES_PERFIL[perfil]}
          <br />
          {usuario.nome}
        </span>
      </header>

      <main className="conteudo">
        {usuario.somenteLeitura && <div className="alerta alerta-info" role="status">Seu acesso é somente leitura: você pode consultar as telas, mas não alterar nada.</div>}
        <Outlet />
      </main>

      <nav className="nav-celular" aria-label="Navegação">
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'ativo' : undefined)}>
          <IconeInicio />
          Início
        </NavLink>
        {perfil === 'vendedor' ? (
          <NavLink to="/com/vendas/nova" className={({ isActive }) => (isActive ? 'ativo' : undefined)}>
            <IconeVenda />
            Venda
          </NavLink>
        ) : perfil === 'financeiro' ? (
          <NavLink to="/fin/pagar-receber" className={({ isActive }) => (isActive ? 'ativo' : undefined)}>
            <IconeDinheiro />
            Contas
          </NavLink>
        ) : perfil === 'administrativo' ? (
          <NavLink to="/sup/solicitacoes" className={({ isActive }) => (isActive ? 'ativo' : undefined)}>
            <IconeCarrinho />
            Compras
          </NavLink>
        ) : null}
        {perfil === 'vendedor' && (
          <NavLink to="/com/vendas" end className={({ isActive }) => (isActive ? 'ativo' : undefined)}>
            <IconePasta />
            Vendas
          </NavLink>
        )}
        {menuCompleto ? (
          <button type="button" className="nav-botao" onClick={() => setGaveta(true)} aria-label="Abrir o menu com todos os módulos">
            <IconeMenu />
            Menu
          </button>
        ) : (
          <NavLink to="/conta" className={({ isActive }) => (isActive ? 'ativo' : undefined)}>
            <IconeConta />
            Conta
          </NavLink>
        )}
      </nav>
    </div>
  );
  if (!ambienteTeste) return tela;
  return (
    <div className="com-faixa-teste">
      <FaixaTeste podeSair={ambienteTeste.podeSair} />
      {tela}
    </div>
  );
}
