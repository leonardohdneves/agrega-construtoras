// Módulos do Agrega Construtoras e o acesso de cada usuário: o padrão do perfil ou a lista escolhida pelo administrador.
import type { Perfil } from './token.ts';
import { acessaFinanceiro } from './perfis.ts';

export const MODULOS = ['engenharia', 'comercial', 'incorporacao', 'laudos', 'suprimentos', 'financeiro', 'gerencial', 'administrativo', 'configuracoes'] as const;
export type Modulo = (typeof MODULOS)[number];

/**
 * Módulos da concreteira que não fazem parte da construtora. As rotas ainda existem no código, mas ninguém recebe
 * esses módulos: só as consultas de cadastro (listas) continuam respondendo.
 */
export const MODULOS_RETIRADOS = ['frota', 'producao', 'qualidade'] as const;
type ModuloRota = Modulo | (typeof MODULOS_RETIRADOS)[number];

export const NOMES_MODULO: Record<Modulo, string> = {
  engenharia: 'Engenharia',
  comercial: 'Comercial',
  incorporacao: 'Incorporação',
  laudos: 'Laudos',
  suprimentos: 'Suprimentos',
  financeiro: 'Financeiro',
  gerencial: 'Gerencial',
  administrativo: 'Administrativo',
  configuracoes: 'Configurações',
};

/** Módulos de cada perfil quando o administrador não escolhe outros. */
export const MODULOS_PADRAO: Record<Perfil, Modulo[]> = {
  admin_sistema: [],
  dono: [...MODULOS],
  // Almoxarife: só o estoque da construtora (Suprimentos › Estoque).
  almoxarife: ['suprimentos'],
  // O gestor tem o módulo Financeiro, com saldos e contas, como o dono e o perfil Financeiro.
  gestor: ['engenharia', 'suprimentos', 'financeiro', 'gerencial', 'comercial', 'incorporacao', 'laudos', 'administrativo'],
  orcamentista: ['engenharia', 'comercial'],
  // Só as obras atribuídas a ele; administra também os contratos e as medições dessas obras. Em Suprimentos: solicitações,
  // pedidos e estoque dessas obras.
  engenheiro_obra: ['engenharia', 'suprimentos'],
  // Só as obras atribuídas a ele, em consulta: acompanha o canteiro e os boletins, sem lançar nada.
  mestre_obra: ['engenharia'],
  comprador: ['suprimentos'],
  financeiro: ['financeiro', 'gerencial'],
  vendedor: ['comercial'],
  administrativo: ['administrativo', 'suprimentos'],
  // Terceirizado: nenhum módulo. Só a área dele (/api/terceiro), conferida na guarda de sessão.
  terceirizado: [],
  // Perfis da concreteira: não são oferecidos na construtora.
  operador_usina: [],
  laboratorista: [],
  motorista: [],
};

/** Perfis cujo acesso é definido só pelos módulos (todas as telas dos módulos que têm). */
export const PERFIS_POR_MODULO: Perfil[] = ['financeiro', 'administrativo', 'vendedor', 'orcamentista', 'comprador'];

/**
 * O dono acessa tudo o que a empresa contratou; os demais, a lista escolhida ou o padrão do perfil.
 * `contratados` são os módulos do contrato da empresa (sem ele, todos valem).
 */
export function modulosEfetivos(perfil: Perfil, modulos: string[] | null | undefined, contratados: readonly string[] = MODULOS): Modulo[] {
  if (perfil === 'terceirizado') return [];
  // Dono e gestor: tudo o que a empresa contratou, sem lista própria.
  const lista = perfil === 'dono' || perfil === 'gestor' ? [...MODULOS] : (modulos ?? MODULOS_PADRAO[perfil] ?? []);
  return MODULOS.filter((m) => lista.includes(m) && contratados.includes(m));
}

/** Módulo a que pertence cada endereço da API (null = comum a todos). */
export function moduloDaRota(url: string): ModuloRota | null {
  const p = url.split('?')[0];
  if (p.startsWith('/api/eng')) return 'engenharia';
  if (p.startsWith('/api/com/incorporacao')) return 'incorporacao';
  if (p.startsWith('/api/laudos')) return 'laudos';
  if (p.startsWith('/api/com')) return 'comercial';
  if (p.startsWith('/api/frota')) return 'frota';
  if (p.startsWith('/api/prod')) return 'producao';
  if (p.startsWith('/api/qual')) return 'qualidade';
  if (p.startsWith('/api/sup')) return 'suprimentos';
  if (p.startsWith('/api/fin')) return 'financeiro';
  if (p.startsWith('/api/ger')) return 'gerencial';
  if (p.startsWith('/api/adm')) return 'administrativo';
  if (p.startsWith('/api/usuarios')) return 'configuracoes';
  if (p.startsWith('/api/rel/frota')) return 'frota';
  if (p.startsWith('/api/rel/financeiro')) return 'financeiro';
  if (p.startsWith('/api/rel/administrativo')) return 'administrativo';
  if (p.startsWith('/api/rel/configuracoes')) return 'configuracoes';
  if (p.startsWith('/api/rel/')) return 'gerencial';
  return null;
}

/**
 * Consultas de cadastro usadas como listas em outros módulos (veículos, fornecedores, plano de contas…):
 * liberadas pelo perfil, mesmo sem o módulo de origem.
 */
const CONSULTAS = [
  /^\/api\/frota\/veiculos\/?$/,
  /^\/api\/frota\/motoristas\/?$/,
  /^\/api\/adm\/(fornecedores|clientes|credores)\/?$/,
  /^\/api\/fin\/(plano-contas|centros-custo|contas)\/?$/,
  /^\/api\/prod\/(insumos|tracos)\/?$/,
  /^\/api\/usuarios\/?$/,
  // Lista de unidades: usada nos formulários de vários módulos.
  /^\/api\/eng\/unidades\/?$/,
];

/** Contratos e medições que o engenheiro de obra administra (só das obras atribuídas a ele, conferido na rota). */
const CONTRATOS_DA_OBRA = [/^\/api\/sup\/(contratos|medicoes|patrimonio)(\/|$)/];
/** Listas que o engenheiro de obra usa para preencher contratos e medições. */
const CONSULTAS_ENGENHEIRO = [/^\/api\/fin\/(plano-contas|centros-custo)\/?$/];

/** Listas da apropriação de notas e lançamentos (obra, insumo da obra, EAP, estoques), para quem tem o Financeiro. */
const CONSULTAS_FINANCEIRO = [/^\/api\/eng\/obras\/?$/, /^\/api\/eng\/obras\/[^/]+\/(itens|eap)\/?$/, /^\/api\/sup\/estoques\/?$/];

/** Do Financeiro, liberado sem o módulo (para o painel e listas); a resposta esconde saldos e contas de quem não pode ver. */
const FINANCEIRO_PARCIAL = [/^\/api\/fin\/resumo\/?$/, /^\/api\/fin\/(contas|plano-contas|centros-custo)\/?$/];

/**
 * Decide o acesso: o perfil precisa estar entre os da rota e o módulo precisa estar liberado.
 * Módulo liberado além do padrão do perfil dá acesso completo a ele.
 */
/** Almoxarife: estoques, saídas por etiqueta, funcionários e as leituras de obra e EAP que a tela usa. */
const ALMOXARIFADO = [/^\/api\/sup\/(estoques?|obras\/[^/]+\/(estoques|os-abertas)|colaboradores|etiquetas|saidas-material|patrimonio)(\/|$)/];
const ALMOXARIFADO_CONSULTAS = [/^\/api\/eng\/obras\/?$/, /^\/api\/eng\/obras\/[^/]+\/(itens|eap)\/?$/, /^\/api\/sup\/pedidos(\/[^/]+)?\/?$/];

/**
 * Suprimentos do engenheiro de obra (módulo Suprimentos liberado): solicitações de material e de serviço, pedidos e estoque,
 * sempre só das obras atribuídas a ele (as rotas conferem a obra). Não cota, não aprova pedido e não mexe em fornecedor.
 */
const SUPRIMENTOS_ENGENHEIRO: { rx: RegExp; metodos: string[] }[] = [
  { rx: /^\/api\/sup\/solicitacoes\/?$/, metodos: ['GET', 'POST'] },
  { rx: /^\/api\/sup\/solicitacoes\/[^/]+\/?$/, metodos: ['GET', 'PUT'] },
  { rx: /^\/api\/sup\/solicitacoes\/[^/]+\/(finalizar|reabrir|cancelar)\/?$/, metodos: ['POST'] },
  { rx: /^\/api\/sup\/servicos\/[^/]+\/saldo\/?$/, metodos: ['GET'] },
  // Referência orçamentária na solicitação de serviço (a rota confere se a obra é atribuída a ele).
  { rx: /^\/api\/sup\/referencia-orcamentaria\/?$/, metodos: ['GET'] },
  { rx: /^\/api\/sup\/pedidos(\/[^/]+)?\/?$/, metodos: ['GET'] },
  { rx: /^\/api\/sup\/(estoque|estoques|etiquetas|saidas-material|colaboradores)\/?$/, metodos: ['GET'] },
  { rx: /^\/api\/sup\/etiquetas\/[^/]+\/?$/, metodos: ['GET'] },
  { rx: /^\/api\/sup\/obras\/[^/]+\/(estoques|os-abertas)\/?$/, metodos: ['GET'] },
];

export function acessoPermitido(o: Pedido & { perfilSecundario?: Perfil | null }): boolean {
  // Quem acumula perfis entra se qualquer um deles permitir.
  return permitidoAoPerfil(o) || (!!o.perfilSecundario && permitidoAoPerfil({ ...o, perfil: o.perfilSecundario }));
}

type Pedido = { perfil: Perfil; modulos: string[] | null; perfisRota: Perfil[]; url: string; metodo: string; contratados?: readonly string[] };

function permitidoAoPerfil(o: Pedido): boolean {
  const porPerfil = !o.perfisRota.length || o.perfisRota.includes(o.perfil);
  const modulo = moduloDaRota(o.url);
  if (!modulo || o.perfil === 'admin_sistema') return porPerfil;
  const efetivos = modulosEfetivos(o.perfil, o.modulos, o.contratados);
  const path = o.url.split('?')[0];
  if (o.perfil === 'almoxarife') {
    if (!(o.contratados ?? MODULOS).includes('suprimentos')) return false;
    return ALMOXARIFADO.some((rx) => rx.test(path)) || (o.metodo === 'GET' && ALMOXARIFADO_CONSULTAS.some((rx) => rx.test(path)));
  }
  const consulta = o.metodo === 'GET' && CONSULTAS.some((rx) => rx.test(path));
  // Quem tem o Financeiro apropria notas e lançamentos a obra, insumo, etapa e estoque: precisa dessas listas (P11).
  if (o.metodo === 'GET' && efetivos.includes('financeiro') && CONSULTAS_FINANCEIRO.some((rx) => rx.test(path))) return true;
  if (o.perfil === 'mestre_obra') {
    // OS em campo: iniciar, aferir e devolver nas obras atribuídas. É a única alteração dele.
    if (o.metodo === 'POST' && efetivos.includes('engenharia') && /^\/api\/eng\/obras\/[^/]+\/campo\/os\/[^/]+\/(iniciar|aferir|devolver)\/?$/.test(path)) return true;
    // No mais, consulta da Engenharia das obras atribuídas (a rota confere a obra).
    // A leitura do 3D usa POST só para receber o arquivo; não grava nada.
    const leitura3d = /^\/api\/eng\/ifc\/geometria\/?$/.test(path);
    if ((o.metodo === 'GET' || leitura3d) && modulo === 'engenharia' && efetivos.includes('engenharia')) return true;
  }
  if (o.perfil === 'engenheiro_obra') {
    // Contratos e medições das obras dele (a rota confere a obra); listas de cadastro para preenchê-los.
    if (CONTRATOS_DA_OBRA.some((rx) => rx.test(path))) return true;
    if (consulta || (o.metodo === 'GET' && CONSULTAS_ENGENHEIRO.some((rx) => rx.test(path)))) return true;
    if (efetivos.includes('suprimentos') && SUPRIMENTOS_ENGENHEIRO.some((r) => r.rx.test(path) && r.metodos.includes(o.metodo))) return true;
    // Engenharia: a rota limita às obras atribuídas.
    if (modulo === 'engenharia' && efetivos.includes('engenharia')) return true;
  }
  // Financeiro: só dono e perfil Financeiro, mesmo que o módulo seja dado a outra pessoa.
  if (modulo === 'financeiro' && !acessaFinanceiro(o.perfil)) {
    const parcial = o.metodo === 'GET' && FINANCEIRO_PARCIAL.some((rx) => rx.test(path));
    return (consulta || parcial) && (porPerfil || PERFIS_POR_MODULO.includes(o.perfil));
  }
  if (!(efetivos as string[]).includes(modulo)) return consulta && (porPerfil || PERFIS_POR_MODULO.includes(o.perfil));
  if (porPerfil) return true;
  if (PERFIS_POR_MODULO.includes(o.perfil)) return true;
  // Módulo dado a mais pelo administrador: acesso completo (as aprovações têm regra própria).
  return !(MODULOS_PADRAO[o.perfil] as string[]).includes(modulo);
}

/** Módulos do contrato, mais os que todo contrato inclui (Configurações). */
export function contratoComBase(modulos: readonly string[] | null | undefined): Modulo[] {
  if (!modulos) return [...MODULOS];
  return MODULOS.filter((m) => modulos.includes(m) || m === 'configuracoes');
}

/** Lista de módulos gravada no usuário, com Configurações garantida para administradores. */
export function listaDoUsuario(perfil: Perfil, modulos: string[] | null | undefined, administrador: boolean, secundario?: Perfil | null): string[] | null {
  // Segundo perfil: os módulos padrão dele somam aos do principal (ou aos escolhidos).
  const proprios: string[] | null = secundario ? [...new Set<string>([...(modulos ?? MODULOS_PADRAO[perfil]), ...MODULOS_PADRAO[secundario]])] : (modulos ?? null);
  if (!administrador || perfil === 'dono') return proprios;
  const base: string[] = proprios ?? MODULOS_PADRAO[perfil] ?? [];
  return base.includes('configuracoes') ? proprios : [...base, 'configuracoes'];
}
