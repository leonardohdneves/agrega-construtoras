// Engenharia (Fase 1): tabelas de referência (SINAPI e próprio), obras com centro de custo e nível de apropriação,
// itens copiados para cada obra (editáveis só na obra), EAP por níveis e orçamento.
import { estoqueRecebimento } from '../lib/estoque.ts';
import { aplicarEapPadrao } from '../lib/eap-padrao.ts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp, naoEncontrado, semPermissao } from '../lib/erros.ts';
import { diaQuery, lerQuery, opcaoQuery } from '../lib/consulta.ts';
import { ehRestritoAObras, obrasPermitidas, regraEngenheiroEngenharia } from '../lib/obras-acesso.ts';
import { ErroIa, iaDisponivel } from '../lib/ia-nota.ts';
import { aplicarMapa, esquemaValoresTipo, linhasUteis, mapaRecortado, mapearColunasIa, type Externos } from '../lib/ia-sinapi.ts';
import { blocoDocumento, chamarIaComFerramenta } from '../lib/ia-documento.ts';
import { FERRAMENTA_QUANTITATIVOS, base64Puro, ehPdfBase64, instrucaoQuantitativos, lerQuantitativos, normalizarTexto, pontuarCandidatas, type ComposicaoRef } from '../lib/leitura-projeto.ts';
import { geraTabelasPorScript, quantitativosDasTabelas, tabelasDoHtml } from '../lib/leitura-html.ts';
import { quantitativosDoIfc } from '../lib/ifc-leitura.ts';
import { geometriaDoIfc } from '../lib/ifc-geometria.ts';
import { ehModelo3d } from '../lib/modelo3d.ts';
import { FERRAMENTA_COMPOSICOES, LIMITE_ARQUIVO_COMPOSICOES, blocoDoArquivo, ehCsvPadrao, instrucaoComposicoes, lerComposicoesIa, lerCsvPadraoComposicoes, type ItemLido } from '../lib/composicoes-leitura.ts';
import { caminhoDaRota, empresaDo, exigir } from '../sessao.ts';
import { predecessorasPorTarefa } from '../lib/predecessoras-os.ts';
import { controleDasOs, exigirMaterialParaIniciar, faltaMaterial, travasDaObra } from '../lib/controle-execucao.ts';
import { LIMITE_IA } from '../lib/limites.ts';
import { analisarCanteiro } from '../lib/analise-canteiro.ts';
import { analisarFluxoIa, sugerirDestinosIa } from '../lib/ia-canteiro.ts';
import { compararVersoes, criarSnapshot, relatorioDaVersao, type SnapshotVersao } from '../lib/versoes.ts';
import { GRANULARIDADES, classeSinapi, montarCalendario, montarCompras, montarEquipes, montarGantt, type Granularidade } from '../lib/planejamento-relatorios.ts';
import { producaoDoMes } from '../lib/equipes-servicos.ts';
import { conciliarLinha, type LinhaPlanilha, type RefComposicao } from '../lib/conciliacao-orcamento.ts';
import { dadosDoAcompanhamento } from '../lib/acompanhamento-dados.ts';
import { curvaS, percentualDeQuantidade, previstoXExecutado, somarDias, valorExecutadoEm, type Medicao, type AtividadePlan, type NoEap } from '../lib/acompanhamento.ts';
import { CENTRAIS, NOMES_CENTRAL, PERIODICIDADE_PADRAO, montarItensBoletim, proximoPeriodo, type TipoCentral } from '../lib/canteiro.ts';
import { recursoDaRotaCanteiro, recursosEfetivos, NOMES_RECURSO } from '../lib/recursos.ts';
import {
  COLUNAS_KANBAN,
  NOMES_COLUNA,
  PRIORIDADES,
  STATUS_OS,
    codigoOs,
  colunaDoCard,
  osAberta,
  osAtrasada,
  predecessorasPendentes,
    transicaoPermitida,
    type PredecessoraTarefa,
} from '../lib/canteiro-kanban.ts';
import { ETAPAS_CICLO, EQUIPAMENTOS_VERTICAIS, conflitoAgenda, resumirCiclo, totalConcreto, type EtapaCiclo } from '../lib/canteiro-vertical.ts';
import {
  abcInsumos,
  abcServicos,
  compararCodigo,
  curvaAbc,
  LIMITES_ABC,
  moverLinha,
  planejarColagem,
  renumerar,
  reposicionarLinha,
  subarvore,
  erroMudarNivel,
  erroPaiPlanilha,
  erroServicoNaLinha,
  analisarCaminhoCritico,
  montarRelatorioCustos,
  montarRelatorioOrcamento,
  NIVEIS_PLANILHA,
  paiAutomatico,
  totaisPlanilha,
  type InsumoComposicaoRel,
  type NivelPlanilha,
} from '../lib/engenharia.ts';
import { escolherUltimaCompra, unidadesValidas } from '../lib/unidades-insumo.ts';
import { limitesVigentes, SQL_EM_TESTE } from '../lib/teste.ts';
import { validarContratoDoServico } from '../lib/contrato-servico.ts';
import { bdiCalculado, calcularDatas, codigoDoNo, datasComResumos, erroItemOrcamento, aliquotaSimples, formacaoPreco, resumosDaEap, lerCsvReferencia, NIVEIS_OBRA, numeroBr, temCiclo, classeInsumoObra, type ParametrosBdi } from '../lib/engenharia.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
/** Classe de um componente da composição: serviço (composição), equipamento (grupo de equipamentos) ou insumo. */
const classeComponente = (tipo: string, grupo: string | null | undefined) => (tipo === 'composicao' ? 'servico' : /EQUIPAMENT/i.test(grupo ?? '') ? 'equipamento' : 'insumo');
const reais = (c: unknown) => (c === null || c === undefined ? null : Math.round(Number(c)) / 100);
const cent = (r: number) => Math.round(r * 100);
/** Preço digitado (número ou texto pt-BR/ponto) em centavos; null se inválido. */
const precoCentavos = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : numeroBr(String(v ?? ''));
  return n === null || !Number.isFinite(n) || n < 0 ? null : cent(n);
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const texto = (max = 200) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const uf = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF inválida.').optional().nullable().transform((v) => v || null);
/** Nome curto da atividade: começa pelo início da descrição completa e, antes de cortar, põe "...". */
export function resumoDaDescricao(texto: string, max = 60): string {
  const s = texto.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const corte = s.lastIndexOf(' ', max);
  return `${s.slice(0, corte > 20 ? corte : max).trimEnd()}...`;
}

const esquemaAtividade = z.object({
  descricao: z.string().trim().min(2, 'Descreva a atividade.').max(200),
  eapNoId: z.string().regex(UUID).optional().nullable(),
  inicio: z.string().regex(DATA, 'Data de início inválida.'),
  duracaoDias: z.number().int('A duração é em dias inteiros.').min(1, 'Duração mínima de 1 dia.').max(3650),
  predecessoraId: z.string().regex(UUID).optional().nullable(),
});
const esquemaNecessidade = z.object({
  itemId: z.string().regex(UUID, 'Escolha o insumo.'),
  eapNoId: z.string().regex(UUID).optional().nullable(),
  quantidade: z.number().positive('A quantidade precisa ser maior que zero.'),
  dataNecessaria: z.string().regex(DATA, 'Data inválida.').optional().nullable(),
  observacao: z.string().trim().max(300).optional().nullable(),
});
const pct = z.number().min(0, 'Os percentuais do BDI não podem ser negativos.').max(99.99, 'Percentual do BDI fora da faixa.');
const dataSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD.');
const mes = z.string().regex(/^\d{4}-\d{2}$/, 'Mês de referência no formato AAAA-MM.').optional().nullable().transform((v) => v || null);

/** Preço de um item da obra: insumo tem preço próprio; composição é a soma dos insumos × coeficiente. */
const precoObra = (a: string) => `custo_obra_item(${a}.id)`;
/** Mesmo cálculo para os itens da tabela de referência. */
const precoRef = (a: string) => `custo_ref_item(${a}.id)`;

// Tabelas SINAPI em texto passam de 2 MB (limite geral do servidor).
const LIMITE_ARQUIVO = 60_000_000;
const LIMITE_CORPO = 64 * 1024 * 1024;

/** Planilha Excel lida como texto (tela antiga, sem o leitor de .xlsx): o conteúdo começa com a assinatura do zip. */
function recusarBinario(texto: string) {
  if (texto.startsWith('PK\u0003\u0004') || texto.slice(0, 2000).includes('\uFFFD\uFFFD')) {
    throw new ErroHttp(400, 'O arquivo chegou como planilha Excel não convertida: esta tela está desatualizada. Recarregue a página (F5) e envie o arquivo de novo.');
  }
}

const esquemaTabela = z.object({
  fonte: z.enum(['sinapi', 'proprio']),
  nome: z.string().trim().min(2, 'Dê um nome à tabela.').max(120),
  uf,
  mesReferencia: mes,
  desonerado: z.boolean().optional().default(false),
  csv: z.string().max(LIMITE_ARQUIVO).optional().nullable(),
});

/** Próximo código de serviço numa tabela própria. A sequência só anda para frente: apagar não libera número. */
async function proximoCodigoServico(c: Cliente, tabelaId: string, obraId?: string): Promise<string> {
  for (;;) {
    const n = (await c.query('UPDATE ref_tabelas SET proximo_codigo = proximo_codigo + 1 WHERE id = $1 RETURNING proximo_codigo - 1 AS n', [tabelaId])).rows[0].n as number;
    const codigo = String(n);
    if ((await c.query(`SELECT 1 FROM ref_itens WHERE tabela_id = $1 AND tipo = 'composicao' AND codigo = $2`, [tabelaId, codigo])).rowCount) continue;
    if (obraId && (await c.query(`SELECT 1 FROM obra_itens WHERE obra_id = $1 AND tipo = 'composicao' AND codigo = $2`, [obraId, codigo])).rowCount) continue;
    return codigo;
  }
}

/** Código do próximo insumo da tabela própria: prefixo da tabela + sequência (ex.: INS-0001). Pula códigos já usados. */
async function proximoCodigoInsumo(c: Cliente, tabelaId: string): Promise<string> {
  for (;;) {
    const r = (await c.query('UPDATE ref_tabelas SET proximo_insumo = proximo_insumo + 1 WHERE id = $1 RETURNING prefixo_insumo, proximo_insumo - 1 AS n', [tabelaId])).rows[0];
    const codigo = `${r.prefixo_insumo}-${String(r.n).padStart(4, '0')}`;
    if ((await c.query(`SELECT 1 FROM ref_itens WHERE tabela_id = $1 AND tipo = 'insumo' AND codigo = $2`, [tabelaId, codigo])).rowCount) continue;
    return codigo;
  }
}

const esquemaUnidadeCompra = z.object({ unidade: z.string().trim().min(1, 'Informe a unidade de compra.').max(20), fator: z.union([z.number(), z.string()]) });

const esquemaItemRef = z.object({
  tipo: z.enum(['insumo', 'composicao']),
  codigo: z.string().trim().max(40).optional().default(''),
  descricao: z.string().trim().min(2, 'Descreva o item.').max(300),
  unidade: z.string().trim().min(1, 'Informe a unidade.').max(20),
  grupo: texto(80),
  preco: z.union([z.number(), z.string()]).optional().nullable(),
  precoOrigem: z.enum(['nao_informado', 'informado']).optional(),
  unidadesCompra: z.array(esquemaUnidadeCompra).max(10).optional(),
  componentes: z.array(z.object({ tipo: z.enum(['insumo', 'composicao']).optional(), insumoCodigo: z.string().trim().min(1), coeficiente: z.number().min(0) })).optional(),
});

// Sem valores padrão aqui: no PUT, campo ausente significa "não mexer". Os padrões ficam no POST.
const esquemaObra = z.object({
  codigo: z.string().trim().max(20).optional().nullable().transform((v) => v || null),
  nome: z.string().trim().min(2, 'Dê um nome à obra.').max(160).optional(),
  endereco: texto(200),
  cidade: texto(80),
  uf,
  responsavel: texto(120),
  contatoObraNome: texto(120),
  contatoObraTelefone: texto(30),
  referenciaEntrega: texto(200),
  status: z.enum(['orcamento', 'planejamento', 'em_andamento', 'suspensa', 'concluida']).optional(),
  // Tipo só é escolhido na criação: execução (EAP, orçamento, planejamento, estoque) ou acompanhamento por visitas.
  tipo: z.enum(['execucao', 'acompanhamento']).optional(),
  // Canteiro horizontal (casas, condomínios) ou vertical (torres, com guincho, grua e concreto por andar).
  tipoCanteiro: z.enum(['horizontal', 'vertical']).optional(),
  // Forma de execução: contratada ou administração direta. Nulo: não informada. Só identifica a obra, não muda regra nenhuma.
  formaExecucao: z.enum(['contratada', 'direta']).nullable().optional(),
  // Controle de execução (só gestor ou dono muda).
  exigeMaterialInicio: z.boolean().optional(),
  materialMinimoPct: z.number().int().min(1, 'O mínimo vai de 1 a 100%.').max(100, 'O mínimo vai de 1 a 100%.').optional(),
  exigeAfericao: z.boolean().optional(),
  medeSoAferido: z.boolean().optional(),
  // Só na criação: começa a planilha com a EAP padrão (etapas da planilha AltoQi Visus).
  eapPadrao: z.boolean().optional(),
  dataInicio: z.string().regex(DATA).optional().nullable().transform((v) => v || null),
  dataPrevisao: z.string().regex(DATA).optional().nullable().transform((v) => v || null),
  nivelApropriacao: z.enum(NIVEIS_OBRA).optional(),
  bdiModo: z.enum(['calculado', 'informado']).optional(),
  bdiPercentual: z.number().min(0).max(99.99).optional(),
  // Jornada de trabalho da obra (horas por dia), usada para dimensionar as equipes do planejamento.
  horasDia: z.number().min(1).max(24).optional(),
  // Empresa do grupo que executa a obra (define o regime de impostos). Nulo: a própria empresa logada.
  empresaGrupoId: z.string().uuid('Escolha uma empresa válida.').nullable().optional(),
  // Engenheiros de obra responsáveis: só eles (além de dono, gestor e orçamentista) enxergam a obra.
  responsaveis: z.array(z.string().uuid('Escolha um engenheiro válido.')).max(30).optional(),
  bdiParametros: z
    .object({ ac: pct, s: pct, r: pct, g: pct, df: pct, l: pct, i: pct })
    .partial()
    .optional()
    .nullable(),
});
/** Na alteração, código, tipo e EAP padrão não mudam: saem do esquema em vez de serem aceitos e ignorados (P32). */
const esquemaObraPut = esquemaObra.omit({ codigo: true, tipo: true, eapPadrao: true });
// Só na criação: o contrato com o cliente a que a obra pertence (obrigatório, exceto obra ainda em orçamento: o contrato nasce na aceitação da proposta).
const esquemaObraNova = esquemaObra.extend({ contratoId: z.string().uuid().optional().nullable() });

/** Define o BDI da obra: calculado (pelos parâmetros, mesclados aos já salvos) ou informado (valor direto). */
function resolverBdi(d: { bdiModo?: 'calculado' | 'informado'; bdiPercentual?: number; bdiParametros?: Partial<ParametrosBdi> | null }, atual: Record<string, any> | null) {
  const modo = d.bdiModo ?? (atual?.bdi_modo as 'calculado' | 'informado' | undefined) ?? 'informado';
  const parametros = { ...((atual?.bdi_parametros as Partial<ParametrosBdi> | null) ?? {}), ...(d.bdiParametros ?? {}) } as Partial<ParametrosBdi>;
  if (modo === 'calculado') return { modo, parametros, percentual: bdiCalculado(parametros) };
  const percentual = d.bdiPercentual ?? (atual ? Number(atual.bdi_percentual) : 0);
  return { modo, parametros, percentual };
}

/** Confere o limite de obras ativas (não concluídas) do contrato antes de criar mais uma. */
async function limiteObrasAtivas(c: Cliente, empresaId: string) {
  const e = (await c.query(`SELECT limite_obras, ${SQL_EM_TESTE} AS em_teste FROM empresas WHERE id = $1 FOR UPDATE`, [empresaId])).rows[0];
  const lim = limitesVigentes({ limite_obras: e?.limite_obras ?? null, limite_usuarios: null, em_teste: !!e?.em_teste });
  if (!lim.obras) return;
  const n = (await c.query(`SELECT count(*)::int AS n FROM obras WHERE empresa_id = $1 AND status <> 'concluida'`, [empresaId])).rows[0].n;
  if (n >= lim.obras) throw new ErroHttp(403, lim.emTeste ? `Durante o período de teste, a construtora pode ter até ${lim.obras} obra. Para mais obras, contrate um plano.` : `Seu contrato permite até ${lim.obras} obras ativas. Conclua uma obra ou amplie o contrato.`);
}

/** D10: só dono e gestor escolhem os responsáveis (engenheiro, mestre de obra, almoxarife) de cada obra. */
const PERFIS_ATRIBUEM_OBRA: string[] = ['dono', 'gestor'];
const MSG_ATRIBUIR = 'Só o dono ou o gestor atribuem responsáveis à obra.';

export function rotasEngenharia(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('preHandler', exigir(banco, 'dono', 'gestor'));
    // Engenheiro de obra: só as obras atribuídas a ele; tabelas de referência só para consulta.
    app.addHook('preHandler', async (req) => {
      if (!ehRestritoAObras(req.usuario)) return;
      const regra = regraEngenheiroEngenharia(req.method, caminhoDaRota(req).replace(/^\/api\/eng/, ''));
      if (regra.tipo === 'negado') throw semPermissao();
      if (regra.tipo === 'obra') {
        const ok = await banco.query(
          `SELECT 1 FROM obra_responsaveis r JOIN obras o ON o.id = r.obra_id
            WHERE r.usuario_id = $1 AND o.empresa_id = $2 AND r.obra_id::text = $3`,
          [req.usuario!.id, empresaDo(req), regra.obraId],
        );
        if (!ok.rowCount) throw naoEncontrado('Obra');
      }
    });

    // Recurso do canteiro: a rota só responde se o contrato da empresa tiver o recurso dela (base, centrais ou vertical).
    app.addHook('preHandler', async (req) => {
      const recurso = recursoDaRotaCanteiro(caminhoDaRota(req));
      if (!recurso) return;
      const r = await banco.query('SELECT recursos_contratados FROM empresas WHERE id = $1', [empresaDo(req)]);
      if (!recursosEfetivos(r.rows[0]?.recursos_contratados).includes(recurso))
        throw new ErroHttp(403, `O recurso ${NOMES_RECURSO[recurso]} não está no contrato desta empresa.`);
    });

    /** Engenheiro de obra logado: limita listas às obras atribuídas a ele. Outros perfis: null (todas). */
    /** Perfil principal ou acumulado. */
    const temPerfil = (req: { usuario?: { perfil: string; perfilSecundario?: string | null } | null }, ...perfis: string[]) =>
      [req.usuario!.perfil, req.usuario!.perfilSecundario].some((p) => !!p && perfis.includes(p));

    const engenheiroDe = (req: { usuario?: { id: string; perfil: string } | null }) => (ehRestritoAObras(req.usuario) ? req.usuario!.id : null);

    /** Grava os engenheiros responsáveis pela obra (substitui a lista). Só usuários engenheiros de obra desta empresa. */
    async function gravarResponsaveis(c: Cliente, empresaId: string, obraId: string, ids: string[]) {
      const unicos = [...new Set(ids)];
      if (unicos.length) {
        const ok = await c.query(
          `SELECT count(*)::int AS n FROM usuarios WHERE id = ANY($1::uuid[]) AND empresa_id = $2 AND perfil IN ('engenheiro_obra', 'mestre_obra', 'almoxarife') AND excluido_em IS NULL`,
          [unicos, empresaId],
        );
        if (Number(ok.rows[0].n) !== unicos.length) throw new ErroHttp(400, 'Escolha só usuários com o perfil Engenheiro de obra, Mestre de obra ou Almoxarife desta empresa.');
      }
      await c.query('DELETE FROM obra_responsaveis WHERE obra_id = $1', [obraId]);
      for (const u of unicos) await c.query('INSERT INTO obra_responsaveis (obra_id, usuario_id) VALUES ($1, $2)', [obraId, u]);
    }

    /** Engenheiros de obra e almoxarifes da empresa, para atribuir às obras. */
    app.get('/engenheiros', async (req) => {
      const r = await banco.query(
        `SELECT id, nome, email, ativo, perfil FROM usuarios WHERE empresa_id = $1 AND perfil IN ('engenheiro_obra', 'mestre_obra', 'almoxarife') AND excluido_em IS NULL ORDER BY ativo DESC, perfil, nome`,
        [empresaDo(req)],
      );
      return { engenheiros: r.rows.map((u) => ({ id: u.id as string, nome: u.nome as string, email: u.email as string, ativo: !!u.ativo, perfil: u.perfil as string })) };
    });

    async function tabelaDaEmpresa(c: Cliente, empresaId: string, id: string) {
      const t = (await c.query('SELECT * FROM ref_tabelas WHERE id = $1 AND empresa_id = $2', [id, empresaId])).rows[0];
      if (!t) throw naoEncontrado('Tabela de referência');
      return t;
    }
    /** Empresa do grupo escolhida para a obra: tem de ser desta empresa. Nulo: usa a empresa logada. */
    async function grupoDaEmpresa(c: Cliente, empresaId: string, id: string | null | undefined): Promise<string | null> {
      if (!id) return null;
      if (!(await c.query('SELECT 1 FROM empresas_grupo WHERE id = $1 AND empresa_id = $2 AND ativo', [id, empresaId])).rowCount)
        throw new ErroHttp(400, 'Escolha uma empresa do grupo cadastrada e ativa.');
      return id;
    }

    async function obraDaEmpresa(c: Cliente, empresaId: string, id: string) {
      const o = (await c.query('SELECT o.*, cc.nome AS centro_nome FROM obras o JOIN centros_custo cc ON cc.id = o.centro_custo_id WHERE o.id = $1 AND o.empresa_id = $2', [id, empresaId])).rows[0];
      if (!o) throw naoEncontrado('Obra');
      return o;
    }

    /**
     * Grava itens de referência em lote (unnest, de 500 em 500).
     * idsExistentes: itens que já estão na tabela (importação para tabela existente), chave "tipo:codigo".
     */
    async function gravarItensRef(
      c: Cliente,
      tabelaId: string,
      leitura: ReturnType<typeof lerCsvReferencia>,
      idsExistentes = new Map<string, string>(),
      composicoesVazias = new Set<string>(),
      composicoesSemEstrutura = new Set<string>(),
    ) {
      const ids = new Map(idsExistentes);
      const insumos = leitura.insumos.filter((x) => !ids.has(`insumo:${x.codigo}`));
      const composicoes = leitura.composicoes.filter((x) => !ids.has(`composicao:${x.codigo}`));
      // Recebem itens: as composições novas e as que já existiam sem nenhum insumo (importação anterior incompleta).
      const novasComposicoes = new Set([...composicoes.map((x) => x.codigo), ...leitura.composicoes.filter((x) => composicoesVazias.has(x.codigo)).map((x) => x.codigo)]);
      for (let i = 0; i < insumos.length; i += 500) {
        const lote = insumos.slice(i, i + 500);
        const r = await c.query(
          `INSERT INTO ref_itens (tabela_id, tipo, codigo, descricao, unidade, grupo, preco_centavos)
           SELECT $1, 'insumo', * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::bigint[]) RETURNING id, codigo`,
          [tabelaId, lote.map((x) => x.codigo), lote.map((x) => x.descricao), lote.map((x) => x.unidade), lote.map((x) => x.grupo), lote.map((x) => x.precoCentavos)],
        );
        for (const x of r.rows) ids.set(`insumo:${x.codigo}`, x.id);
      }
      for (let i = 0; i < composicoes.length; i += 500) {
        const lote = composicoes.slice(i, i + 500);
        const r = await c.query(
          `INSERT INTO ref_itens (tabela_id, tipo, codigo, descricao, unidade, grupo)
           SELECT $1, 'composicao', * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) RETURNING id, codigo`,
          [tabelaId, lote.map((x) => x.codigo), lote.map((x) => x.descricao), lote.map((x) => x.unidade), lote.map((x) => x.grupo)],
        );
        for (const x of r.rows) ids.set(`composicao:${x.codigo}`, x.id);
      }
      // Só compõe as composições novas; o mesmo insumo repetido numa composição soma os coeficientes.
      const somados = new Map<string, { composicaoId: string; insumoId: string; coeficiente: number }>();
      for (const k of leitura.componentes) {
        const composicaoId = ids.get(`composicao:${k.composicao}`);
        const insumoId = ids.get(`insumo:${k.insumo}`);
        if (!composicaoId || !insumoId || !novasComposicoes.has(k.composicao)) continue;
        const chave = `${composicaoId}:${insumoId}`;
        const atual = somados.get(chave);
        if (atual) atual.coeficiente += k.coeficiente;
        else somados.set(chave, { composicaoId, insumoId, coeficiente: k.coeficiente });
      }
      const comp = [...somados.values()];
      for (let i = 0; i < comp.length; i += 1000) {
        const lote = comp.slice(i, i + 1000);
        await c.query(
          `INSERT INTO ref_composicao_insumos (composicao_id, insumo_id, coeficiente)
           SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::numeric[]) ON CONFLICT (composicao_id, insumo_id) DO UPDATE SET coeficiente = excluded.coeficiente`,
          [lote.map((k) => k.composicaoId), lote.map((k) => k.insumoId), lote.map((k) => Number(k.coeficiente.toPrecision(15)))],
        );
      }
      // Estrutura para conferência: itens diretos (insumos e serviços auxiliares) das composições compostas agora.
      const estrutura = new Map<string, { composicaoId: string; itemId: string; coeficiente: number }>();
      for (const k of leitura.estrutura) {
        if (!novasComposicoes.has(k.composicao) && !composicoesSemEstrutura.has(k.composicao)) continue;
        const composicaoId = ids.get(`composicao:${k.composicao}`);
        const itemId = ids.get(`${k.tipoItem}:${k.item}`);
        if (!composicaoId || !itemId || composicaoId === itemId) continue;
        const chave = `${composicaoId}:${itemId}`;
        const atual = estrutura.get(chave);
        if (atual) atual.coeficiente += k.coeficiente;
        else estrutura.set(chave, { composicaoId, itemId, coeficiente: k.coeficiente });
      }
      const est = [...estrutura.values()];
      for (let i = 0; i < est.length; i += 1000) {
        const lote = est.slice(i, i + 1000);
        await c.query(
          `INSERT INTO ref_composicao_estrutura (composicao_id, item_id, coeficiente)
           SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::numeric[]) ON CONFLICT (composicao_id, item_id) DO UPDATE SET coeficiente = excluded.coeficiente`,
          [lote.map((k) => k.composicaoId), lote.map((k) => k.itemId), lote.map((k) => Number(k.coeficiente.toPrecision(15)))],
        );
      }
      return {
        insumos: insumos.length,
        composicoes: composicoes.length,
        componentes: comp.length,
        jaExistiam: leitura.insumos.length - insumos.length + leitura.composicoes.length - composicoes.length,
        completadas: [...novasComposicoes].filter((k) => composicoesVazias.has(k)).length,
      };
    }

    /** Códigos e ids dos itens de uma tabela, e as composições com seus insumos (para importar mais itens nela). */
    async function itensDaTabela(c: Cliente, tabelaId: string) {
      const itens = (await c.query('SELECT id, tipo, codigo FROM ref_itens WHERE tabela_id = $1', [tabelaId])).rows as { id: string; tipo: string; codigo: string }[];
      const ids = new Map(itens.map((i) => [`${i.tipo}:${i.codigo}`, i.id]));
      const comps = (
        await c.query(
          `SELECT ci.codigo AS composicao, ii.codigo AS insumo, rc.coeficiente::float8 AS coeficiente
             FROM ref_composicao_insumos rc JOIN ref_itens ci ON ci.id = rc.composicao_id JOIN ref_itens ii ON ii.id = rc.insumo_id
            WHERE ci.tabela_id = $1`,
          [tabelaId],
        )
      ).rows as { composicao: string; insumo: string; coeficiente: number }[];
      const externos: Externos = { insumos: new Set(itens.filter((i) => i.tipo === 'insumo').map((i) => i.codigo)), composicoes: new Map() };
      for (const i of itens) if (i.tipo === 'composicao') externos.composicoes.set(i.codigo, []);
      for (const k of comps) externos.composicoes.get(k.composicao)?.push({ insumo: k.insumo, coeficiente: k.coeficiente });
      return { ids, externos };
    }

    // ---------------------------------------------------------------- tabelas de referência

    app.get('/tabelas', async (req) => {
      const r = await banco.query(
        `SELECT t.*, (SELECT count(*) FROM ref_itens i WHERE i.tabela_id = t.id AND i.tipo = 'insumo')::int AS insumos,
                (SELECT count(*) FROM ref_itens i WHERE i.tabela_id = t.id AND i.tipo = 'composicao')::int AS composicoes
           FROM ref_tabelas t WHERE t.empresa_id = $1 ORDER BY t.fonte, t.uf NULLS LAST, t.mes_referencia DESC NULLS LAST, t.nome`,
        [empresaDo(req)],
      );
      return { tabelas: r.rows.map(tabelaPublica) };
    });

    app.post('/tabelas', { bodyLimit: LIMITE_CORPO, schema: { body: esquemaTabela } }, async (req, reply) => {
      const d = esquemaTabela.parse(req.body);
      if (d.csv) recusarBinario(d.csv);
      const empresaId = empresaDo(req);
      const leitura = d.csv ? lerCsvReferencia(d.csv) : null;
      if (leitura && leitura.erros.length) throw new ErroHttp(400, 'O arquivo tem erros. Corrija e envie de novo.', { erros: leitura.erros.slice(0, 50) });
      const id = await emTransacao(banco, async (c) => {
        const t = (
          await c.query(
            `INSERT INTO ref_tabelas (empresa_id, fonte, nome, uf, mes_referencia, desonerado, regra_custo) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [empresaId, d.fonte, d.nome, d.uf, d.mesReferencia, d.desonerado, d.fonte === 'sinapi' ? 'sinapi' : 'exata'],
          )
        ).rows[0];
        const contagem = leitura ? await gravarItensRef(c, t.id, leitura) : null;
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'ref_tabelas', entidadeId: t.id, depois: { fonte: d.fonte, nome: d.nome, contagem } });
        return t.id as string;
      });
      reply.code(201);
      return { tabela: tabelaPublica(await tabelaDetalhe(banco, empresaId, id)) };
    });

    // Leitura com IA, em dois passos e sem gravar nada:
    // 1) mapear-ia: a IA vê só as primeiras linhas e diz em que coluna está cada campo;
    // 2) converter: o navegador manda as colunas úteis da planilha inteira e o servidor gera o CSV padrão.
    const corpoPostTabelasMapearIa = z.object({ amostra: z.string().min(1).max(200_000), uf, desonerado: z.boolean().default(false) });
    app.post('/tabelas/mapear-ia', { config: LIMITE_IA, schema: { body: corpoPostTabelasMapearIa } }, async (req) => {
      const d = corpoPostTabelasMapearIa.parse(req.body);
      recusarBinario(d.amostra);
      if (!iaDisponivel()) throw new ErroHttp(503, 'A IA não está configurada. Use o formato padrão do arquivo.');
      try {
        const mapa = await mapearColunasIa(d.amostra, { uf: d.uf ?? null, desonerado: d.desonerado });
        req.log.info({ mapa, inicio: linhasUteis(d.amostra).slice(0, 6) }, '[ia-sinapi] mapa');
        return { mapa };
      } catch (e) {
        if (e instanceof ErroIa) throw new ErroHttp(502, e.message);
        throw e;
      }
    });

    const corpoPostTabelasConverter = z
    .object({
      texto: z.string().min(1).max(LIMITE_ARQUIVO),
      tipoUnico: z.enum(['insumo', 'composicao']).nullable(),
      valoresTipo: esquemaValoresTipo.nullable(),
      tabelaId: z.string().uuid().optional().nullable(),
    });
    app.post('/tabelas/converter', { bodyLimit: LIMITE_CORPO, schema: { body: corpoPostTabelasConverter } }, async (req) => {
      const d = corpoPostTabelasConverter
        .parse(req.body);
      recusarBinario(d.texto);
      let externos: Externos | undefined;
      if (d.tabelaId) {
        await tabelaDaEmpresa(banco, empresaDo(req), d.tabelaId);
        externos = (await itensDaTabela(banco, d.tabelaId)).externos;
      }
      const r = aplicarMapa(d.texto, mapaRecortado(d.tipoUnico, d.valoresTipo), externos);
      const leitura = lerCsvReferencia(r.csv, externos?.insumos);
      if (leitura.erros.length) throw new ErroHttp(422, 'O arquivo foi lido, mas há linhas com erro.', { erros: leitura.erros.slice(0, 50) });
      if (!leitura.insumos.length && !leitura.composicoes.length) {
        // Mostra o que foi lido nas primeiras linhas, para entender o que a IA indicou.
        const exemplo = linhasUteis(d.texto)
          .slice(0, 3)
          .map((l) => {
            const c = l.split(';');
            return `tipo "${c[0] ?? ''}", código "${c[1] ?? ''}", descrição "${(c[2] ?? '').slice(0, 40)}", unidade "${c[3] ?? ''}", item "${c[6] ?? ''}", coeficiente "${c[7] ?? ''}"`;
          });
        req.log.warn({ tipoUnico: d.tipoUnico, valoresTipo: d.valoresTipo, exemplo }, '[ia-sinapi] conversão vazia');
        throw new ErroHttp(422, 'Nenhuma linha virou insumo ou composição. Confira a aba.', {
          erros: [`Tipos esperados pela IA: ${JSON.stringify(d.valoresTipo ?? d.tipoUnico)}`, ...exemplo.map((e, i) => `Linha ${i + 1} lida: ${e}`)],
        });
      }
      return {
        csv: r.csv,
        ignoradas: r.ignoradas,
        semPreco: r.semPreco,
        componentesDescartados: r.componentesDescartados,
        auxiliaresAchatadas: r.auxiliaresAchatadas,
        composicoesSemInsumos: r.composicoesSemInsumos,
        contagem: { insumos: leitura.insumos.length, composicoes: leitura.composicoes.length, componentes: leitura.componentes.length },
      };
    });

    // Importa mais itens numa tabela existente (por exemplo, as composições da SINAPI na tabela dos insumos do mesmo mês).
    // Itens com código já existente ficam como estão; as composições podem usar os insumos que já estão na tabela.
    const corpoPostTabelasImportar = z.object({ csv: z.string().min(1).max(LIMITE_ARQUIVO) });
    app.post<{ Params: { id: string } }>('/tabelas/:id/importar', { bodyLimit: LIMITE_CORPO, schema: { body: corpoPostTabelasImportar } }, async (req) => {
      const d = corpoPostTabelasImportar.parse(req.body);
      recusarBinario(d.csv);
      const empresaId = empresaDo(req);
      const contagem = await emTransacao(banco, async (c) => {
        await tabelaDaEmpresa(c, empresaId, req.params.id);
        const { ids, externos } = await itensDaTabela(c, req.params.id);
        const leitura = lerCsvReferencia(d.csv, externos.insumos);
        if (leitura.erros.length) throw new ErroHttp(400, 'O arquivo tem erros. Corrija e envie de novo.', { erros: leitura.erros.slice(0, 50) });
        const vazias = new Set([...externos.composicoes].filter(([, l]) => l.length === 0).map(([k]) => k));
        const semEstrutura = new Set<string>(
          (
            await c.query(
              `SELECT i.codigo FROM ref_itens i WHERE i.tabela_id = $1 AND i.tipo = 'composicao'
                  AND NOT EXISTS (SELECT 1 FROM ref_composicao_estrutura e WHERE e.composicao_id = i.id)`,
              [req.params.id],
            )
          ).rows.map((x: { codigo: string }) => x.codigo),
        );
        const r = await gravarItensRef(c, req.params.id, leitura, ids, vazias, semEstrutura);
        await c.query('UPDATE ref_tabelas SET atualizado_em = now() WHERE id = $1', [req.params.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'ref_tabelas', entidadeId: req.params.id, depois: { importacao: r } });
        return r;
      });
      return { contagem, tabela: tabelaPublica(await tabelaDetalhe(banco, empresaId, req.params.id)) };
    });

    app.get<{ Params: { id: string } }>('/tabelas/:id', async (req) => {
      return { tabela: tabelaPublica(await tabelaDetalhe(banco, empresaDo(req), req.params.id)) };
    });

    const corpoPutTabelas = z.object({ nome: z.string().trim().min(2).max(120) });
    app.put<{ Params: { id: string } }>('/tabelas/:id', { schema: { body: corpoPutTabelas } }, async (req) => {
      const d = corpoPutTabelas.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        await tabelaDaEmpresa(c, empresaId, req.params.id);
        await c.query('UPDATE ref_tabelas SET nome = $3, atualizado_em = now() WHERE id = $1 AND empresa_id = $2', [req.params.id, empresaId, d.nome]);
      });
      return { tabela: tabelaPublica(await tabelaDetalhe(banco, empresaId, req.params.id)) };
    });

    app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>('/tabelas/:id/itens', async (req) => {
      const empresaId = empresaDo(req);
      await tabelaDaEmpresa(banco, empresaId, req.params.id);
      const { tipo, busca } = req.query;
      const termo = (busca ?? '').trim();
      const r = await banco.query(
        `SELECT i.id, i.tipo, i.codigo, i.descricao, i.unidade, i.grupo, ${precoRef('i')} AS preco,
                (SELECT count(*)::int FROM ref_composicao_insumos rc WHERE rc.composicao_id = i.id) AS componentes,
                (SELECT coalesce(json_agg(json_build_object('unidade', u.unidade, 'fator', u.fator) ORDER BY u.unidade), '[]'::json) FROM ref_insumo_unidades u WHERE u.item_id = i.id) AS unidades_compra
           FROM ref_itens i
          WHERE i.tabela_id = $1 AND ($2::text IS NULL OR i.tipo = $2) AND ($3 = '' OR i.codigo ILIKE $3 || '%' OR i.descricao ILIKE '%' || $3 || '%')
          ORDER BY i.tipo, i.codigo LIMIT 500`,
        [req.params.id, tipo === 'insumo' || tipo === 'composicao' ? tipo : null, termo],
      );
      return { itens: r.rows.map((i) => ({ id: i.id, tipo: i.tipo, codigo: i.codigo, descricao: i.descricao, unidade: i.unidade, grupo: i.grupo, preco: reais(i.preco), componentes: i.componentes, unidadesCompra: ((i.unidades_compra as { unidade: string; fator: number | string }[] | undefined) ?? []).map((u) => ({ unidade: u.unidade, fator: Number(u.fator) })) })) };
    });

    app.get<{ Params: { id: string; itemId: string } }>('/tabelas/:id/itens/:itemId', async (req) => {
      await tabelaDaEmpresa(banco, empresaDo(req), req.params.id);
      const i = (await banco.query(`SELECT i.*, ${precoRef('i')} AS preco FROM ref_itens i WHERE i.id = $1 AND i.tabela_id = $2`, [req.params.itemId, req.params.id])).rows[0];
      if (!i) throw naoEncontrado('Item');
      const comp = (
        await banco.query(
          `SELECT ri.id, ri.tipo, ri.codigo, ri.descricao, ri.unidade, rc.coeficiente, ${precoRef('ri')} AS preco FROM ref_composicao_insumos rc JOIN ref_itens ri ON ri.id = rc.insumo_id WHERE rc.composicao_id = $1 ORDER BY ri.codigo`,
          [i.id],
        )
      ).rows;
      // Estrutura original (insumos e serviços auxiliares diretos). Sem ela (tabela antiga ou própria), os próprios insumos.
      const est = (
        await banco.query(
          `SELECT ri.id, ri.tipo, ri.codigo, ri.descricao, ri.unidade, e.coeficiente, ${precoRef('ri')} AS preco
             FROM ref_composicao_estrutura e JOIN ref_itens ri ON ri.id = e.item_id
            WHERE e.composicao_id = $1 ORDER BY ri.tipo DESC, ri.codigo`,
          [i.id],
        )
      ).rows;
      const unidades = (await banco.query('SELECT unidade, fator FROM ref_insumo_unidades WHERE item_id = $1 ORDER BY unidade', [i.id])).rows;
      return {
        item: {
          id: i.id, tipo: i.tipo, codigo: i.codigo, descricao: i.descricao, unidade: i.unidade, grupo: i.grupo, preco: reais(i.preco),
          precoOrigem: i.preco_origem ?? null,
          unidadesCompra: unidades.map((u) => ({ unidade: u.unidade as string, fator: Number(u.fator) })),
        },
        componentes: comp.map((k) => ({ id: k.id as string, tipo: k.tipo as 'insumo' | 'composicao', codigo: k.codigo, descricao: k.descricao, unidade: k.unidade, coeficiente: Number(k.coeficiente), precoUnitario: reais(k.preco) })),
        estrutura: est.map((k) => ({ id: k.id, tipo: k.tipo, codigo: k.codigo, descricao: k.descricao, unidade: k.unidade, coeficiente: Number(k.coeficiente), precoUnitario: k.preco === null ? null : Number(k.preco) / 100 })),
      };
    });

    // Itens de tabela própria são editáveis; SINAPI é imutável (nova versão = nova importação).
    app.post<{ Params: { id: string } }>('/tabelas/:id/itens', { schema: { body: esquemaItemRef } }, async (req, reply) => {
      const d = esquemaItemRef.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const t = await tabelaDaEmpresa(c, empresaId, req.params.id);
        if (t.fonte !== 'proprio') throw new ErroHttp(409, 'A tabela SINAPI é imutável. Para outra versão, importe uma nova tabela.');
        let preco: number | null = null;
        let origem: string | null = null;
        if (d.tipo === 'insumo') {
          // Preço é opcional no cadastro: ou fica para depois ("não informado") ou é informado agora.
          const quer = d.precoOrigem ?? (d.preco !== undefined && d.preco !== null && d.preco !== '' ? 'informado' : 'nao_informado');
          if (quer === 'informado') {
            preco = precoCentavos(d.preco);
            if (preco === null) throw new ErroHttp(400, 'Informe um preço válido ou deixe o preço para depois.');
            origem = 'informado';
          } else origem = 'nao_informado';
        }
        const unidades = d.tipo === 'insumo' ? unidadesValidas(d.unidadesCompra ?? [], d.unidade) : [];
        // Código informado é respeitado (P32: antes era ignorado e a composição não achava "I-001"); vazio recebe o
        // próximo da sequência da tabela. Código repetido cai no 409 abaixo.
        const codigo = d.codigo || (d.tipo === 'composicao' ? await proximoCodigoServico(c, t.id) : await proximoCodigoInsumo(c, t.id));
        const x = (
          await c.query(
            'INSERT INTO ref_itens (tabela_id, tipo, codigo, descricao, unidade, grupo, preco_centavos, preco_origem) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, codigo',
            [t.id, d.tipo, codigo, d.descricao, d.unidade, d.grupo, preco, origem],
          )
        ).rows[0];
        for (const u of unidades) await c.query('INSERT INTO ref_insumo_unidades (item_id, unidade, fator) VALUES ($1,$2,$3)', [x.id, u.unidade, u.fator]);
        if (d.tipo === 'composicao') await gravarComponentes(c, t.id, x.id, d.componentes ?? []);
        return { id: x.id as string, codigo: x.codigo as string };
      }).catch((e: Error & { code?: string }) => {
        if (e.code === '23505') throw new ErroHttp(409, 'Já existe um item com esse código nesta tabela.');
        throw e;
      });
      reply.code(201);
      return { ok: true, id: id.id, codigo: id.codigo };
    });

    /** Lê insumos e serviços de um arquivo pela IA (PDF, foto, HTML, XLSX, CSV ou TXT). Não grava nada: o usuário confere e lança. */
    const corpoLeituraComposicoes = z.object({ obraId: z.string().regex(UUID).optional(), arquivo: z.string().min(1), nome: z.string().max(2000).optional().transform((v) => v?.slice(-200)) });
    app.post<{ Params: { id: string } }>('/tabelas/:id/composicoes-leitura', { config: LIMITE_IA, bodyLimit: 24 * 1024 * 1024, schema: { body: corpoLeituraComposicoes } }, async (req) => {
      const { arquivo, nome, obraId } = corpoLeituraComposicoes.parse(req.body);
      const empresaId = empresaDo(req);
      const t = await tabelaDaEmpresa(banco, empresaId, req.params.id);
      if (t.fonte !== 'proprio') throw new ErroHttp(409, 'A leitura só lança em tabela própria. As tabelas SINAPI não são alteradas.');
      const nomeArquivo = (nome ?? 'arquivo').slice(-200);
      const bytes = Buffer.from(base64Puro(arquivo), 'base64');
      if (!bytes.length || bytes.length > LIMITE_ARQUIVO_COMPOSICOES) throw new ErroHttp(400, 'Arquivo vazio ou grande demais (máximo 15 MB).');
      let lido: { itens: ItemLido[]; pendencias: string[] };
      const textoCsv = /\.(csv|txt)$/i.test(nomeArquivo) ? bytes.toString('utf8') : '';
      if (textoCsv && ehCsvPadrao(textoCsv)) {
        // CSV no formato padrão do Agrega: o tipo de cada linha já vem no arquivo, não precisa de IA.
        try {
          lido = lerCsvPadraoComposicoes(textoCsv);
        } catch (e) {
          throw new ErroHttp(400, (e as Error).message);
        }
      } else {
        if (!iaDisponivel()) throw new ErroHttp(503, 'A leitura por IA não está configurada. Cadastre os itens manualmente.');
        let bloco;
        try {
          bloco = blocoDoArquivo(nomeArquivo, bytes);
        } catch (e) {
          throw new ErroHttp(400, (e as Error).message);
        }
        const r = await chamarIaComFerramenta({ bloco, instrucao: instrucaoComposicoes(nomeArquivo), ferramenta: FERRAMENTA_COMPOSICOES, maxTokens: 8000 });
        lido = lerComposicoesIa(r);
      }
      // Conciliação antes do lançamento: o que já está cadastrado na obra ou na tabela (por código ou por descrição).
      const catalogo: { onde: 'obra' | 'tabela'; tipo: string; codigo: string; descricao: string }[] = [];
      if (obraId) {
        await obraDaEmpresa(banco, empresaId, obraId);
        for (const x of (await banco.query('SELECT tipo, codigo, descricao FROM obra_itens WHERE obra_id = $1', [obraId])).rows) catalogo.push({ onde: 'obra', tipo: x.tipo, codigo: x.codigo, descricao: x.descricao });
      }
      for (const x of (await banco.query('SELECT tipo, codigo, descricao FROM ref_itens WHERE tabela_id = $1', [t.id])).rows) catalogo.push({ onde: 'tabela', tipo: x.tipo, codigo: x.codigo, descricao: x.descricao });
      const acha = (tipo: string, codigo: string, descricao: string) => {
        const nd = normalizarTexto(descricao);
        const x = (codigo && catalogo.find((k) => k.tipo === tipo && k.codigo === codigo)) || catalogo.find((k) => k.tipo === tipo && normalizarTexto(k.descricao) === nd);
        return x ? { onde: x.onde, codigo: x.codigo, descricao: x.descricao } : null;
      };
      // Sem igual exato, sugere os mais parecidos (palavras em comum) para o operador conciliar à mão.
      const palavras = (t: string) => new Set(normalizarTexto(t).split(/[^a-z0-9]+/).filter((p) => p.length > 2));
      const sugerir = (tipo: string, descricao: string) => {
        const a = palavras(descricao);
        if (!a.size) return [];
        return catalogo
          .filter((k) => k.tipo === tipo)
          .map((k) => {
            const b = palavras(k.descricao);
            let comum = 0;
            for (const p of a) if (b.has(p)) comum++;
            return { onde: k.onde, codigo: k.codigo, descricao: k.descricao, pontos: comum / Math.max(a.size, b.size, 1) };
          })
          .filter((k) => k.pontos >= 0.4)
          .sort((x, y) => y.pontos - x.pontos)
          .slice(0, 4)
          .map(({ onde, codigo, descricao: d }) => ({ onde, codigo, descricao: d }));
      };
      return {
        pendencias: lido.pendencias,
        itens: lido.itens.map((i) => {
          const existente = acha(i.tipo, i.codigo, i.descricao);
          return { ...i, existente, sugestoes: existente ? [] : sugerir(i.tipo, i.descricao), componentes: i.componentes.map((k) => ({ ...k, existente: acha(k.tipo, k.codigo, k.descricao) })) };
        }),
      };
    });

    const esquemaLoteComposicoes = z.object({
      itens: z
        .array(
          z.object({
            tipo: z.enum(['insumo', 'composicao']),
            codigo: z.string().trim().max(40).optional().default(''),
            descricao: z.string().trim().min(2, 'Descreva o item.').max(300),
            unidade: z.string().trim().max(20).optional().default(''),
            /** Preço do insumo novo, em reais (o arquivo padrão traz). */
            preco: z.number().min(0).optional(),
            componentes: z
              .array(
                z.object({
                  tipo: z.enum(['insumo', 'composicao']).optional().default('insumo'),
                  codigo: z.string().trim().max(40).optional().default(''),
                  descricao: z.string().trim().min(2, 'Descreva o componente.').max(300),
                  unidade: z.string().trim().max(20).optional().default(''),
                  coeficiente: z.number().min(0),
                }),
              )
              .optional()
              .default([]),
          }),
        )
        .min(1, 'Nada para lançar.')
        .max(300),
    });

    /**
     * Lança em lote, na tabela própria, os itens lidos. Item que já existe (mesmo tipo e descrição) é reaproveitado;
     * componente sem cadastro vira insumo novo; serviço usado dentro de outro é criado antes dele, e o ciclo é recusado.
     */
    app.post<{ Params: { id: string } }>('/tabelas/:id/itens/lote', { schema: { body: esquemaLoteComposicoes } }, async (req) => {
      const d = esquemaLoteComposicoes.parse(req.body);
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        const t = await tabelaDaEmpresa(c, empresaId, req.params.id);
        if (t.fonte !== 'proprio') throw new ErroHttp(409, 'A tabela SINAPI é imutável. Para outra versão, importe uma nova tabela.');
        const existentes = (await c.query('SELECT id, tipo, codigo, descricao FROM ref_itens WHERE tabela_id = $1', [t.id])).rows as { id: string; tipo: string; codigo: string; descricao: string }[];
        const porDescricao = new Map<string, string>();
        const porCodigo = new Map<string, string>();
        for (const x of existentes) {
          if (!porDescricao.has(`${x.tipo}|${normalizarTexto(x.descricao)}`)) porDescricao.set(`${x.tipo}|${normalizarTexto(x.descricao)}`, x.id);
          porCodigo.set(`${x.tipo}|${x.codigo}`, x.id);
        }
        const lote = new Map<string, (typeof d.itens)[number]>();
        for (const it of d.itens) {
          const k = `${it.tipo}|${normalizarTexto(it.descricao)}`;
          if (!lote.has(k)) lote.set(k, it);
        }
        const resolvidos = new Map<string, string>();
        const criados: { id: string; tipo: string; codigo: string; descricao: string }[] = [];
        const pendencias: string[] = [];

        const criar = async (tipo: 'insumo' | 'composicao', codigo: string, descricao: string, unidade: string, preco?: number): Promise<string> => {
          const cod = codigo && !porCodigo.has(`${tipo}|${codigo}`) ? codigo : tipo === 'composicao' ? await proximoCodigoServico(c, t.id) : await proximoCodigoInsumo(c, t.id);
          const comPreco = tipo === 'insumo' && preco !== undefined;
          const r = await c.query(
            'INSERT INTO ref_itens (tabela_id, tipo, codigo, descricao, unidade, preco_origem, preco_centavos) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, codigo',
            [t.id, tipo, cod, descricao, unidade || 'un', tipo === 'insumo' ? (comPreco ? 'informado' : 'nao_informado') : null, comPreco ? Math.round(preco * 100) : null],
          );
          const id = r.rows[0].id as string;
          const codigoNovo = r.rows[0].codigo as string;
          porCodigo.set(`${tipo}|${codigoNovo}`, id);
          if (!porDescricao.has(`${tipo}|${normalizarTexto(descricao)}`)) porDescricao.set(`${tipo}|${normalizarTexto(descricao)}`, id);
          criados.push({ id, tipo, codigo: codigoNovo, descricao });
          return id;
        };

        const resolver = async (chave: string, pilha: string[]): Promise<string> => {
          const ja = resolvidos.get(chave);
          if (ja) return ja;
          const itemLote = lote.get(chave);
          const existente = (itemLote?.codigo ? porCodigo.get(`${itemLote.tipo}|${itemLote.codigo}`) : undefined) ?? porDescricao.get(chave);
          if (existente) {
            resolvidos.set(chave, existente);
            return existente;
          }
          const item = lote.get(chave);
          if (!item) throw new ErroHttp(400, 'Item de composição não encontrado no lote.');
          const id = await criar(item.tipo, item.codigo, item.descricao, item.unidade, item.preco);
          resolvidos.set(chave, id);
          if (item.tipo === 'composicao') {
            for (const k of item.componentes) {
              const tipoK = k.tipo ?? 'insumo';
              const ck = `${tipoK}|${normalizarTexto(k.descricao)}`;
              let cid: string;
              if (lote.has(ck)) {
                if ([...pilha, chave].includes(ck)) throw new ErroHttp(400, `O serviço ${k.descricao} usa a si mesmo. Isso criaria um ciclo na composição.`);
                cid = await resolver(ck, [...pilha, chave]);
              } else if (k.codigo && porCodigo.has(`${tipoK}|${k.codigo}`)) cid = porCodigo.get(`${tipoK}|${k.codigo}`)!;
              else if (porDescricao.has(ck)) cid = porDescricao.get(ck)!;
              else if (tipoK === 'insumo') cid = await criar('insumo', k.codigo, k.descricao, k.unidade);
              else {
                cid = await criar('composicao', '', k.descricao, k.unidade);
                pendencias.push(`O serviço "${k.descricao}" entrou sem composição: monte-o depois.`);
              }
              await c.query(
                `INSERT INTO ref_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1,$2,$3)
                 ON CONFLICT (composicao_id, insumo_id) DO UPDATE SET coeficiente = excluded.coeficiente`,
                [id, cid, k.coeficiente],
              );
            }
          }
          return id;
        };

        const topo: string[] = [];
        for (const it of d.itens) topo.push(await resolver(`${it.tipo}|${normalizarTexto(it.descricao)}`, []));
        const itens = (await c.query('SELECT id, tipo, codigo, descricao FROM ref_itens WHERE id = ANY($1::uuid[])', [[...new Set(topo)]])).rows as { id: string; tipo: string; codigo: string; descricao: string }[];
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'ref_itens', entidadeId: t.id, depois: { tabela: t.nome, lote: d.itens.length, criados: criados.length } });
        return {
          criados: criados.length,
          insumos: criados.filter((x) => x.tipo === 'insumo').length,
          composicoes: criados.filter((x) => x.tipo === 'composicao').length,
          itens: itens.map((x) => ({ id: x.id, tipo: x.tipo, codigo: x.codigo, descricao: x.descricao })),
          pendencias,
        };
      });
    });

    const corpoPutTabelasItens = z
    .object({
      descricao: z.string().trim().min(2).max(300).optional(),
      unidade: z.string().trim().min(1).max(20).optional(),
      grupo: texto(80),
      preco: z.union([z.number(), z.string()]).optional().nullable(),
      precoOrigem: z.enum(['nao_informado', 'informado']).optional(),
      unidadesCompra: z.array(esquemaUnidadeCompra).max(10).optional(),
      componentes: z.array(z.object({ tipo: z.enum(['insumo', 'composicao']).optional(), insumoCodigo: z.string().trim().min(1), coeficiente: z.number().min(0) })).optional(),
    });
    app.put<{ Params: { id: string; itemId: string } }>('/tabelas/:id/itens/:itemId', { schema: { body: corpoPutTabelasItens } }, async (req) => {
      const d = corpoPutTabelasItens
        .parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const t = await tabelaDaEmpresa(c, empresaId, req.params.id);
        if (t.fonte !== 'proprio') throw new ErroHttp(409, 'A tabela SINAPI é imutável.');
        const item = (await c.query('SELECT * FROM ref_itens WHERE id = $1 AND tabela_id = $2', [req.params.itemId, t.id])).rows[0];
        if (!item) throw naoEncontrado('Item');
        let preco: number | null = item.preco_centavos;
        let origem: string | null = item.preco_origem;
        if (item.tipo === 'insumo') {
          if (d.precoOrigem === 'nao_informado') {
            preco = null;
            origem = 'nao_informado';
          } else if (d.preco !== undefined && d.preco !== null && d.preco !== '') {
            const p = precoCentavos(d.preco);
            if (p === null) throw new ErroHttp(400, 'Informe um preço válido.');
            preco = p;
            origem = 'informado';
          }
        }
        const unidadeBase = d.unidade ?? item.unidade;
        await c.query('UPDATE ref_itens SET descricao = $2, unidade = $3, grupo = $4, preco_centavos = $5, preco_origem = $6 WHERE id = $1', [item.id, d.descricao ?? item.descricao, unidadeBase, d.grupo ?? item.grupo, preco, origem]);
        if (item.tipo === 'insumo' && d.unidadesCompra !== undefined) {
          await c.query('DELETE FROM ref_insumo_unidades WHERE item_id = $1', [item.id]);
          for (const u of unidadesValidas(d.unidadesCompra, unidadeBase)) await c.query('INSERT INTO ref_insumo_unidades (item_id, unidade, fator) VALUES ($1,$2,$3)', [item.id, u.unidade, u.fator]);
        }
        if (item.tipo === 'composicao' && d.componentes !== undefined) {
          await c.query('DELETE FROM ref_composicao_insumos WHERE composicao_id = $1', [item.id]);
          await gravarComponentes(c, t.id, item.id, d.componentes);
        }
      });
      return { ok: true };
    });

    /** Preço do insumo do cadastro pela última compra confirmada das obras que usam esse insumo (na unidade base). */
    app.post<{ Params: { id: string; itemId: string } }>('/tabelas/:id/itens/:itemId/preco-ultima-compra', async (req) => {
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        const t = await tabelaDaEmpresa(c, empresaId, req.params.id);
        if (t.fonte !== 'proprio') throw new ErroHttp(409, 'A tabela SINAPI é imutável.');
        const item = (await c.query("SELECT * FROM ref_itens WHERE id = $1 AND tabela_id = $2 AND tipo = 'insumo'", [req.params.itemId, t.id])).rows[0];
        if (!item) throw naoEncontrado('Insumo');
        const linhas = (
          await c.query(
            `SELECT ni.valor_custo_centavos, ni.quantidade, ni.unidade, n.data_emissao,
                    (SELECT u.fator FROM obra_insumo_unidades u WHERE u.obra_item_id = ob.id AND lower(u.unidade) = lower(ni.unidade)) AS fator_mapeado
               FROM notas_itens ni
               JOIN notas_fiscais n ON n.id = ni.nota_id
               JOIN obra_itens ob ON ob.id = coalesce(ni.obra_item_id, (SELECT pi.obra_item_id FROM pedidos_itens pi WHERE pi.id = ni.pedido_item_id))
              WHERE ob.origem_tabela_id = $1 AND ob.codigo = $2 AND ob.tipo = 'insumo'
                AND n.empresa_id = $3 AND n.excluido_em IS NULL AND n.status <> 'cancelada'
              ORDER BY n.data_emissao DESC, ni.id DESC`,
            [t.id, item.codigo, empresaId],
          )
        ).rows;
        const compra = escolherUltimaCompra(
          linhas.map((l) => ({
            valorCentavos: Number(l.valor_custo_centavos),
            quantidade: Number(l.quantidade),
            unidade: (l.unidade as string | null) ?? null,
            data: String(l.data_emissao).slice(0, 10),
            fatorMapeado: l.fator_mapeado === null || l.fator_mapeado === undefined ? null : Number(l.fator_mapeado),
          })),
          item.unidade as string,
        );
        if (!compra) throw new ErroHttp(409, 'Ainda não há compra confirmada deste insumo que possa ser convertida para a unidade do cadastro.');
        await c.query("UPDATE ref_itens SET preco_centavos = $2, preco_origem = 'ultima_compra' WHERE id = $1", [item.id, compra.precoBaseCentavos]);
        return { ok: true, preco: reais(compra.precoBaseCentavos), data: compra.data };
      });
    });

    app.delete<{ Params: { id: string; itemId: string } }>('/tabelas/:id/itens/:itemId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const t = await tabelaDaEmpresa(c, empresaId, req.params.id);
        if (t.fonte !== 'proprio') throw new ErroHttp(409, 'A tabela SINAPI é imutável.');
        const usado = (await c.query('SELECT 1 FROM ref_composicao_insumos WHERE insumo_id = $1 LIMIT 1', [req.params.itemId])).rowCount;
        if (usado) throw new ErroHttp(409, 'Este insumo faz parte de uma composição. Retire-o das composições antes de excluir.');
        await c.query('DELETE FROM ref_itens WHERE id = $1 AND tabela_id = $2', [req.params.itemId, t.id]);
      });
      return { ok: true };
    });

    /** Serviços que uma composição usa, direta ou indiretamente (para recusar ciclo). */
    async function usaComposicao(c: Cliente, origemId: string, alvoId: string): Promise<boolean> {
      const r = await c.query(
        `WITH RECURSIVE arvore AS (
           SELECT insumo_id FROM ref_composicao_insumos WHERE composicao_id = $1
           UNION SELECT rc.insumo_id FROM ref_composicao_insumos rc JOIN arvore a ON rc.composicao_id = a.insumo_id)
         SELECT 1 FROM arvore WHERE insumo_id = $2 LIMIT 1`,
        [origemId, alvoId],
      );
      return !!r.rowCount;
    }

    /** Insere os componentes de uma composição da tabela: insumos ou outros serviços, pelo código, na mesma tabela. */
    async function gravarComponentes(c: Cliente, tabelaId: string, composicaoId: string, componentes: { tipo?: 'insumo' | 'composicao'; insumoCodigo: string; coeficiente: number }[]) {
      for (const k of componentes) {
        const tipo = k.tipo ?? 'insumo';
        const ins = (await c.query('SELECT id FROM ref_itens WHERE tabela_id = $1 AND tipo = $2 AND codigo = $3', [tabelaId, tipo, k.insumoCodigo])).rows[0];
        if (!ins) throw new ErroHttp(400, tipo === 'composicao' ? `Serviço ${k.insumoCodigo} não existe nesta tabela.` : `Insumo ${k.insumoCodigo} não existe nesta tabela.`);
        if (tipo === 'composicao' && (ins.id === composicaoId || (await usaComposicao(c, ins.id, composicaoId))))
          throw new ErroHttp(400, `O serviço ${k.insumoCodigo} já usa este serviço. Isso criaria um ciclo na composição.`);
        await c.query(
          `INSERT INTO ref_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1,$2,$3)
           ON CONFLICT (composicao_id, insumo_id) DO UPDATE SET coeficiente = excluded.coeficiente`,
          [composicaoId, ins.id, k.coeficiente],
        );
      }
    }

    // ---------------------------------------------------------------- obras

    app.get('/obras', async (req) => {
      const empresaId = empresaDo(req);
      const r = await banco.query(
        `SELECT o.*, cc.nome AS centro_nome,
                (SELECT count(*)::int FROM obra_itens oi WHERE oi.obra_id = o.id) AS itens,
                (SELECT count(*)::int FROM orcamento_itens oq WHERE oq.obra_id = o.id) AS linhas_orcamento,
                (SELECT coalesce(sum(oq.quantidade * ${precoObra('oi')}), 0) FROM orcamento_itens oq JOIN obra_itens oi ON oi.id = oq.obra_item_id WHERE oq.obra_id = o.id) AS subtotal
           FROM obras o JOIN centros_custo cc ON cc.id = o.centro_custo_id
          WHERE o.empresa_id = $1 AND o.ativo AND o.status <> 'arquivada' AND o.tipo = $3
            AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM obra_responsaveis r WHERE r.obra_id = o.id AND r.usuario_id = $2))
          ORDER BY o.codigo`,
        [empresaId, engenheiroDe(req), lerQuery({ tipo: opcaoQuery('tipo', ['execucao', 'acompanhamento'] as const) }, req.query).tipo ?? 'execucao'],
      );
      const obras = await Promise.all(
        r.rows.map(async (o) => ({ ...obraPublica(o), itens: o.itens, linhasOrcamento: o.linhas_orcamento, total: r2(reais(o.subtotal)! * (1 + (await bdiDaObra(banco, o)) / 100)) })),
      );
      return { obras };
    });

    /** Panorama da construtora: indicadores de todas as obras ativas (orçado, prazo, atividades, necessidades pendentes). */
    app.get('/panorama', async (req) => {
      const empresaId = empresaDo(req);
      const dIso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
      const hoje = new Date().toISOString().slice(0, 10);
      const obras = await banco.query(
        `SELECT o.id, o.codigo, o.nome, o.status, o.data_inicio, o.data_previsao, o.bdi_percentual, o.empresa_grupo_id, o.empresa_id,
                (SELECT count(*)::int FROM orcamento_itens oq WHERE oq.obra_id = o.id) AS linhas_orcamento,
                (SELECT coalesce(sum(oq.quantidade * ${precoObra('oi')}), 0) FROM orcamento_itens oq JOIN obra_itens oi ON oi.id = oq.obra_item_id WHERE oq.obra_id = o.id) AS subtotal,
                (SELECT count(*)::int FROM obra_necessidades nec WHERE nec.obra_id = o.id AND nec.status = 'pendente') AS necessidades_pendentes,
                (SELECT coalesce(sum(nec.quantidade * ${precoObra('oi')}), 0) FROM obra_necessidades nec JOIN obra_itens oi ON oi.id = nec.obra_item_id WHERE nec.obra_id = o.id AND nec.status = 'pendente') AS necessidades_valor
           FROM obras o WHERE o.empresa_id = $1 AND o.ativo
            AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM obra_responsaveis r WHERE r.obra_id = o.id AND r.usuario_id = $2))
          ORDER BY o.codigo`,
        [empresaId, engenheiroDe(req)],
      );
      const atividades = await banco.query(
        `SELECT a.id, a.obra_id, a.inicio, a.duracao_dias, a.predecessora_id
           FROM obra_atividades a JOIN obras o ON o.id = a.obra_id WHERE o.empresa_id = $1 AND o.ativo`,
        [empresaId],
      );
      const porObra = new Map<string, Record<string, any>[]>();
      for (const a of atividades.rows) porObra.set(a.obra_id, [...(porObra.get(a.obra_id) ?? []), a]);

      const lista = await Promise.all(obras.rows.map(async (o) => {
        const ats = porObra.get(o.id) ?? [];
        const datas = calcularDatas(ats.map((a) => ({ id: a.id, inicio: dIso(a.inicio)!, duracaoDias: Number(a.duracao_dias), predecessoraId: a.predecessora_id ?? null })));
        const fimPlanejado = ats.length ? [...datas.values()].map((d) => d.fim).sort().at(-1)! : null;
        const previsao = dIso(o.data_previsao);
        const concluida = o.status === 'concluida';
        return {
          id: o.id as string,
          codigo: o.codigo as string,
          nome: o.nome as string,
          status: o.status as string,
          dataInicio: dIso(o.data_inicio),
          dataPrevisao: previsao,
          orcado: r2(reais(o.subtotal)! * (1 + (await bdiDaObra(banco, o)) / 100)),
          linhasOrcamento: o.linhas_orcamento as number,
          atividades: ats.length,
          fimPlanejado,
          atrasada: !concluida && !!previsao && previsao < hoje,
          estourandoPrazo: !!previsao && !!fimPlanejado && fimPlanejado > previsao,
          necessidadesPendentes: o.necessidades_pendentes as number,
          necessidadesValor: r2(reais(o.necessidades_valor)!),
        };
      }));
      const ativas = lista.filter((o) => o.status !== 'concluida');
      return {
        hoje,
        resumo: {
          obras: lista.length,
          emAndamento: lista.filter((o) => o.status === 'em_andamento').length,
          orcadoTotal: r2(lista.reduce((s, o) => s + o.orcado, 0)),
          atrasadas: lista.filter((o) => o.atrasada).length,
          necessidadesPendentes: lista.reduce((s, o) => s + o.necessidadesPendentes, 0),
          ativas: ativas.length,
        },
        obras: lista,
      };
    });

    // ----- Grupos de insumos (cadastro da empresa)
    const esquemaGrupoInsumo = z.object({
      nome: z.string().trim().min(2, 'Informe o nome do grupo.').max(80, 'Nome longo demais (até 80 caracteres).'),
      ordem: z.number().int().min(0).max(9999).optional(),
    }).strict();

    async function nomeDeGrupoLivre(c: Cliente, empresaId: string, nome: string, ignorarId: string | null) {
      const r = await c.query(
        'SELECT 1 FROM insumo_grupos WHERE empresa_id = $1 AND lower(btrim(nome)) = lower(btrim($2)) AND ($3::uuid IS NULL OR id <> $3)',
        [empresaId, nome, ignorarId],
      );
      if (r.rowCount) throw new ErroHttp(409, `Já existe um grupo chamado "${nome}".`);
    }

    app.get('/insumo-grupos', async (req) => {
      const empresaId = empresaDo(req);
      const r = await banco.query(
        `SELECT g.id, g.nome, g.ordem,
                (SELECT count(*)::int FROM obra_itens oi WHERE oi.grupo_insumo_id = g.id AND oi.tipo = 'insumo') AS insumos
           FROM insumo_grupos g WHERE g.empresa_id = $1 ORDER BY g.ordem, lower(g.nome)`,
        [empresaId],
      );
      return { grupos: r.rows.map((g) => ({ id: g.id as string, nome: g.nome as string, ordem: Number(g.ordem), insumos: Number(g.insumos) })) };
    });

    app.post('/insumo-grupos', { schema: { body: esquemaGrupoInsumo } }, async (req, reply) => {
      const d = esquemaGrupoInsumo.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        await nomeDeGrupoLivre(c, empresaId, d.nome, null);
        const g = (
          await c.query('INSERT INTO insumo_grupos (empresa_id, nome, ordem) VALUES ($1, $2, $3) RETURNING id', [empresaId, d.nome, d.ordem ?? 0])
        ).rows[0];
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'insumo_grupos', entidadeId: g.id, depois: { nome: d.nome } });
        return g.id as string;
      });
      reply.code(201);
      return { id };
    });

    // Grupos sugeridos para obra civil: cria só os que ainda não existem (não altera os já cadastrados).
    const GRUPOS_INSUMO_SUGERIDOS = [
      'Cimento, argamassa e concreto',
      'Aço e ferragens',
      'Madeira e formas',
      'Alvenaria',
      'Areia, brita e agregados',
      'Impermeabilização',
      'Hidráulica',
      'Elétrica',
      'Revestimentos',
      'Esquadrias e vidros',
      'Pintura e acabamento',
      'Cobertura e telhas',
      'Louças e metais',
      'Equipamentos e locação',
      'Consumíveis e EPI',
    ];

    app.post('/insumo-grupos/sugeridos', async (req) => {
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        let criados = 0;
        for (const [ordem, nome] of GRUPOS_INSUMO_SUGERIDOS.entries()) {
          const existe = await c.query('SELECT 1 FROM insumo_grupos WHERE empresa_id = $1 AND lower(btrim(nome)) = lower(btrim($2))', [empresaId, nome]);
          if (existe.rowCount) continue;
          await c.query('INSERT INTO insumo_grupos (empresa_id, nome, ordem) VALUES ($1, $2, $3)', [empresaId, nome, ordem]);
          criados++;
        }
        if (criados) await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'insumo_grupos', entidadeId: empresaId, depois: { sugeridos: criados } });
        return { criados };
      });
    });

    app.put<{ Params: { id: string } }>('/insumo-grupos/:id', { schema: { body: esquemaGrupoInsumo.partial() } }, async (req) => {
      const d = esquemaGrupoInsumo.partial().parse(req.body);
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id)) throw naoEncontrado('Grupo');
      await emTransacao(banco, async (c) => {
        const atual = (await c.query('SELECT id, nome FROM insumo_grupos WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [req.params.id, empresaId])).rows[0];
        if (!atual) throw naoEncontrado('Grupo');
        if (d.nome !== undefined) await nomeDeGrupoLivre(c, empresaId, d.nome, atual.id);
        await c.query('UPDATE insumo_grupos SET nome = coalesce($2, nome), ordem = coalesce($3, ordem) WHERE id = $1', [atual.id, d.nome ?? null, d.ordem ?? null]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'insumo_grupos', entidadeId: atual.id, antes: { nome: atual.nome }, depois: { nome: d.nome ?? atual.nome } });
      });
      return { ok: true };
    });

    // Excluir o grupo não apaga insumos: eles ficam sem grupo ("Sem grupo").
    app.delete<{ Params: { id: string } }>('/insumo-grupos/:id', async (req) => {
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id)) throw naoEncontrado('Grupo');
      await emTransacao(banco, async (c) => {
        const atual = (await c.query('SELECT id, nome FROM insumo_grupos WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [req.params.id, empresaId])).rows[0];
        if (!atual) throw naoEncontrado('Grupo');
        await c.query('DELETE FROM insumo_grupos WHERE id = $1', [atual.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'insumo_grupos', entidadeId: atual.id, antes: { nome: atual.nome } });
      });
      return { ok: true };
    });

    // Define o grupo de vários insumos da obra de uma vez (grupoId nulo remove o grupo).
    const corpoPutObrasInsumosGrupo = z
    .object({
      itemIds: z.array(z.string().uuid()).min(1, 'Escolha ao menos um insumo.').max(2000),
      grupoId: z.string().uuid().nullable(),
    })
    .strict();
    app.put<{ Params: { id: string } }>('/obras/:id/insumos/grupo', { schema: { body: corpoPutObrasInsumosGrupo } }, async (req) => {
      const d = corpoPutObrasInsumosGrupo
        .parse(req.body);
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      await emTransacao(banco, async (c) => {
        if (d.grupoId && !(await c.query('SELECT 1 FROM insumo_grupos WHERE id = $1 AND empresa_id = $2', [d.grupoId, empresaId])).rowCount)
          throw new ErroHttp(400, 'Grupo não encontrado.');
        const r = await c.query(
          `UPDATE obra_itens SET grupo_insumo_id = $3 WHERE obra_id = $1 AND tipo = 'insumo' AND id = ANY($2::uuid[])`,
          [obra.id, d.itemIds, d.grupoId],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'obra_itens', entidadeId: obra.id, depois: { grupoInsumo: d.grupoId, insumos: r.rowCount } });
      });
      return { ok: true };
    });

    // ----- Grupos de serviços (cadastro da empresa): mesmo modelo dos grupos de insumos.
    const esquemaGrupoServico = z.object({
      nome: z.string().trim().min(2, 'Informe o nome do grupo.').max(80, 'Nome longo demais (até 80 caracteres).'),
      ordem: z.number().int().min(0).max(9999).optional(),
    }).strict();

    async function nomeGrupoServicoLivre(c: Cliente, empresaId: string, nome: string, ignorarId: string | null) {
      const r = await c.query(
        'SELECT 1 FROM servico_grupos WHERE empresa_id = $1 AND lower(btrim(nome)) = lower(btrim($2)) AND ($3::uuid IS NULL OR id <> $3)',
        [empresaId, nome, ignorarId],
      );
      if (r.rowCount) throw new ErroHttp(409, `Já existe um grupo chamado "${nome}".`);
    }

    app.get('/servico-grupos', async (req) => {
      const empresaId = empresaDo(req);
      const r = await banco.query(
        `SELECT g.id, g.nome, g.ordem,
                (SELECT count(*)::int FROM obra_itens oi WHERE oi.grupo_servico_id = g.id AND oi.tipo = 'composicao') AS servicos
           FROM servico_grupos g WHERE g.empresa_id = $1 ORDER BY g.ordem, lower(g.nome)`,
        [empresaId],
      );
      return { grupos: r.rows.map((g) => ({ id: g.id as string, nome: g.nome as string, ordem: Number(g.ordem), servicos: Number(g.servicos) })) };
    });

    app.post('/servico-grupos', { schema: { body: esquemaGrupoServico } }, async (req, reply) => {
      const d = esquemaGrupoServico.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        await nomeGrupoServicoLivre(c, empresaId, d.nome, null);
        const g = (
          await c.query('INSERT INTO servico_grupos (empresa_id, nome, ordem) VALUES ($1, $2, $3) RETURNING id', [empresaId, d.nome, d.ordem ?? 0])
        ).rows[0];
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'servico_grupos', entidadeId: g.id, depois: { nome: d.nome } });
        return g.id as string;
      });
      reply.code(201);
      return { id };
    });

    // Grupos sugeridos de serviços (frentes de trabalho): cria só os que ainda não existem.
    const GRUPOS_SERVICO_SUGERIDOS = [
      'Canteiro e serviços preliminares',
      'Movimentação de terra',
      'Fundações e contenções',
      'Estrutura de concreto',
      'Alvenaria e vedações',
      'Impermeabilização',
      'Instalações hidráulicas',
      'Instalações elétricas',
      'Revestimentos de paredes e tetos',
      'Pisos e rodapés',
      'Esquadrias e vidros',
      'Pintura',
      'Cobertura e forro',
      'Louças, metais e acabamentos',
      'Limpeza e entrega',
    ];

    app.post('/servico-grupos/sugeridos', async (req) => {
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        let criados = 0;
        for (const [ordem, nome] of GRUPOS_SERVICO_SUGERIDOS.entries()) {
          const existe = await c.query('SELECT 1 FROM servico_grupos WHERE empresa_id = $1 AND lower(btrim(nome)) = lower(btrim($2))', [empresaId, nome]);
          if (existe.rowCount) continue;
          await c.query('INSERT INTO servico_grupos (empresa_id, nome, ordem) VALUES ($1, $2, $3)', [empresaId, nome, ordem]);
          criados++;
        }
        if (criados) await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'servico_grupos', entidadeId: empresaId, depois: { sugeridos: criados } });
        return { criados };
      });
    });

    app.put<{ Params: { id: string } }>('/servico-grupos/:id', { schema: { body: esquemaGrupoServico.partial() } }, async (req) => {
      const d = esquemaGrupoServico.partial().parse(req.body);
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id)) throw naoEncontrado('Grupo');
      await emTransacao(banco, async (c) => {
        const atual = (await c.query('SELECT id, nome FROM servico_grupos WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [req.params.id, empresaId])).rows[0];
        if (!atual) throw naoEncontrado('Grupo');
        if (d.nome !== undefined) await nomeGrupoServicoLivre(c, empresaId, d.nome, atual.id);
        await c.query('UPDATE servico_grupos SET nome = coalesce($2, nome), ordem = coalesce($3, ordem) WHERE id = $1', [atual.id, d.nome ?? null, d.ordem ?? null]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'servico_grupos', entidadeId: atual.id, antes: { nome: atual.nome }, depois: { nome: d.nome ?? atual.nome } });
      });
      return { ok: true };
    });

    // Excluir o grupo não apaga serviços: eles ficam sem grupo ("Sem grupo").
    app.delete<{ Params: { id: string } }>('/servico-grupos/:id', async (req) => {
      const empresaId = empresaDo(req);
      if (!UUID.test(req.params.id)) throw naoEncontrado('Grupo');
      await emTransacao(banco, async (c) => {
        const atual = (await c.query('SELECT id, nome FROM servico_grupos WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [req.params.id, empresaId])).rows[0];
        if (!atual) throw naoEncontrado('Grupo');
        await c.query('DELETE FROM servico_grupos WHERE id = $1', [atual.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'servico_grupos', entidadeId: atual.id, antes: { nome: atual.nome } });
      });
      return { ok: true };
    });

    // Define o grupo de vários serviços da obra de uma vez (grupoId nulo remove o grupo).
    const corpoPutObrasServicosGrupo = z
    .object({
      itemIds: z.array(z.string().uuid()).min(1, 'Escolha ao menos um serviço.').max(2000),
      grupoId: z.string().uuid().nullable(),
    })
    .strict();
    app.put<{ Params: { id: string } }>('/obras/:id/servicos/grupo', { schema: { body: corpoPutObrasServicosGrupo } }, async (req) => {
      const d = corpoPutObrasServicosGrupo
        .parse(req.body);
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      await emTransacao(banco, async (c) => {
        if (d.grupoId && !(await c.query('SELECT 1 FROM servico_grupos WHERE id = $1 AND empresa_id = $2', [d.grupoId, empresaId])).rowCount)
          throw new ErroHttp(400, 'Grupo não encontrado.');
        const r = await c.query(
          `UPDATE obra_itens SET grupo_servico_id = $3 WHERE obra_id = $1 AND tipo = 'composicao' AND id = ANY($2::uuid[])`,
          [obra.id, d.itemIds, d.grupoId],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'obra_itens', entidadeId: obra.id, depois: { grupoServico: d.grupoId, servicos: r.rowCount } });
      });
      return { ok: true };
    });

    // Adota as datas do planejamento: início = primeira atividade; previsão = fim da última atividade.
    app.post<{ Params: { id: string } }>('/obras/:id/adotar-datas-planejamento', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const r = await banco.query('SELECT a.id, a.inicio, a.duracao_dias, a.predecessora_id FROM obra_atividades a WHERE a.obra_id = $1', [obra.id]);
      if (!r.rowCount) throw new ErroHttp(400, 'Monte o planejamento antes de adotar as datas.');
      const dIso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
      const datas = calcularDatas(r.rows.map((a) => ({ id: a.id, inicio: dIso(a.inicio)!, duracaoDias: Number(a.duracao_dias), predecessoraId: a.predecessora_id ?? null })));
      const valores = [...datas.values()];
      const inicio = valores.map((d) => d.inicio).sort()[0];
      const previsao = valores.map((d) => d.fim).sort().at(-1)!;
      await emTransacao(banco, async (c) => {
        await c.query('UPDATE obras SET data_inicio = $2, data_previsao = $3 WHERE id = $1', [obra.id, inicio, previsao]);
        await auditar(c, {
          empresaId,
          usuarioId: req.usuario!.id,
          acao: 'alterar',
          entidade: 'obras',
          entidadeId: obra.id,
          antes: { dataInicio: dIso(obra.data_inicio), dataPrevisao: dIso(obra.data_previsao) },
          depois: { dataInicio: inicio, dataPrevisao: previsao },
        });
      });
      return { dataInicio: inicio, dataPrevisao: previsao };
    });

    app.post('/obras', { schema: { body: esquemaObraNova } }, async (req, reply) => {
      const { contratoId, ...d0 } = esquemaObraNova.parse(req.body);
      if (d0.responsaveis !== undefined && !PERFIS_ATRIBUEM_OBRA.includes(req.usuario!.perfil)) throw new ErroHttp(403, MSG_ATRIBUIR);
      if (!d0.nome) throw new ErroHttp(400, 'Dê um nome à obra.');
      const bdi = resolverBdi(d0, null);
      const d = {
        ...d0,
        nome: d0.nome,
        status: d0.status ?? 'planejamento',
        nivelApropriacao: d0.nivelApropriacao ?? 'etapa',
        bdiPercentual: bdi.percentual,
        bdiModo: bdi.modo,
        bdiParametros: bdi.parametros,
      };
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`obras:${empresaId}`]);
        await limiteObrasAtivas(c, empresaId);
        // Contrato com o cliente: obrigatório para toda obra, menos a que ainda está em orçamento (a proposta aceita gera o contrato).
        const contratoDaObra = d.status === 'orcamento' ? null : await validarContratoDoServico(c, empresaId, d0.tipo === 'acompanhamento' ? 'acompanhamento' : 'execucao', contratoId);
        const codigo =
          d.codigo ??
          `OB-${String(Number((await c.query(`SELECT coalesce(max(substring(codigo FROM '^OB-(\\d+)$')::int), 0) + 1 AS n FROM obras WHERE empresa_id = $1`, [empresaId])).rows[0].n)).padStart(4, '0')}`;
        if ((await c.query('SELECT 1 FROM obras WHERE empresa_id = $1 AND codigo = $2', [empresaId, codigo])).rowCount)
          throw new ErroHttp(409, `Já existe uma obra com o código ${codigo}.`);
        const centro = (
          // Obra em orçamento nasce com o centro de custo inativo: ele só fica ativo na aceitação da proposta.
          await c.query(`INSERT INTO centros_custo (empresa_id, nome, ativo) VALUES ($1, $2, $3) RETURNING id`, [empresaId, `Obra ${codigo} - ${d.nome}`.slice(0, 120), d.status !== 'orcamento'])
        ).rows[0];
        const grupoId = await grupoDaEmpresa(c, empresaId, d.empresaGrupoId);
        const o = (
          await c.query(
            `INSERT INTO obras (empresa_id, codigo, nome, endereco, cidade, uf, responsavel, status, data_inicio, data_previsao, nivel_apropriacao, bdi_percentual, bdi_modo, bdi_parametros, centro_custo_id, empresa_grupo_id, horas_dia, contato_obra_nome, contato_obra_telefone, referencia_entrega)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20) RETURNING id`,
            [empresaId, codigo, d.nome, d.endereco, d.cidade, d.uf, d.responsavel, d.status, d.dataInicio, d.dataPrevisao, d.nivelApropriacao, d.bdiPercentual, d.bdiModo, JSON.stringify(d.bdiParametros), centro.id, grupoId, d.horasDia ?? 8, d.contatoObraNome ?? null, d.contatoObraTelefone ?? null, d.referenciaEntrega ?? null],
          )
        ).rows[0];
        if (contratoDaObra) await c.query('UPDATE contratos_cliente SET obra_id = $2 WHERE id = $1', [contratoDaObra, o.id]);
        if (d.tipo === 'acompanhamento') await c.query(`UPDATE obras SET tipo = 'acompanhamento' WHERE id = $1`, [o.id]);
        if (d.tipoCanteiro === 'vertical') await c.query(`UPDATE obras SET tipo_canteiro = 'vertical' WHERE id = $1`, [o.id]);
        if (d.formaExecucao) await c.query('UPDATE obras SET forma_execucao = $2 WHERE id = $1', [o.id, d.formaExecucao]);
        if (d.responsaveis?.length) await gravarResponsaveis(c, empresaId, o.id, d.responsaveis);
        // Obra de acompanhamento não tem estoque próprio: o almoxarifado de recebimento só existe nas de execução.
        if (d.tipo !== 'acompanhamento') await estoqueRecebimento(c, empresaId, o.id);
        // A EAP padrão é de execução: obra de acompanhamento não tem planilha.
        if (d.eapPadrao && d.tipo !== 'acompanhamento') await aplicarEapPadrao(c, o.id);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'obras', entidadeId: o.id, depois: { ...d, codigo } });
        return o.id as string;
      });
      reply.code(201);
      return { obra: obraPublica(await obraDetalhe(banco, empresaId, id)) };
    });

    app.get<{ Params: { id: string } }>('/obras/:id', async (req) => {
      return { obra: obraPublica(await obraDetalhe(banco, empresaDo(req), req.params.id)) };
    });

    app.put<{ Params: { id: string } }>('/obras/:id', { schema: { body: esquemaObraPut } }, async (req) => {
      const d = esquemaObraPut.parse(req.body);
      if (d.responsaveis !== undefined && !PERFIS_ATRIBUEM_OBRA.includes(req.usuario!.perfil)) throw new ErroHttp(403, MSG_ATRIBUIR);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const atual = await obraDaEmpresa(c, empresaId, req.params.id);
        const novoNivel = d.nivelApropriacao ?? atual.nivel_apropriacao;
        if (novoNivel !== atual.nivel_apropriacao) {
          // A planilha (EAP e orçamento) vale para qualquer nível; o nível de apropriação só guia a apropriação de insumos e o planejamento.
          const usados = (
            await c.query(
              `SELECT (SELECT count(*) FROM obra_necessidades WHERE obra_id = $1)::int + (SELECT count(*) FROM obra_atividades WHERE obra_id = $1)::int AS n`,
              [atual.id],
            )
          ).rows[0].n;
          if (usados) throw new ErroHttp(409, 'Esta obra já tem insumos apropriados ou atividades no planejamento. Retire-os antes de mudar o nível de apropriação.');
        }
        // Campo ausente mantém o valor atual; campo vazio vira null.
        const nome = d.nome ?? atual.nome;
        const campos = {
          nome,
          endereco: d.endereco !== undefined ? d.endereco : atual.endereco,
          cidade: d.cidade !== undefined ? d.cidade : atual.cidade,
          uf: d.uf !== undefined ? d.uf : atual.uf,
          responsavel: d.responsavel !== undefined ? d.responsavel : atual.responsavel,
          status: d.status ?? atual.status,
          dataInicio: d.dataInicio !== undefined ? d.dataInicio : atual.data_inicio,
          dataPrevisao: d.dataPrevisao !== undefined ? d.dataPrevisao : atual.data_previsao,
          nivel: novoNivel,
          bdi: resolverBdi(d, atual),
          grupoId: d.empresaGrupoId !== undefined ? await grupoDaEmpresa(c, empresaId, d.empresaGrupoId) : (atual.empresa_grupo_id ?? null),
          horasDia: d.horasDia !== undefined ? d.horasDia : Number(atual.horas_dia ?? 8),
          contatoNome: d.contatoObraNome !== undefined ? d.contatoObraNome : atual.contato_obra_nome,
          contatoTelefone: d.contatoObraTelefone !== undefined ? d.contatoObraTelefone : atual.contato_obra_telefone,
          referencia: d.referenciaEntrega !== undefined ? d.referenciaEntrega : atual.referencia_entrega,
        };
        await c.query(
          `UPDATE obras SET nome = $3, endereco = $4, cidade = $5, uf = $6, responsavel = $7, status = $8, data_inicio = $9, data_previsao = $10,
                  nivel_apropriacao = $11, bdi_percentual = $12, bdi_modo = $13, bdi_parametros = $14::jsonb, empresa_grupo_id = $15, horas_dia = $16, contato_obra_nome = $17, contato_obra_telefone = $18, referencia_entrega = $19, atualizado_em = now()
            WHERE id = $1 AND empresa_id = $2`,
          [atual.id, empresaId, campos.nome, campos.endereco, campos.cidade, campos.uf, campos.responsavel, campos.status, campos.dataInicio, campos.dataPrevisao, campos.nivel, campos.bdi.percentual, campos.bdi.modo, JSON.stringify(campos.bdi.parametros), campos.grupoId, campos.horasDia, campos.contatoNome, campos.contatoTelefone, campos.referencia],
        );
        await c.query('UPDATE centros_custo SET nome = $2 WHERE id = $1', [atual.centro_custo_id, `Obra ${atual.codigo} - ${nome}`.slice(0, 120)]);
        if (d.responsaveis !== undefined) await gravarResponsaveis(c, empresaId, atual.id, d.responsaveis);
        if (d.tipoCanteiro) await c.query('UPDATE obras SET tipo_canteiro = $2 WHERE id = $1', [atual.id, d.tipoCanteiro]);
        if (d.formaExecucao !== undefined) await c.query('UPDATE obras SET forma_execucao = $2 WHERE id = $1', [atual.id, d.formaExecucao]);
        const controle = [d.exigeMaterialInicio, d.materialMinimoPct, d.exigeAfericao, d.medeSoAferido];
        const antigo = [atual.exige_material_inicio, atual.material_minimo_pct, atual.exige_afericao, atual.mede_so_aferido];
        if (controle.some((v, i) => v !== undefined && v !== antigo[i])) {
          if (!temPerfil(req, 'dono', 'gestor')) throw new ErroHttp(403, 'Só o gestor ou o dono muda o controle de execução da obra.');
          await c.query(
            `UPDATE obras SET exige_material_inicio = coalesce($2, exige_material_inicio), material_minimo_pct = coalesce($3, material_minimo_pct),
                    exige_afericao = coalesce($4, exige_afericao), mede_so_aferido = coalesce($5, mede_so_aferido) WHERE id = $1`,
            [atual.id, ...controle.map((v) => v ?? null)],
          );
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'obras', entidadeId: atual.id, depois: d });
      });
      return { obra: obraPublica(await obraDetalhe(banco, empresaId, req.params.id)) };
    });

    // ---------------------------------------------------------------- insumos e serviços da obra

    app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>('/obras/:id/itens', async (req) => {
      const empresaId = empresaDo(req);
      const obraAtual = await obraDaEmpresa(banco, empresaId, req.params.id);
      const { tipo, busca } = req.query;
      const termo = (busca ?? '').trim();
      const r = await banco.query(
        `SELECT oi.*, ${precoObra('oi')} AS preco, (SELECT g.nome FROM insumo_grupos g WHERE g.id = oi.grupo_insumo_id) AS grupo_insumo_nome,
                (SELECT count(*)::int FROM obra_composicao_insumos ci WHERE ci.composicao_id = oi.id) AS componentes,
                ((SELECT count(*)::int FROM orcamento_itens oq WHERE oq.obra_item_id = oi.id) + (SELECT count(*)::int FROM indireto_itens ii WHERE ii.obra_item_id = oi.id)) AS no_orcamento,
                (SELECT coalesce(json_agg(json_build_object('unidade', u.unidade, 'fator', u.fator) ORDER BY u.unidade), '[]'::json) FROM obra_insumo_unidades u WHERE u.obra_item_id = oi.id) AS unidades_compra
           FROM obra_itens oi
          WHERE oi.obra_id = $1 AND ($2::text IS NULL OR oi.tipo = $2) AND ($3 = '' OR oi.codigo ILIKE $3 || '%' OR oi.descricao ILIKE '%' || $3 || '%')
          ORDER BY oi.tipo, oi.codigo LIMIT 1000`,
        [req.params.id, tipo === 'insumo' || tipo === 'composicao' ? tipo : null, termo],
      );
      if (tipo !== 'composicao') return { itens: r.rows.map(itemObraPublico) };
      // Serviços do orçamento por nó: um serviço em mais de um nó aparece em cada linha, com o código do nó.
      const linhas = (
        await banco.query(
          `SELECT oq.id, oq.obra_item_id, oq.eap_no_id, oi.codigo, oi.descricao, oi.unidade, en.codigo AS eap_codigo
             FROM orcamento_itens oq JOIN obra_itens oi ON oi.id = oq.obra_item_id AND oi.tipo = 'composicao'
             LEFT JOIN eap_nos en ON en.id = oq.eap_no_id
            WHERE oq.obra_id = $1 ORDER BY en.codigo NULLS FIRST, oi.codigo, oq.ordem`,
          [req.params.id],
        )
      ).rows;
      // Caminho do nó na EAP (etapa › subetapa › nó), para a busca encontrar pelas etapas.
      const nosEap = new Map((await banco.query('SELECT id, pai_id, nivel, codigo, descricao FROM eap_nos WHERE obra_id = $1', [req.params.id])).rows.map((n) => [n.id as string, n]));
      const caminhoDo = (noId: string | null) => {
        const partes: string[] = [];
        let atual = noId ? nosEap.get(noId) : undefined;
        for (let guarda = 0; atual && guarda < 20; guarda++) {
          partes.unshift(atual.descricao as string);
          atual = atual.pai_id ? nosEap.get(atual.pai_id as string) : undefined;
        }
        return partes.length ? partes.join(' › ') : null;
      };
      // A apropriação da obra usa um nível fixo (etapa, subetapa…): o serviço do orçamento é apropriado no
      // ancestral desse nível. Nó abaixo dele (ex.: tarefa) sobe até o nível; sem ancestral nesse nível, fica sem nó.
      const noDoNivel = (noId: string | null) => {
        let atual = noId ? nosEap.get(noId) : undefined;
        for (let guarda = 0; atual && guarda < 20; guarda++) {
          if (atual.nivel === obraAtual.nivel_apropriacao) return { id: atual.id as string, codigo: atual.codigo as string };
          atual = atual.pai_id ? nosEap.get(atual.pai_id as string) : undefined;
        }
        return null;
      };
      return {
        itens: r.rows.map(itemObraPublico),
        // Tarefas de um mesmo nível resolvem para o mesmo nó: uma opção por (serviço, nó).
        linhas: linhas
          .map((l) => {
            const no = noDoNivel((l.eap_no_id as string | null) ?? null);
            return { id: l.id as string, obraItemId: l.obra_item_id as string, eapNoId: no?.id ?? null, codigo: l.codigo as string, descricao: l.descricao as string, unidade: l.unidade as string, eapCodigo: no?.codigo ?? null, eapCaminho: caminhoDo(no?.id ?? null) };
          })
          .filter((l, i, todas) => todas.findIndex((x) => x.obraItemId === l.obraItemId && x.eapNoId === l.eapNoId) === i),
      };
    });

    app.get<{ Params: { id: string; itemId: string } }>('/obras/:id/itens/:itemId', async (req) => {
      await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      // Os mesmos contadores da lista (antes vinham sempre 0 e "fora do orçamento", P34).
      const i = (
        await banco.query(
          `SELECT oi.*, ${precoObra('oi')} AS preco,
                  (SELECT count(*)::int FROM obra_composicao_insumos ci WHERE ci.composicao_id = oi.id) AS componentes,
                  ((SELECT count(*)::int FROM orcamento_itens oq WHERE oq.obra_item_id = oi.id) + (SELECT count(*)::int FROM indireto_itens ii WHERE ii.obra_item_id = oi.id)) AS no_orcamento
             FROM obra_itens oi WHERE oi.id = $1 AND oi.obra_id = $2`,
          [req.params.itemId, req.params.id],
        )
      ).rows[0];
      if (!i) throw naoEncontrado('Item');
      const comp = (
        await banco.query(
          `SELECT ii.id, ii.tipo, ii.codigo, ii.descricao, ii.unidade, ii.grupo, ii.origem_tabela_id, ci.coeficiente, ${precoObra('ii')} AS custo
             FROM obra_composicao_insumos ci JOIN obra_itens ii ON ii.id = ci.insumo_id WHERE ci.composicao_id = $1 ORDER BY ii.tipo, ii.codigo`,
          [i.id],
        )
      ).rows;
      return {
        item: itemObraPublico(i),
        componentes: comp.map((k) => ({ id: k.id, tipo: k.tipo as string, classe: classeComponente(k.tipo, k.grupo), codigo: k.codigo, descricao: k.descricao, unidade: k.unidade, coeficiente: Number(k.coeficiente), precoUnitario: reais(k.custo), origemTabelaId: (k.origem_tabela_id as string | null) ?? null })),
      };
    });

    /** Copia insumos e composições escolhidos da tabela para a obra. Quem já existe na obra é preservado. */
    // Prévia da importação de planilha orçamentária (só leitura): casa cada serviço com a tabela de referência.
    const esquemaPreviaPlanilha = z
      .object({
        tabelaId: z.string().regex(UUID),
        linhas: z
          .array(
            z.object({
              eap: z.string().max(60).nullable().optional(),
              codigo: z.string().max(80).nullable().optional(),
              descricao: z.string().trim().min(1).max(300),
              unidade: z.string().trim().min(1).max(20),
              quantidade: z.number().nonnegative(),
              precoUnitario: z.number().nonnegative(),
            }),
          )
          .min(1)
          .max(5000),
      })
      .strict();

    app.post<{ Params: { id: string } }>('/obras/:id/orcamento-importacao/previa', { schema: { body: esquemaPreviaPlanilha } }, async (req) => {
      const d = esquemaPreviaPlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const tabela = await tabelaDaEmpresa(banco, empresaId, d.tabelaId);
      const r = await banco.query(
        `SELECT id, codigo, descricao, unidade FROM ref_itens WHERE tabela_id = $1 AND tipo = 'composicao'`,
        [tabela.id],
      );
      // O preço não entra na comparação: é calculado depois, só para as composições escolhidas ou sugeridas
      // (calcular o custo de todas as composições de uma tabela SINAPI inteira demora).
      const referencias: RefComposicao[] = r.rows.map((x) => ({ id: x.id as string, codigo: x.codigo as string, descricao: x.descricao as string, unidade: x.unidade as string, precoCentavos: 0 }));
      const conciliadas = d.linhas.map((l, i) => {
        const linha: LinhaPlanilha = {
          eap: l.eap ?? null,
          codigo: l.codigo ?? null,
          descricao: l.descricao,
          unidade: l.unidade,
          quantidade: l.quantidade,
          precoUnitarioCentavos: Math.round(l.precoUnitario * 100),
        };
        return { dados: { linha: i + 1, eap: linha.eap, codigo: linha.codigo, descricao: linha.descricao, unidade: linha.unidade, quantidade: linha.quantidade, precoUnitario: l.precoUnitario }, linha, resultado: conciliarLinha(linha, referencias) };
      });
      const usadas = new Set<string>();
      for (const { resultado } of conciliadas) {
        if (resultado.status === 'associado') usadas.add(resultado.referencia.id);
        else for (const sug of resultado.sugestoes) usadas.add(sug.referencia.id);
      }
      const precos = new Map<string, number>(
        usadas.size
          ? (await banco.query('SELECT id, custo_ref_item(id)::bigint AS preco FROM ref_itens WHERE id = ANY($1::uuid[])', [[...usadas]])).rows.map((x) => [x.id as string, Number(x.preco ?? 0)])
          : [],
      );
      const comPreco = (ref: RefComposicao): RefComposicao => ({ ...ref, precoCentavos: precos.get(ref.id) ?? 0 });
      const linhas = conciliadas.map(({ dados, linha, resultado }) =>
        resultado.status === 'associado'
          ? { ...dados, ...resultado, referencia: comPreco(resultado.referencia), diferencaPrecoCentavos: linha.precoUnitarioCentavos - comPreco(resultado.referencia).precoCentavos }
          : { ...dados, ...resultado, sugestoes: resultado.sugestoes.map((sug) => ({ ...sug, referencia: comPreco(sug.referencia) })) },
      );
      const associados = linhas.filter((l) => l.status === 'associado').length;
      return {
        tabela: { id: tabela.id, nome: tabela.nome },
        resumo: { total: linhas.length, associados, pendentes: linhas.length - associados, alertasUnidade: linhas.filter((l) => l.status === 'associado' && l.alertaUnidade).length },
        linhas,
      };
    });

    const corpoPostObrasImportar = z
    .object({
      tabelaId: z.string().regex(UUID),
      composicaoIds: z.array(z.string().regex(UUID)).default([]),
      insumoIds: z.array(z.string().regex(UUID)).default([]),
      /** Grupo do cadastro para os insumos copiados agora (os que já estavam na obra não mudam). */
      grupoInsumoId: z.string().regex(UUID).nullable().optional(),
    });
    app.post<{ Params: { id: string } }>('/obras/:id/importar', { schema: { body: corpoPostObrasImportar } }, async (req) => {
      const d = corpoPostObrasImportar
        .parse(req.body);
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const tabela = await tabelaDaEmpresa(c, empresaId, d.tabelaId);
        if (d.grupoInsumoId && !(await c.query('SELECT 1 FROM insumo_grupos WHERE id = $1 AND empresa_id = $2', [d.grupoInsumoId, empresaId])).rowCount) {
          throw new ErroHttp(400, 'Escolha um grupo de insumos cadastrado nesta empresa.');
        }
        const grupoInsumo = d.grupoInsumoId ?? null;
        const versao =[tabela.fonte === 'sinapi' ? 'SINAPI' : 'Própria', tabela.mes_referencia, tabela.uf, tabela.fonte === 'sinapi' ? (tabela.desonerado ? 'desonerado' : 'não desonerado') : null].filter(Boolean).join(' ');
        // Serviços usados dentro dos escolhidos entram junto: sem eles a obra não tem o custo completo.
        // Tabela com a regra de custo da Caixa: os serviços auxiliares vêm pela estrutura direta (o desdobramento só tem insumos).
        const regraSinapi = tabela.regra_custo === 'sinapi';
        const comps = d.composicaoIds.length
          ? (await c.query(
              `WITH RECURSIVE ligacoes AS (
                 SELECT composicao_id, insumo_id AS filho FROM ref_composicao_insumos
                 ${regraSinapi ? 'UNION ALL SELECT composicao_id, item_id FROM ref_composicao_estrutura' : ''}
               ), fecho AS (
                 SELECT id FROM ref_itens WHERE tabela_id = $1 AND tipo = 'composicao' AND id = ANY($2::uuid[])
                 UNION
                 SELECT l.filho FROM ligacoes l JOIN fecho f ON l.composicao_id = f.id JOIN ref_itens r ON r.id = l.filho AND r.tipo = 'composicao'
               )
               SELECT * FROM ref_itens WHERE id IN (SELECT id FROM fecho)`,
              [tabela.id, d.composicaoIds],
            )).rows
          : [];
        const pares = comps.length
          ? (await c.query(`SELECT rc.composicao_id, rc.insumo_id, rc.coeficiente FROM ref_composicao_insumos rc WHERE rc.composicao_id = ANY($1::uuid[])`, [comps.map((x) => x.id)])).rows
          : [];
        const idsInsumo = [...new Set([...d.insumoIds, ...pares.map((p) => p.insumo_id)])];
        const insumos = idsInsumo.length ? (await c.query(`SELECT * FROM ref_itens WHERE tabela_id = $1 AND tipo = 'insumo' AND id = ANY($2::uuid[])`, [tabela.id, idsInsumo])).rows : [];

        // A composição SINAPI não traz a classe do insumo (mão de obra, material, equipamento): ela está na tabela de insumos da mesma referência.
        const classeInsumo = new Map<string, string>();
        if (tabela.fonte === 'sinapi') {
          const classes = await c.query(
            `SELECT r.codigo, r.grupo FROM ref_itens r JOIN ref_tabelas t ON t.id = r.tabela_id
              WHERE t.empresa_id = $1 AND t.fonte = 'sinapi' AND t.id <> $2 AND t.uf IS NOT DISTINCT FROM $3
                AND t.mes_referencia IS NOT DISTINCT FROM $4 AND t.desonerado = $5 AND r.tipo = 'insumo' AND coalesce(r.grupo, '') <> ''`,
            [tabela.empresa_id, tabela.id, tabela.uf, tabela.mes_referencia, tabela.desonerado],
          );
          for (const k of classes.rows) classeInsumo.set(k.codigo as string, k.grupo as string);
        }

        const copia = async (linhas: Record<string, any>[], tipo: 'insumo' | 'composicao') => {
          let novos = 0;
          for (const x of linhas) {
            const grupo = (x.grupo || (tipo === 'insumo' ? classeInsumo.get(x.codigo) : null)) ?? null;
            const r = await c.query(
              `INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, grupo, preco_centavos, origem_tabela_id, origem_fonte, origem_versao, preco_referencia_centavos, regra_custo)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (obra_id, tipo, codigo) DO NOTHING RETURNING id`,
              [obra.id, tipo, x.codigo, x.descricao, x.unidade, grupo, tipo === 'insumo' ? x.preco_centavos : null, tabela.id, tabela.fonte, versao, tipo === 'insumo' ? x.preco_centavos : null, tipo === 'composicao' && regraSinapi ? 'sinapi' : 'exata'],
            );
            novos += r.rowCount ?? 0;
            if (tipo === 'insumo' && r.rowCount) await c.query('INSERT INTO obra_insumo_unidades (obra_item_id, unidade, fator) SELECT $1, unidade, fator FROM ref_insumo_unidades WHERE item_id = $2', [r.rows[0].id, x.id]);
            if (tipo === 'insumo' && r.rowCount && grupoInsumo) await c.query('UPDATE obra_itens SET grupo_insumo_id = $2 WHERE id = $1', [r.rows[0].id, grupoInsumo]);
            x.novo = (r.rowCount ?? 0) > 0;
          }
          return novos;
        };
        const novosInsumos = await copia(insumos, 'insumo');
        const novasComps = await copia(comps, 'composicao');
        // Liga cada composição nova aos seus insumos da obra.
        const mapa = new Map<string, string>();
        const existentes = (await c.query(`SELECT id, tipo, codigo FROM obra_itens WHERE obra_id = $1`, [obra.id])).rows;
        for (const e of existentes) mapa.set(`${e.tipo}:${e.codigo}`, e.id);
        const idDoRef = new Map<string, string>();
        for (const x of [...insumos, ...comps]) idDoRef.set(x.id, mapa.get(`${x.tipo}:${x.codigo}`)!);
        for (const comp of comps.filter((x) => x.novo)) {
          for (const p of pares.filter((q) => q.composicao_id === comp.id)) {
            const insumoObra = idDoRef.get(p.insumo_id);
            if (!insumoObra) continue;
            await c.query(
              `INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
              [idDoRef.get(comp.id), insumoObra, p.coeficiente],
            );
          }
          // Estrutura direta (insumos e serviços auxiliares com o coeficiente exato): é ela que dá o custo da Caixa na obra.
          if (regraSinapi) {
            const est = (await c.query('SELECT item_id, coeficiente FROM ref_composicao_estrutura WHERE composicao_id = $1', [comp.id])).rows;
            for (const e of est) {
              const itemObra = idDoRef.get(e.item_id);
              if (!itemObra) continue;
              await c.query(
                `INSERT INTO obra_composicao_estrutura (composicao_id, item_id, coeficiente) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
                [idDoRef.get(comp.id), itemObra, e.coeficiente],
              );
            }
          }
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'importar', entidade: 'obras', entidadeId: obra.id, depois: { tabela: tabela.nome, insumos: novosInsumos, composicoes: novasComps } });
        return { importados: { insumos: novosInsumos, composicoes: novasComps }, jaExistiam: insumos.length + comps.length - novosInsumos - novasComps };
      });
    });

    /** Editar na obra não altera a tabela de referência. Guarda o preço original e marca o item como editado. */
    const corpoPatchObrasItens = z
    .object({
      descricao: z.string().trim().min(2).max(300).optional(),
      unidade: z.string().trim().min(1).max(20).optional(),
      preco: z.union([z.number(), z.string()]).optional(),
      unidadesCompra: z.array(esquemaUnidadeCompra).max(10).optional(),
      /** Grupo do cadastro (só insumos). Trocar o grupo não marca o item como editado. */
      grupoInsumoId: z.string().regex(UUID).nullable().optional(),
    });
    app.patch<{ Params: { id: string; itemId: string } }>('/obras/:id/itens/:itemId',{ schema: { body: corpoPatchObrasItens } }, async (req) => {
      const d = corpoPatchObrasItens
        .parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const i = (await c.query('SELECT * FROM obra_itens WHERE id = $1 AND obra_id = $2', [req.params.itemId, obra.id])).rows[0];
        if (!i) throw naoEncontrado('Item');
        const preco = d.preco !== undefined && i.tipo === 'insumo' ? precoCentavos(d.preco) : i.preco_centavos;
        if (i.tipo === 'insumo' && d.preco !== undefined && preco === null) throw new ErroHttp(400, 'Informe um preço válido para o insumo.');
        const precoMudou = i.tipo === 'insumo' && d.preco !== undefined && preco !== Number(i.preco_centavos);
        const camposMudaram = (d.descricao !== undefined && d.descricao !== i.descricao) || (d.unidade !== undefined && d.unidade !== i.unidade) || precoMudou;
        if (camposMudaram) await c.query('UPDATE obra_itens SET descricao = $2, unidade = $3, preco_centavos = $4, editado = true WHERE id = $1', [i.id, d.descricao ?? i.descricao, d.unidade ?? i.unidade, preco]);
        // Unidades de compra do insumo da obra: substituem as anteriores quando informadas (não mexem na tabela de referência).
        let unidadesMudaram = false;
        if (i.tipo === 'insumo' && d.unidadesCompra !== undefined) {
          const novas = unidadesValidas(d.unidadesCompra, d.unidade ?? i.unidade);
          const atuais = (await c.query('SELECT unidade, fator FROM obra_insumo_unidades WHERE obra_item_id = $1', [i.id])).rows;
          const chave = (lista: { unidade: string; fator: number | string }[]) => lista.map((u) => `${String(u.unidade).toLowerCase()}|${Number(u.fator)}`).sort().join(';');
          unidadesMudaram = chave(novas) !== chave(atuais);
          if (unidadesMudaram) {
            await c.query('DELETE FROM obra_insumo_unidades WHERE obra_item_id = $1', [i.id]);
            for (const u of novas) await c.query('INSERT INTO obra_insumo_unidades (obra_item_id, unidade, fator) VALUES ($1,$2,$3)', [i.id, u.unidade, u.fator]);
          }
        }
        let grupoMudou = false;
        if (d.grupoInsumoId !== undefined) {
          if (i.tipo !== 'insumo') throw new ErroHttp(400, 'O grupo do cadastro vale só para insumos.');
          if (d.grupoInsumoId && !(await c.query('SELECT 1 FROM insumo_grupos WHERE id = $1 AND empresa_id = $2', [d.grupoInsumoId, empresaId])).rowCount) {
            throw new ErroHttp(400, 'Escolha um grupo de insumos cadastrado nesta empresa.');
          }
          grupoMudou = (d.grupoInsumoId || null) !== (i.grupo_insumo_id || null);
          if (grupoMudou) await c.query('UPDATE obra_itens SET grupo_insumo_id = $2 WHERE id = $1', [i.id, d.grupoInsumoId || null]);
        }
        if (!camposMudaram && !unidadesMudaram && !grupoMudou) return;
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'obra_itens', entidadeId: i.id, depois: d });
      });
      return { ok: true };
    });

    /** Substitui os insumos e coeficientes de uma composição da obra. */
    const corpoPutObrasItensComposicao = z.object({ componentes: z.array(z.object({ insumoId: z.string().regex(UUID), coeficiente: z.number().min(0) })) });
    app.put<{ Params: { id: string; itemId: string } }>('/obras/:id/itens/:itemId/composicao', { schema: { body: corpoPutObrasItensComposicao } }, async (req) => {
      const d = corpoPutObrasItensComposicao.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const i = (await c.query('SELECT * FROM obra_itens WHERE id = $1 AND obra_id = $2', [req.params.itemId, obra.id])).rows[0];
        if (!i || i.tipo !== 'composicao') throw naoEncontrado('Serviço');
        const insumos = d.componentes.length
          ? (await c.query(`SELECT id FROM obra_itens WHERE obra_id = $1 AND tipo = 'insumo' AND id = ANY($2::uuid[])`, [obra.id, d.componentes.map((k) => k.insumoId)])).rowCount
          : 0;
        if (insumos !== new Set(d.componentes.map((k) => k.insumoId)).size) throw new ErroHttp(400, 'Algum insumo não está nesta obra.');
        await c.query('DELETE FROM obra_composicao_insumos WHERE composicao_id = $1', [i.id]);
        for (const k of d.componentes) {
          await c.query(`INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1,$2,$3)`, [i.id, k.insumoId, k.coeficiente]);
        }
        // Composição editada na obra deixa de seguir a estrutura da tabela: o custo passa a ser a soma exata dos componentes.
        await c.query('DELETE FROM obra_composicao_estrutura WHERE composicao_id = $1', [i.id]);
        await c.query(`UPDATE obra_itens SET editado = true, regra_custo = 'exata' WHERE id = $1`, [i.id]);
      });
      return { ok: true };
    });

    /**
     * Cria uma cópia editável de um serviço da obra ("copia") ou edita o próprio serviço ("edicao").
     * A composição é gravada na tabela própria escolhida pelo operador; tabelas SINAPI nunca são alteradas.
     * Preço informado para um insumo vale para a obra e para a tabela própria.
     */
    const corpoPostObrasServicosSalvar = z
    .object({
      modo: z.enum(['copia', 'edicao']),
      itemId: z.string().regex(UUID),
      tabelaId: z.string().regex(UUID, 'Escolha a tabela própria onde o serviço será salvo.'),
      codigo: z.string().trim().max(40).optional().default(''),
      descricao: z.string().trim().min(2, 'Dê um nome ao serviço.').max(300),
      unidade: z.string().trim().min(1, 'Informe a unidade.').max(20),
      componentes: z
        .array(z.object({ insumoId: z.string().regex(UUID), coeficiente: z.number().positive('O coeficiente precisa ser maior que zero.'), precoUnitario: z.union([z.number(), z.string()]).nullable().optional() }))
        .min(1, 'O serviço precisa de pelo menos um insumo.'),
    });
    app.post<{ Params: { id: string } }>('/obras/:id/servicos/salvar', { schema: { body: corpoPostObrasServicosSalvar } }, async (req) => {
      const d = corpoPostObrasServicosSalvar
        .parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const tabela = await tabelaDaEmpresa(c, empresaId, d.tabelaId);
        if (tabela.fonte !== 'proprio') throw new ErroHttp(409, 'Copie ou edite serviços só numa tabela própria. As tabelas SINAPI não são alteradas.');
        const origem = (await c.query(`SELECT * FROM obra_itens WHERE id = $1 AND obra_id = $2 AND tipo = 'composicao'`, [d.itemId, obra.id])).rows[0];
        if (!origem) throw naoEncontrado('Serviço');

        // Serviço que entra na tabela própria recebe o próximo código dela, exceto quando já é um serviço dessa tabela.
        const jaNaTabela = origem.origem_tabela_id === tabela.id;
        const codigo = d.modo === 'edicao' && jaNaTabela ? (origem.codigo as string) : await proximoCodigoServico(c, tabela.id, obra.id);

        const ids = d.componentes.map((k) => k.insumoId);
        if (new Set(ids).size !== ids.length) throw new ErroHttp(400, 'Um insumo aparece mais de uma vez no serviço.');
        // Componentes: insumos da obra e serviços (composições) já salvos nesta mesma tabela própria.
        const itens = (await c.query(`SELECT * FROM obra_itens WHERE obra_id = $1 AND id = ANY($2::uuid[])`, [obra.id, ids])).rows;
        if (itens.length !== ids.length) throw new ErroHttp(400, 'Algum insumo ou serviço não está nesta obra.');
        for (const x of itens) {
          if (x.tipo !== 'composicao') continue;
          if (d.modo === 'edicao' && x.id === origem.id) throw new ErroHttp(400, 'Um serviço não pode entrar na própria composição.');
          if (x.origem_tabela_id !== tabela.id) throw new ErroHttp(400, `Salve o serviço ${x.codigo} ${x.descricao} nesta tabela própria antes de incluí-lo em outro serviço.`);
          // Ciclo: o serviço incluído não pode, direta ou indiretamente, usar o serviço que está sendo editado.
          if (d.modo === 'edicao' && (await c.query(
            `WITH RECURSIVE arvore AS (
               SELECT insumo_id FROM obra_composicao_insumos WHERE composicao_id = $1
               UNION SELECT ci.insumo_id FROM obra_composicao_insumos ci JOIN arvore a ON ci.composicao_id = a.insumo_id)
             SELECT 1 FROM arvore WHERE insumo_id = $2 LIMIT 1`, [x.id, origem.id])).rowCount)
            throw new ErroHttp(400, `O serviço ${x.codigo} já usa este serviço. Isso criaria um ciclo na composição.`);
        }
        const insumos = itens.filter((x) => x.tipo === 'insumo');
        const porId = new Map(itens.map((x) => [x.id as string, x]));

        // Preço novo de insumo: atualiza o insumo da obra; o mesmo preço vai para a tabela própria.
        const precoFinal = new Map<string, number | null>();
        for (const k of d.componentes) {
          const ins = porId.get(k.insumoId)!;
          if (ins.tipo !== 'insumo') { precoFinal.set(ins.id, null); continue; }
          const novo = k.precoUnitario === undefined || k.precoUnitario === null ? null : precoCentavos(k.precoUnitario);
          if (k.precoUnitario !== undefined && k.precoUnitario !== null && novo === null) throw new ErroHttp(400, `Preço inválido para ${ins.descricao}.`);
          if (novo !== null && novo !== Number(ins.preco_centavos)) {
            await c.query('UPDATE obra_itens SET preco_centavos = $2, editado = true WHERE id = $1', [ins.id, novo]);
            precoFinal.set(ins.id, novo);
          } else {
            precoFinal.set(ins.id, ins.preco_centavos === null ? null : Number(ins.preco_centavos));
          }
        }

        // Serviço na obra.
        let obraItemId: string;
        if (d.modo === 'copia') {
          const r = await c.query(
            `INSERT INTO obra_itens (obra_id, tipo, codigo, descricao, unidade, grupo, preco_centavos, origem_tabela_id, origem_fonte, origem_versao, editado)
             VALUES ($1,'composicao',$2,$3,$4,$5,NULL,$6,'proprio','Própria',true) RETURNING id`,
            [obra.id, codigo, d.descricao, d.unidade, origem.grupo ?? null, tabela.id],
          );
          obraItemId = r.rows[0].id as string;
        } else {
          await c.query(
            `UPDATE obra_itens SET codigo = $5, descricao = $2, unidade = $3, origem_tabela_id = $4, origem_fonte = 'proprio', origem_versao = 'Própria', editado = true WHERE id = $1`,
            [origem.id, d.descricao, d.unidade, tabela.id, codigo],
          );
          obraItemId = origem.id as string;
        }
        await c.query('DELETE FROM obra_composicao_insumos WHERE composicao_id = $1', [obraItemId]);
        await c.query('DELETE FROM obra_composicao_estrutura WHERE composicao_id = $1', [obraItemId]);
        await c.query(`UPDATE obra_itens SET regra_custo = 'exata' WHERE id = $1`, [obraItemId]);
        for (const k of d.componentes) {
          await c.query('INSERT INTO obra_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1,$2,$3)', [obraItemId, k.insumoId, k.coeficiente]);
        }

        // Gravação na tabela própria: o serviço e os insumos usados nele, com o preço da obra.
        const comp = (
          await c.query(
            `INSERT INTO ref_itens (tabela_id, tipo, codigo, descricao, unidade, grupo) VALUES ($1,'composicao',$2,$3,$4,$5)
             ON CONFLICT (tabela_id, tipo, codigo) DO UPDATE SET descricao = EXCLUDED.descricao, unidade = EXCLUDED.unidade
             RETURNING id`,
            [tabela.id, codigo, d.descricao, d.unidade, origem.grupo ?? null],
          )
        ).rows[0].id as string;
        const idRef = new Map<string, string>();
        for (const sv of itens.filter((x) => x.tipo === 'composicao')) {
          // O serviço incluído já está nesta tabela própria, com o mesmo código.
          const r = await c.query(`SELECT id FROM ref_itens WHERE tabela_id = $1 AND tipo = 'composicao' AND codigo = $2`, [tabela.id, sv.codigo]);
          if (!r.rowCount) throw new ErroHttp(400, `Salve o serviço ${sv.codigo} nesta tabela própria antes de incluí-lo em outro serviço.`);
          idRef.set(sv.id as string, r.rows[0].id as string);
        }
        for (const ins of insumos) {
          const r = await c.query(
            `INSERT INTO ref_itens (tabela_id, tipo, codigo, descricao, unidade, grupo, preco_centavos) VALUES ($1,'insumo',$2,$3,$4,$5,$6)
             ON CONFLICT (tabela_id, tipo, codigo) DO UPDATE SET descricao = EXCLUDED.descricao, unidade = EXCLUDED.unidade, preco_centavos = EXCLUDED.preco_centavos
             RETURNING id`,
            [tabela.id, ins.codigo, ins.descricao, ins.unidade, ins.grupo ?? null, precoFinal.get(ins.id) ?? null],
          );
          idRef.set(ins.id as string, r.rows[0].id as string);
        }
        await c.query('DELETE FROM ref_composicao_insumos WHERE composicao_id = $1', [comp]);
        for (const k of d.componentes) {
          await c.query('INSERT INTO ref_composicao_insumos (composicao_id, insumo_id, coeficiente) VALUES ($1,$2,$3)', [comp, idRef.get(k.insumoId), k.coeficiente]);
        }

        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: d.modo === 'copia' ? 'criar' : 'alterar', entidade: 'obra_itens', entidadeId: obraItemId, depois: { tabela: tabela.nome, codigo, descricao: d.descricao, insumos: d.componentes.length } });
        return { id: obraItemId, codigo };
      });
      return id;
    });

    app.delete<{ Params: { id: string; itemId: string } }>('/obras/:id/itens/:itemId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        if ((await c.query('SELECT 1 FROM orcamento_itens WHERE obra_item_id = $1 UNION ALL SELECT 1 FROM indireto_itens WHERE obra_item_id = $1 LIMIT 1', [req.params.itemId])).rowCount)
          throw new ErroHttp(409, 'Este item está no orçamento. Retire-o do orçamento antes.');
        if ((await c.query('SELECT 1 FROM obra_composicao_insumos WHERE insumo_id = $1 LIMIT 1', [req.params.itemId])).rowCount)
          throw new ErroHttp(409, 'Este insumo faz parte de um serviço da obra. Retire-o do serviço antes.');
        await c.query('DELETE FROM obra_itens WHERE id = $1 AND obra_id = $2', [req.params.itemId, obra.id]);
      });
      return { ok: true };
    });

    // ---------------------------------------------------------------- EAP

    app.get<{ Params: { id: string } }>('/obras/:id/eap', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const r = await banco.query(
        `SELECT n.*, (SELECT count(*)::int FROM orcamento_itens oq WHERE oq.eap_no_id = n.id) AS itens,
                (SELECT coalesce(sum(oq.quantidade * ${precoObra('oi')}), 0) FROM orcamento_itens oq JOIN obra_itens oi ON oi.id = oq.obra_item_id WHERE oq.eap_no_id = n.id) AS subtotal
           FROM eap_nos n WHERE n.obra_id = $1 ORDER BY string_to_array(n.codigo, '.')::int[]`,
        [req.params.id],
      );
      return { nivelApropriacao: obra.nivel_apropriacao as string, nos: r.rows.map((n) => ({ id: n.id, paiId: n.pai_id, nivel: n.nivel, codigo: n.codigo, descricao: n.descricao, itens: n.itens, subtotal: reais(n.subtotal) })) };
    });

    // ---------------------------------------------------------------- orçamento

    // ---------------------------------------------------------------- planejamento (fase 2)

    /** Atividade do planejamento: sempre ligada a uma linha da EAP (planilha) desta obra, de qualquer nível. */
    async function validarLinhaPlanejamento(c: Cliente, obra: Record<string, any>, eapNoId: string | null | undefined) {
      if (!eapNoId) throw new ErroHttp(400, 'Escolha a linha da EAP da atividade.');
      if (!(await c.query('SELECT 1 FROM eap_nos WHERE id = $1 AND obra_id = $2', [eapNoId, obra.id])).rowCount) throw naoEncontrado('Linha da EAP');
    }

    /** Atividade no nível de apropriação (usada pelas necessidades de insumo). */
    async function validarNoDaAtividade(c: Cliente, obra: Record<string, any>, eapNoId: string | null) {
      if (obra.nivel_apropriacao === 'obra') {
        if (eapNoId) throw new ErroHttp(400, 'Esta obra planeja no nível da obra, sem nó da EAP.');
        return;
      }
      if (!eapNoId) throw new ErroHttp(400, `Escolha o nó da EAP no nível ${obra.nivel_apropriacao}.`);
      const no = (await c.query('SELECT nivel FROM eap_nos WHERE id = $1 AND obra_id = $2', [eapNoId, obra.id])).rows[0];
      if (!no) throw naoEncontrado('Nó da EAP');
      if (no.nivel !== obra.nivel_apropriacao) throw new ErroHttp(400, `O planejamento usa o nível ${obra.nivel_apropriacao}; este nó é ${no.nivel}.`);
    }

    const dataIso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

    // Canteiro de obra: centrais, serviços de cada central e boletins de produção planejados pela engenharia.
    // O mestre de obra só consulta (acessoPermitido barra as demais operações); o engenheiro da obra associa e gera os boletins.
    const centralDe = (t: string): TipoCentral => {
      if (!(CENTRAIS as readonly string[]).includes(t)) throw naoEncontrado('Central');
      return t as TipoCentral;
    };
    const hoje = () => new Date().toISOString().slice(0, 10);
    const esquemaCentral = z.object({
      periodicidadeDias: z.number().int().min(1).max(90).optional(),
      servicos: z.array(z.string().uuid()).max(2000).optional(),
    });
    const esquemaBoletim = z.object({ inicio: dataSchema.optional(), fim: dataSchema.optional() });

    /** Cria o quadro Obra e as quatro centrais, se ainda não existirem. */
    async function garantirCentrais(c: Cliente, obraId: string) {
      for (const tipo of CENTRAIS) await c.query('INSERT INTO canteiro_centrais (obra_id, tipo) VALUES ($1, $2) ON CONFLICT DO NOTHING', [obraId, tipo]);
    }

    /** Serviços da obra (folhas da EAP) com a central em que estão e as etapas e subetapas acima de cada um. */
    async function folhasDoCanteiro(c: Cliente, obraId: string) {
      const r = await c.query(
        `SELECT n.id, n.codigo, n.descricao, cs.tipo AS central,
                EXISTS (SELECT 1 FROM canteiro_servicos o WHERE o.eap_no_id = n.id AND o.tipo = 'obra') AS na_obra
           FROM eap_nos n LEFT JOIN canteiro_servicos cs ON cs.eap_no_id = n.id AND cs.tipo <> 'obra'
          WHERE n.obra_id = $1 AND NOT EXISTS (SELECT 1 FROM eap_nos f WHERE f.pai_id = n.id)`,
        [obraId],
      );
      const nos = new Map((await c.query('SELECT id, pai_id, codigo, descricao FROM eap_nos WHERE obra_id = $1', [obraId])).rows.map((n) => [n.id as string, n]));
      const acima = (id: string) => {
        const grupos: { eapNoId: string; codigo: string; descricao: string }[] = [];
        for (let n = nos.get(nos.get(id)?.pai_id); n; n = nos.get(n.pai_id)) grupos.unshift({ eapNoId: n.id, codigo: n.codigo, descricao: n.descricao });
        return grupos;
      };
      return r.rows
        .map((f) => ({ eapNoId: f.id as string, codigo: f.codigo as string, descricao: f.descricao as string, central: (f.central ?? null) as string | null, naObra: !!f.na_obra, grupos: acima(f.id) }))
        .sort((x, y) => compararCodigo(x.codigo, y.codigo));
    }

    /** Atividade que programa o serviço: a dele ou a da etapa ou subetapa mais próxima acima (apropriação por etapa). */
    function atividadeDoServico<T>(f: { eapNoId: string; grupos: { eapNoId: string }[] }, porNo: Map<string, T>): T | undefined {
      for (const id of [f.eapNoId, ...f.grupos.map((g) => g.eapNoId).reverse()]) if (porNo.has(id)) return porNo.get(id);
      return undefined;
    }

    const estaNo = (f: { central: string | null; naObra: boolean }, tipo: string) => (tipo === 'obra' ? f.naObra : f.central === tipo);

    /** Grava a central de um serviço (sai da central em que estava). A Obra é marcada à parte. */
    const SQL_NA_CENTRAL = "INSERT INTO canteiro_servicos (eap_no_id, obra_id, tipo) VALUES ($1, $2, $3) ON CONFLICT (eap_no_id) WHERE tipo <> 'obra' DO UPDATE SET tipo = EXCLUDED.tipo";
    const SQL_NA_OBRA = "INSERT INTO canteiro_servicos (eap_no_id, obra_id, tipo) VALUES ($1, $2, 'obra') ON CONFLICT (eap_no_id, tipo) DO NOTHING";

    /** Boletins gerados para cada central da obra, em ordem. */
    async function boletinsDaObra(c: Cliente, obraId: string, tipo?: string) {
      const r = await c.query(
        `SELECT id, tipo, numero, inicio, fim, criado_em FROM canteiro_boletins WHERE obra_id = $1 AND ($2::text IS NULL OR tipo = $2) ORDER BY tipo, numero`,
        [obraId, tipo ?? null],
      );
      return r.rows.map((b) => ({ id: b.id as string, tipo: b.tipo as string, numero: Number(b.numero), inicio: dataIso(b.inicio), fim: dataIso(b.fim), criadoEm: new Date(b.criado_em).toISOString() }));
    }

    // ---------------------------------------------------------------- canteiro vertical (obra com movimentação vertical)

    /** Obra de canteiro vertical da empresa. Obra horizontal responde 409: o tipo é escolhido no cadastro da obra. */
    async function obraVerticalDaEmpresa(c: Cliente, empresaId: string, id: string) {
      const obra = await obraDaEmpresa(c, empresaId, id);
      if (obra.tipo_canteiro !== 'vertical') throw new ErroHttp(409, 'Esta obra é de canteiro horizontal. Mude o tipo do canteiro da obra para vertical.');
      return obra;
    }
    async function pavimentoDaObra(c: Cliente, obraId: string, pavimentoId: string) {
      const p = (await c.query('SELECT id, nome FROM canteiro_pavimentos WHERE id = $1 AND obra_id = $2', [pavimentoId, obraId])).rows[0];
      if (!p) throw naoEncontrado('Pavimento');
      return p;
    }
    const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
    const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
    const esquemaPavimento = z.object({
      nome: z.string().trim().min(1, 'Dê um nome ao pavimento.').max(60),
      ordem: z.number().int().min(0).max(999).optional(),
    });
    const esquemaCicloLaje = z.object({
      etapas: z
        .array(z.object({ etapa: z.enum(ETAPAS_CICLO, { errorMap: () => ({ message: 'Escolha uma etapa do ciclo.' }) }), inicio: z.string().regex(DATA_ISO), fim: z.string().regex(DATA_ISO) }))
        .max(ETAPAS_CICLO.length),
    });
    const esquemaAgendaVertical = z.object({
      pavimentoId: z.string().uuid('Escolha o pavimento.'),
      equipamento: z.enum(EQUIPAMENTOS_VERTICAIS, { errorMap: () => ({ message: 'Escolha o guincho ou a grua.' }) }),
      data: z.string().regex(DATA_ISO, 'Informe a data.'),
      inicio: z.string().regex(HORA, 'Use o horário no formato HH:MM.'),
      fim: z.string().regex(HORA, 'Use o horário no formato HH:MM.'),
      descricao: z.string().trim().max(200).default(''),
    });
    const esquemaConcretagem = z.object({
      pavimentoId: z.string().uuid('Escolha o pavimento.'),
      data: z.string().regex(DATA_ISO, 'Informe a data.'),
      volumeM3: z.number().positive('O volume precisa ser maior que zero.').max(9999),
      fck: z.string().trim().max(20).default(''),
      nota: z.string().trim().max(300).default(''),
    });

    /** Pavimentos com o ciclo de cada laje e o concreto lançado, mais as médias da obra. */
    app.get<{ Params: { id: string } }>('/obras/:id/canteiro/vertical/pavimentos', async (req) => {
      const obra = await obraVerticalDaEmpresa(banco, empresaDo(req), req.params.id);
      const pavs = (await banco.query('SELECT id, ordem, nome FROM canteiro_pavimentos WHERE obra_id = $1 ORDER BY ordem, nome', [obra.id])).rows;
      const etapas = (await banco.query('SELECT pavimento_id, etapa, inicio, fim FROM canteiro_ciclo_etapas WHERE obra_id = $1', [obra.id])).rows;
      const concretos = (await banco.query('SELECT pavimento_id, volume_m3 FROM canteiro_concretagens WHERE obra_id = $1', [obra.id])).rows;
      const pavimentos = pavs.map((p) => {
        const ciclo = resumirCiclo(
          etapas.filter((e) => e.pavimento_id === p.id).map((e) => ({ etapa: e.etapa as EtapaCiclo, inicio: dataIso(e.inicio), fim: dataIso(e.fim) })),
        );
        const concretadoM3 = totalConcreto(concretos.filter((c) => c.pavimento_id === p.id).map((c) => Number(c.volume_m3)));
        return { id: p.id as string, ordem: Number(p.ordem), nome: p.nome as string, ciclo, concretadoM3 };
      });
      const ciclos = pavimentos.map((p) => p.ciclo.diasCiclo).filter((d): d is number => d !== null);
      return {
        pavimentos,
        mediaDiasCiclo: ciclos.length ? Math.round((ciclos.reduce((a, b) => a + b, 0) / ciclos.length) * 10) / 10 : null,
        concretadoTotalM3: totalConcreto(pavimentos.map((p) => p.concretadoM3)),
      };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/canteiro/vertical/pavimentos', { schema: { body: esquemaPavimento } }, async (req, reply) => {
      const d = esquemaPavimento.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraVerticalDaEmpresa(c, empresaId, req.params.id);
        if ((await c.query('SELECT 1 FROM canteiro_pavimentos WHERE obra_id = $1 AND nome = $2', [obra.id, d.nome])).rowCount)
          throw new ErroHttp(409, 'Já existe um pavimento com esse nome nesta obra.');
        const ordem = d.ordem ?? Number((await c.query('SELECT coalesce(max(ordem), -1) + 1 AS n FROM canteiro_pavimentos WHERE obra_id = $1', [obra.id])).rows[0].n);
        const nova = await c.query('INSERT INTO canteiro_pavimentos (obra_id, ordem, nome) VALUES ($1, $2, $3) RETURNING id', [obra.id, ordem, d.nome]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'canteiro_pavimentos', entidadeId: nova.rows[0].id, depois: { obra: obra.id, nome: d.nome, ordem } });
        return nova.rows[0].id as string;
      });
      reply.code(201);
      return { id };
    });

    /** Apaga o pavimento e, com ele, a agenda, o ciclo e as concretagens dele. */
    app.delete<{ Params: { id: string; pid: string } }>('/obras/:id/canteiro/vertical/pavimentos/:pid', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraVerticalDaEmpresa(c, empresaId, req.params.id);
        const p = await pavimentoDaObra(c, obra.id, req.params.pid);
        await c.query('DELETE FROM canteiro_pavimentos WHERE id = $1', [p.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'canteiro_pavimentos', entidadeId: p.id, antes: { nome: p.nome } });
      });
      return { ok: true };
    });

    /** Grava o ciclo da laje (substitui as etapas do pavimento). Etapa sem data fica fora do ciclo. */
    app.put<{ Params: { id: string; pid: string } }>('/obras/:id/canteiro/vertical/pavimentos/:pid/ciclo', { schema: { body: esquemaCicloLaje } }, async (req) => {
      const d = esquemaCicloLaje.parse(req.body);
      const empresaId = empresaDo(req);
      for (const e of d.etapas) if (e.fim < e.inicio) throw new ErroHttp(400, `Na etapa ${e.etapa}, o fim é antes do início.`);
      if (new Set(d.etapas.map((e) => e.etapa)).size !== d.etapas.length) throw new ErroHttp(400, 'Cada etapa aparece uma vez só no ciclo.');
      await emTransacao(banco, async (c) => {
        const obra = await obraVerticalDaEmpresa(c, empresaId, req.params.id);
        const p = await pavimentoDaObra(c, obra.id, req.params.pid);
        await c.query('DELETE FROM canteiro_ciclo_etapas WHERE pavimento_id = $1', [p.id]);
        for (const e of d.etapas)
          await c.query('INSERT INTO canteiro_ciclo_etapas (obra_id, pavimento_id, etapa, inicio, fim) VALUES ($1, $2, $3, $4, $5)', [obra.id, p.id, e.etapa, e.inicio, e.fim]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'canteiro_ciclo', entidadeId: p.id, depois: { etapas: d.etapas.length } });
      });
      return { ok: true };
    });

    /** Agenda do guincho e da grua. Com inicio e fim (AAAA-MM-DD), só o período pedido. */
    app.get<{ Params: { id: string }; Querystring: { inicio?: string; fim?: string } }>('/obras/:id/canteiro/vertical/agenda', async (req) => {
      const obra = await obraVerticalDaEmpresa(banco, empresaDo(req), req.params.id);
      const inicio = DATA_ISO.test(req.query.inicio ?? '') ? req.query.inicio! : null;
      const fim = DATA_ISO.test(req.query.fim ?? '') ? req.query.fim! : null;
      const r = await banco.query(
        `SELECT a.id, a.pavimento_id, p.nome AS pavimento, a.equipamento, a.data, a.inicio, a.fim, a.descricao
           FROM canteiro_agenda_vertical a JOIN canteiro_pavimentos p ON p.id = a.pavimento_id
          WHERE a.obra_id = $1 AND ($2::date IS NULL OR a.data >= $2::date) AND ($3::date IS NULL OR a.data <= $3::date)
          ORDER BY a.data, a.inicio, a.equipamento LIMIT 1000`,
        [obra.id, inicio, fim],
      );
      return {
        agenda: r.rows.map((a) => ({
          id: a.id as string,
          pavimentoId: a.pavimento_id as string,
          pavimento: a.pavimento as string,
          equipamento: a.equipamento as string,
          data: dataIso(a.data),
          inicio: String(a.inicio).slice(0, 5),
          fim: String(a.fim).slice(0, 5),
          descricao: a.descricao as string,
        })),
      };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/canteiro/vertical/agenda', { schema: { body: esquemaAgendaVertical } }, async (req, reply) => {
      const d = esquemaAgendaVertical.parse(req.body);
      if (d.fim <= d.inicio) throw new ErroHttp(400, 'O horário de fim precisa ser depois do início.');
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraVerticalDaEmpresa(c, empresaId, req.params.id);
        await pavimentoDaObra(c, obra.id, d.pavimentoId);
        const existentes = (
          await c.query(
            `SELECT id, equipamento, to_char(data, 'YYYY-MM-DD') AS data, to_char(inicio, 'HH24:MI') AS inicio, to_char(fim, 'HH24:MI') AS fim
               FROM canteiro_agenda_vertical WHERE obra_id = $1 AND equipamento = $2 AND data = $3`,
            [obra.id, d.equipamento, d.data],
          )
        ).rows;
        const conflito = conflitoAgenda({ equipamento: d.equipamento, data: d.data, inicio: d.inicio, fim: d.fim }, existentes);
        if (conflito) throw new ErroHttp(409, `O ${d.equipamento === 'grua' ? 'a grua' : 'o guincho'} já está reservado de ${conflito.inicio} a ${conflito.fim} nesse dia.`);
        const nova = await c.query(
          `INSERT INTO canteiro_agenda_vertical (obra_id, pavimento_id, equipamento, data, inicio, fim, descricao, criado_por)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [obra.id, d.pavimentoId, d.equipamento, d.data, d.inicio, d.fim, d.descricao, req.usuario!.id],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'canteiro_agenda_vertical', entidadeId: nova.rows[0].id, depois: { equipamento: d.equipamento, data: d.data, inicio: d.inicio, fim: d.fim } });
        return nova.rows[0].id as string;
      });
      reply.code(201);
      return { id };
    });

    app.delete<{ Params: { id: string; aid: string } }>('/obras/:id/canteiro/vertical/agenda/:aid', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraVerticalDaEmpresa(c, empresaId, req.params.id);
        const r = await c.query('DELETE FROM canteiro_agenda_vertical WHERE id = $1 AND obra_id = $2 RETURNING equipamento, data', [req.params.aid, obra.id]);
        if (!r.rowCount) throw naoEncontrado('Agendamento');
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'canteiro_agenda_vertical', entidadeId: req.params.aid, antes: { equipamento: r.rows[0].equipamento, data: dataIso(r.rows[0].data) } });
      });
      return { ok: true };
    });

    /** Concretagens lançadas, da mais recente para a mais antiga. Com pavimentoId, só as desse andar. */
    app.get<{ Params: { id: string }; Querystring: { pavimentoId?: string } }>('/obras/:id/canteiro/vertical/concretagens', async (req) => {
      const obra = await obraVerticalDaEmpresa(banco, empresaDo(req), req.params.id);
      const pav = req.query.pavimentoId && z.string().uuid().safeParse(req.query.pavimentoId).success ? req.query.pavimentoId : null;
      const r = await banco.query(
        `SELECT c.id, c.pavimento_id, p.nome AS pavimento, c.data, c.volume_m3, c.fck, c.nota
           FROM canteiro_concretagens c JOIN canteiro_pavimentos p ON p.id = c.pavimento_id
          WHERE c.obra_id = $1 AND ($2::uuid IS NULL OR c.pavimento_id = $2::uuid)
          ORDER BY c.data DESC, c.criado_em DESC LIMIT 500`,
        [obra.id, pav],
      );
      return {
        concretagens: r.rows.map((c) => ({
          id: c.id as string,
          pavimentoId: c.pavimento_id as string,
          pavimento: c.pavimento as string,
          data: dataIso(c.data),
          volumeM3: Number(c.volume_m3),
          fck: c.fck as string,
          nota: c.nota as string,
        })),
      };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/canteiro/vertical/concretagens', { schema: { body: esquemaConcretagem } }, async (req, reply) => {
      const d = esquemaConcretagem.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraVerticalDaEmpresa(c, empresaId, req.params.id);
        await pavimentoDaObra(c, obra.id, d.pavimentoId);
        const nova = await c.query(
          `INSERT INTO canteiro_concretagens (obra_id, pavimento_id, data, volume_m3, fck, nota, criado_por)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [obra.id, d.pavimentoId, d.data, d.volumeM3, d.fck, d.nota, req.usuario!.id],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'canteiro_concretagens', entidadeId: nova.rows[0].id, depois: { pavimento: d.pavimentoId, data: d.data, volumeM3: d.volumeM3 } });
        return nova.rows[0].id as string;
      });
      reply.code(201);
      return { id };
    });

    app.delete<{ Params: { id: string; cid: string } }>('/obras/:id/canteiro/vertical/concretagens/:cid', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraVerticalDaEmpresa(c, empresaId, req.params.id);
        const r = await c.query('DELETE FROM canteiro_concretagens WHERE id = $1 AND obra_id = $2 RETURNING data, volume_m3', [req.params.cid, obra.id]);
        if (!r.rowCount) throw naoEncontrado('Concretagem');
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'canteiro_concretagens', entidadeId: req.params.cid, antes: { data: dataIso(r.rows[0].data), volumeM3: Number(r.rows[0].volume_m3) } });
      });
      return { ok: true };
    });

    // ---------------------------------------------------------------- kanban das centrais (frentes e OS)

    function centralValida(tipo: string): TipoCentral {
      if (!(CENTRAIS as readonly string[]).includes(tipo)) throw naoEncontrado('Central');
      return tipo as TipoCentral;
    }
    /** Uma frente por serviço da central, criada na primeira leitura. Nada é apagado: frente com OS fica no histórico. */
    async function sincronizarFrentes(c: Cliente, obraId: string, tipo: TipoCentral) {
      await c.query(
        `INSERT INTO canteiro_frentes (obra_id, central, eap_no_id, ordem)
         SELECT cs.obra_id, cs.tipo, cs.eap_no_id,
                coalesce((SELECT max(f.ordem) FROM canteiro_frentes f WHERE f.obra_id = $1 AND f.central = $2), 0) + row_number() OVER (ORDER BY n.codigo)
           FROM canteiro_servicos cs JOIN eap_nos n ON n.id = cs.eap_no_id
          WHERE cs.obra_id = $1 AND cs.tipo = $2
         ${tipo === 'obra' ? "ON CONFLICT (eap_no_id) WHERE central = 'obra' DO NOTHING" : "ON CONFLICT (eap_no_id) WHERE central <> 'obra' DO UPDATE SET central = EXCLUDED.central"}`,
        [obraId, tipo],
      );
    }
    const esquemaFrente = z.object({
      prioridade: z.enum(PRIORIDADES, { errorMap: () => ({ message: 'Escolha a prioridade: alta, média ou baixa.' }) }).optional(),
      ordem: z.number().int().min(0).max(9999).optional(),
    });
    const esquemaOrdemFrentes = z.object({ frentes: z.array(z.string().uuid()).max(500) });
    const esquemaDadosOs = {
      equipe: z.string().trim().max(300).optional(),
      quantidade: z.number().positive('A quantidade precisa ser maior que zero.').max(1e9).nullable().optional(),
      unidade: z.string().trim().max(20).optional(),
      prazo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Informe o prazo no formato AAAA-MM-DD.').nullable().optional(),
      justificativa: z.string().trim().max(500).optional(),
    };
    const esquemaNovaOs = z.object({ ...esquemaDadosOs, contratoItemId: z.string().uuid().nullable().optional() });
    const esquemaStatusOs = z.object({
      status: z.enum(STATUS_OS, { errorMap: () => ({ message: 'Status de OS inválido.' }) }).optional(),
      // Iniciar com predecessora pendente só avisa: o engenheiro confirma e a OS segue.
      confirmarPredecessoras: z.boolean().optional(),
      ...esquemaDadosOs,
    });

    /** Kanban da central: colunas com as frentes na ordem do planejamento. Cada frente mostra a OS mais recente. */
    app.get<{ Params: { id: string; tipo: string } }>('/obras/:id/canteiro/centrais/:tipo/kanban', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const tipo = centralValida(req.params.tipo);
      await emTransacao(banco, (c) => sincronizarFrentes(c, obra.id, tipo));
      const predecessoras = await predecessorasPorTarefa(banco, obra.id);
      const controle = await controleDasOs(banco, obra.id);
      const r = await banco.query(
        `SELECT f.id, f.eap_no_id, f.prioridade, f.ordem, n.codigo, n.descricao,
                (SELECT json_build_object('id', o.id, 'numero', o.numero, 'status', o.status, 'equipe', o.equipe, 'quantidade', o.quantidade, 'unidade', o.unidade,
                                          'prazo', to_char(o.prazo, 'YYYY-MM-DD'), 'contratoItemId', o.contrato_item_id, 'problema', o.problema, 'conclusaoInformada', o.conclusao_informada_em IS NOT NULL, 'visualizada', o.visualizada_em IS NOT NULL,
                                          'contratoNumero', (SELECT k.numero FROM contratos_itens ci JOIN contratos k ON k.id = ci.contrato_id WHERE ci.id = o.contrato_item_id))
                   FROM canteiro_os o WHERE o.frente_id = f.id ORDER BY o.criado_em DESC LIMIT 1) AS os,
                -- Sugestões para a OS: quantidade do orçamento (só com uma unidade) e a equipe do serviço.
                (SELECT CASE WHEN count(DISTINCT it.unidade) = 1 THEN json_build_object('quantidade', sum(oi.quantidade), 'unidade', min(it.unidade)) END
                   FROM orcamento_itens oi JOIN obra_itens it ON it.id = oi.obra_item_id WHERE oi.eap_no_id = f.eap_no_id) AS previsto,
                (SELECT string_agg(m.nome, ', ' ORDER BY m.nome) FROM equipes_servicos es JOIN motoristas m ON m.id = es.colaborador_id WHERE es.eap_no_id = f.eap_no_id) AS equipe_prevista
           FROM canteiro_frentes f
           JOIN canteiro_servicos cs ON cs.eap_no_id = f.eap_no_id AND cs.tipo = f.central
           JOIN eap_nos n ON n.id = f.eap_no_id
          WHERE f.obra_id = $1 AND f.central = $2
          ORDER BY f.ordem, n.codigo`,
        [obra.id, tipo],
      );
      const frentes = r.rows.map((f) => ({
        id: f.id as string,
        eapNoId: f.eap_no_id as string,
        codigo: f.codigo as string,
        descricao: f.descricao as string,
        prioridade: f.prioridade as string,
        ordem: Number(f.ordem),
        coluna: colunaDoCard(f.os),
        os: f.os
          ? {
              id: f.os.id as string,
              numero: Number(f.os.numero),
              codigo: codigoOs(Number(f.os.numero)),
              status: f.os.status as string,
              equipe: (f.os.equipe as string) ?? '',
              quantidade: f.os.quantidade === null ? null : Number(f.os.quantidade),
              unidade: (f.os.unidade as string) ?? '',
              prazo: (f.os.prazo as string | null) ?? null,
              atrasada: osAtrasada({ status: f.os.status, prazo: f.os.prazo ?? null }, hoje()),
              contratoItemId: (f.os.contratoItemId as string | null) ?? null,
              contratoNumero: f.os.contratoNumero === null ? null : Number(f.os.contratoNumero),
              aMedir: !!f.os.contratoItemId && (controle.os.get(f.os.id)?.aMedir ?? 0) > 0,
              aferido: controle.os.get(f.os.id)?.aferido ?? 0,
              materialPct: controle.os.get(f.os.id)?.materialPct ?? null,
              semMaterial: f.os.status === 'liberada' && !!controle.os.get(f.os.id) && faltaMaterial(controle.travas, controle.os.get(f.os.id)!),
              problema: (f.os.problema as string | null) ?? null,
              conclusaoInformada: !!f.os.conclusaoInformada,
              visualizada: !!f.os.visualizada,
            }
          : null,
        predecessoras: predecessoras.get(f.eap_no_id as string) ?? [],
        sugestao: {
          equipe: (f.equipe_prevista as string | null) ?? '',
          quantidade: f.previsto ? Number(f.previsto.quantidade) : null,
          unidade: (f.previsto?.unidade as string | undefined) ?? '',
        },
      }));
      return {
        colunas: COLUNAS_KANBAN.map((col) => ({ id: col, nome: NOMES_COLUNA[col], frentes: frentes.filter((x) => x.coluna === col) })),
        total: frentes.length,
        travas: controle.travas,
      };
    });

    /** Prioridade e posição de uma frente. */
    app.patch<{ Params: { id: string; tipo: string; fid: string } }>('/obras/:id/canteiro/centrais/:tipo/frentes/:fid', { schema: { body: esquemaFrente } }, async (req) => {
      const d = esquemaFrente.parse(req.body);
      const empresaId = empresaDo(req);
      const tipo = centralValida(req.params.tipo);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const f = (await c.query('SELECT id FROM canteiro_frentes WHERE id = $1 AND obra_id = $2 AND central = $3', [req.params.fid, obra.id, tipo])).rows[0];
        if (!f) throw naoEncontrado('Frente');
        await c.query('UPDATE canteiro_frentes SET prioridade = coalesce($2, prioridade), ordem = coalesce($3, ordem) WHERE id = $1', [f.id, d.prioridade ?? null, d.ordem ?? null]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'canteiro_frentes', entidadeId: f.id, depois: d });
      });
      return { ok: true };
    });

    /** Nova ordem das frentes da central (a lista é a ordem de cima para baixo). */
    app.put<{ Params: { id: string; tipo: string } }>('/obras/:id/canteiro/centrais/:tipo/kanban/ordem', { schema: { body: esquemaOrdemFrentes } }, async (req) => {
      const d = esquemaOrdemFrentes.parse(req.body);
      if (new Set(d.frentes).size !== d.frentes.length) throw new ErroHttp(400, 'Cada frente aparece uma vez só na ordem.');
      const empresaId = empresaDo(req);
      const tipo = centralValida(req.params.tipo);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const existentes = (await c.query('SELECT id FROM canteiro_frentes WHERE obra_id = $1 AND central = $2', [obra.id, tipo])).rows.map((x) => x.id as string);
        if (d.frentes.some((id) => !existentes.includes(id))) throw naoEncontrado('Frente');
        for (const [i, id] of d.frentes.entries()) await c.query('UPDATE canteiro_frentes SET ordem = $2 WHERE id = $1', [id, i]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'canteiro_frentes', entidadeId: obra.id, depois: { ordem: d.frentes.length } });
      });
      return { ok: true };
    });

    /** Libera a frente: gera a OS. A frente só tem uma OS em aberto por vez. */
    app.post<{ Params: { id: string; tipo: string; fid: string } }>('/obras/:id/canteiro/centrais/:tipo/frentes/:fid/os', { schema: { body: esquemaNovaOs } }, async (req, reply) => {
      const d = esquemaNovaOs.parse(req.body ?? {});
      const empresaId = empresaDo(req);
      const tipo = centralValida(req.params.tipo);
      const os = await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const f = (await c.query('SELECT id, eap_no_id FROM canteiro_frentes WHERE id = $1 AND obra_id = $2 AND central = $3 FOR UPDATE', [req.params.fid, obra.id, tipo])).rows[0];
        if (!f) throw naoEncontrado('Frente');
        if ((await c.query("SELECT 1 FROM canteiro_os WHERE frente_id = $1 AND status IN ('liberada', 'em_execucao')", [f.id])).rowCount)
          throw new ErroHttp(409, 'Esta frente já tem uma OS em aberto.');
        // Terceirizado: só com contrato vigente da obra para este serviço, e dentro do saldo (ou com justificativa).
        const terceiro = d.contratoItemId ? await validarTerceiro(c, empresaId, obra.id, f.eap_no_id, d.contratoItemId, d.quantidade ?? null, d.justificativa ?? '', null) : null;
        const nova = (
          await c.query(
            `INSERT INTO canteiro_os (obra_id, frente_id, numero, criado_por, equipe, quantidade, unidade, prazo, contrato_item_id, justificativa_excesso)
             VALUES ($1, $2, (SELECT coalesce(max(numero), 0) + 1 FROM canteiro_os WHERE obra_id = $1), $3, $4, $5, $6, $7, $8, $9) RETURNING id, numero`,
            [obra.id, f.id, req.usuario!.id, terceiro?.fornecedor ?? d.equipe ?? '', d.quantidade ?? null, terceiro?.unidade ?? d.unidade ?? '', d.prazo ?? null, d.contratoItemId ?? null, terceiro?.excede ? d.justificativa!.trim() : null],
          )
        ).rows[0];
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'canteiro_os', entidadeId: nova.id, depois: { frente: f.id, numero: nova.numero, ...d } });
        return { id: nova.id as string, numero: Number(nova.numero), codigo: codigoOs(Number(nova.numero)), status: 'liberada' };
      });
      reply.code(201);
      return { os };
    });

    /** Avança a OS: liberada, em execução, concluída. Cancelada ou concluída não voltam. */
    app.patch<{ Params: { id: string; tipo: string; oid: string } }>('/obras/:id/canteiro/centrais/:tipo/os/:oid', { schema: { body: esquemaStatusOs } }, async (req) => {
      const d = esquemaStatusOs.parse(req.body);
      const empresaId = empresaDo(req);
      const tipo = centralValida(req.params.tipo);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const o = (
          await c.query(
            'SELECT o.id, o.status, o.numero, o.contrato_item_id, o.quantidade, o.aferido, f.eap_no_id FROM canteiro_os o JOIN canteiro_frentes f ON f.id = o.frente_id WHERE o.id = $1 AND o.obra_id = $2 AND f.central = $3 FOR UPDATE',
            [req.params.oid, obra.id, tipo],
          )
        ).rows[0];
        if (!o) throw naoEncontrado('OS');
        if (d.status && !transicaoPermitida(o.status, d.status)) throw new ErroHttp(409, `Não dá para mudar a ${codigoOs(o.numero)} de ${o.status} para ${d.status}.`);
        // Iniciar com predecessora pendente: avisa e só segue se o engenheiro confirmar.
        if (d.status === 'em_execucao' && !d.confirmarPredecessoras) {
          const pendentes = predecessorasPendentes((await predecessorasPorTarefa(c, obra.id)).get(o.eap_no_id as string) ?? []);
          if (pendentes.length)
            throw new ErroHttp(409, `A ${codigoOs(o.numero)} tem predecessoras que ainda não terminaram: ${pendentes.map((p) => `${p.atividade} ${p.descricao}${p.codigoOs ? ` (${p.codigoOs})` : ' (sem OS)'}`).join('; ')}.`, {
              codigo: 'predecessoras_pendentes',
              predecessoras: pendentes,
            });
        }
        if (d.status === 'em_execucao') await exigirMaterialParaIniciar(c, obra.id, o.id);
        if (d.status === 'concluida' && (await travasDaObra(c, obra.id)).exigeAfericao && !(o.quantidade !== null && Number(o.aferido) >= Number(o.quantidade) - 0.0005))
          throw new ErroHttp(409, `A ${codigoOs(o.numero)} só é concluída pela aferição em campo (OS em campo).`, { codigo: 'sem_afericao' });
        if (d.quantidade != null && d.quantidade < Number(o.aferido) - 0.0005)
          throw new ErroHttp(409, `Já foram aferidos ${Number(o.aferido).toLocaleString('pt-BR')}: a quantidade da OS não pode ficar menor.`);
        const mudaDados = d.equipe !== undefined || d.quantidade !== undefined || d.unidade !== undefined || d.prazo !== undefined;
        if (mudaDados && !osAberta(o.status)) throw new ErroHttp(409, `A ${codigoOs(o.numero)} já foi encerrada: equipe, quantidade e prazo não mudam mais.`);
        const terceiro =
          o.contrato_item_id && d.quantidade !== undefined ? await validarTerceiro(c, empresaId, obra.id, o.eap_no_id, o.contrato_item_id, d.quantidade, d.justificativa ?? '', o.id) : null;
        if (o.contrato_item_id && (d.equipe !== undefined || d.unidade !== undefined)) {
          d.equipe = undefined;
          d.unidade = undefined;
        }
        if (terceiro) await c.query('UPDATE canteiro_os SET justificativa_excesso = $2 WHERE id = $1', [o.id, terceiro.excede ? d.justificativa!.trim() : null]);
        await c.query(
          `UPDATE canteiro_os SET status = coalesce($2, status), equipe = coalesce($3, equipe), unidade = coalesce($4, unidade),
                  quantidade = CASE WHEN $5 THEN $6::numeric ELSE quantidade END, prazo = CASE WHEN $7 THEN $8::date ELSE prazo END, problema = CASE WHEN $5 OR $7 THEN NULL ELSE problema END, atualizado_em = now()
            WHERE id = $1`,
          [o.id, d.status ?? null, d.equipe ?? null, d.unidade ?? null, d.quantidade !== undefined, d.quantidade ?? null, d.prazo !== undefined, d.prazo ?? null],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'canteiro_os', entidadeId: o.id, antes: { status: o.status }, depois: d });
      });
      return { ok: true };
    });

    /**
     * EAP com as OS: cada tarefa de uma central mostra as OS dela (e a frente sem OS), na cor da prioridade, com as
     * predecessoras do planejamento. Só entram os nós que têm frente e os pais deles.
     */
    app.get<{ Params: { id: string } }>('/obras/:id/canteiro/os-eap', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      for (const tipo of CENTRAIS) await emTransacao(banco, (c) => sincronizarFrentes(c, obra.id, tipo));
      const nos = (await banco.query('SELECT id, pai_id, nivel, codigo, descricao FROM eap_nos WHERE obra_id = $1', [obra.id])).rows;
      const frentes = (
        await banco.query(
          `SELECT f.id, f.eap_no_id, f.central, f.prioridade FROM canteiro_frentes f
             JOIN canteiro_servicos cs ON cs.eap_no_id = f.eap_no_id AND cs.tipo = f.central WHERE f.obra_id = $1`,
          [obra.id],
        )
      ).rows;
      const oss = (
        await banco.query(
          `SELECT o.id, o.frente_id, o.numero, o.status, o.equipe, o.quantidade, o.unidade, to_char(o.prazo, 'YYYY-MM-DD') AS prazo
             FROM canteiro_os o WHERE o.obra_id = $1 AND o.status <> 'cancelada' ORDER BY o.numero`,
          [obra.id],
        )
      ).rows;
      const predecessoras = await predecessorasPorTarefa(banco, obra.id);
      const dia = hoje();
      const porNo = new Map<string, Record<string, unknown>[]>();
      const contagem = { planejadas: 0, liberadas: 0, emExecucao: 0, concluidas: 0, atrasadas: 0 };
      // A frente da Obra vem depois da central de preparo.
      for (const f of [...frentes].sort((a, b) => Number(a.central === 'obra') - Number(b.central === 'obra'))) {
        const lista = oss
          .filter((o) => o.frente_id === f.id)
          .map((o) => ({
            id: o.id as string,
            numero: Number(o.numero),
            codigo: codigoOs(Number(o.numero)),
            status: o.status as string,
            equipe: (o.equipe as string) ?? '',
            quantidade: o.quantidade === null ? null : Number(o.quantidade),
            unidade: (o.unidade as string) ?? '',
            prazo: (o.prazo as string | null) ?? null,
            atrasada: osAtrasada({ status: o.status, prazo: o.prazo ?? null }, dia),
          }));
        if (!lista.some((o) => osAberta(o.status))) contagem.planejadas += lista.length ? 0 : 1;
        for (const o of lista) {
          if (o.status === 'liberada') contagem.liberadas++;
          else if (o.status === 'em_execucao') contagem.emExecucao++;
          else if (o.status === 'concluida') contagem.concluidas++;
          if (o.atrasada) contagem.atrasadas++;
        }
        const anterior = porNo.get(f.eap_no_id as string) ?? [];
        porNo.set(f.eap_no_id as string, [...anterior, {
          id: f.id as string,
          central: f.central as string,
          centralNome: NOMES_CENTRAL[f.central as TipoCentral] ?? (f.central as string),
          prioridade: f.prioridade as string,
          os: lista,
          predecessoras: predecessoras.get(f.eap_no_id as string) ?? [],
        }]);
      }
      const pais = new Map<string, string | null>(nos.map((n) => [n.id as string, (n.pai_id as string | null) ?? null]));
      const mantidos = new Set<string>();
      for (const id of porNo.keys()) for (let atual: string | null = id; atual && !mantidos.has(atual); atual = pais.get(atual) ?? null) mantidos.add(atual);
      return {
        resumo: contagem,
        nos: nos
          .filter((n) => mantidos.has(n.id as string))
          .sort((a, b) => compararCodigo(a.codigo as string, b.codigo as string))
          .map((n) => ({ id: n.id as string, paiId: (n.pai_id as string | null) ?? null, nivel: n.nivel as string, codigo: n.codigo as string, descricao: n.descricao as string, frentes: porNo.get(n.id as string) ?? [] })),
      };
    });

    // ---------------------------------------------------------------- destino, terceirizados, relatório e análise

    /** Itens de contratos vigentes da obra que cobrem o serviço (o próprio nó da EAP ou um acima dele), com o saldo para OS. */
    async function contratosDoServico(c: Cliente, empresaId: string, obraId: string, eapNoId: string, excetoOs: string | null) {
      const r = await c.query(
        `WITH RECURSIVE acima AS (SELECT id, pai_id FROM eap_nos WHERE id = $3 UNION ALL SELECT n.id, n.pai_id FROM eap_nos n JOIN acima a ON n.id = a.pai_id)
         SELECT ci.id, ci.descricao, ci.unidade, ci.quantidade, k.numero, coalesce(f.nome_fantasia, f.razao_social) AS fornecedor,
                coalesce((SELECT sum(o.quantidade) FROM canteiro_os o WHERE o.contrato_item_id = ci.id AND o.status <> 'cancelada' AND ($4::uuid IS NULL OR o.id <> $4)), 0) AS em_os,
                coalesce((SELECT sum(mi.quantidade) FROM medicoes_itens mi JOIN medicoes m ON m.id = mi.medicao_id WHERE mi.contrato_item_id = ci.id AND m.status = 'aprovada'), 0) AS medido
           FROM contratos_itens ci JOIN contratos k ON k.id = ci.contrato_id JOIN fornecedores f ON f.id = k.fornecedor_id
          WHERE k.empresa_id = $1 AND k.obra_id = $2 AND k.status = 'vigente' AND ci.indireto_no_id IS NULL AND ci.eap_no_id IN (SELECT id FROM acima)
            -- Contrato só de material e/ou equipamento não executa serviço; a OS que já usa o item continua válida.
            AND (coalesce(k.escopo, '') NOT IN ('mat', 'eq', 'mat_eq') OR EXISTS (SELECT 1 FROM canteiro_os x WHERE x.id = $4 AND x.contrato_item_id = ci.id))
          ORDER BY k.numero, ci.ordem`,
        [empresaId, obraId, eapNoId, excetoOs],
      );
      return r.rows.map((x) => ({
        contratoItemId: x.id as string, contratoNumero: Number(x.numero), fornecedor: x.fornecedor as string, descricao: x.descricao as string, unidade: x.unidade as string,
        contratado: Number(x.quantidade), emOs: Number(x.em_os), medido: Number(x.medido), saldo: Math.round((Number(x.quantidade) - Number(x.em_os)) * 1000) / 1000,
      }));
    }

    async function validarTerceiro(c: Cliente, empresaId: string, obraId: string, eapNoId: string, contratoItemId: string, quantidade: number | null, justificativa: string, excetoOs: string | null) {
      // Trava o item do contrato para duas OS não consumirem o mesmo saldo.
      await c.query('SELECT id FROM contratos_itens WHERE id = $1 FOR UPDATE', [contratoItemId]);
      const item = (await contratosDoServico(c, empresaId, obraId, eapNoId, excetoOs)).find((x) => x.contratoItemId === contratoItemId);
      if (!item) throw new ErroHttp(400, 'Este terceirizado não tem contrato vigente desta obra para o serviço.');
      if (!quantidade) throw new ErroHttp(400, 'Informe a quantidade da OS do terceirizado.');
      const excede = quantidade > item.saldo + 0.0005;
      if (excede && justificativa.trim().length < 5)
        throw new ErroHttp(400, `A quantidade passa do saldo do contrato ${item.contratoNumero} (${item.saldo.toLocaleString('pt-BR')} ${item.unidade}). Escreva a justificativa para emitir mesmo assim.`, { codigo: 'acima_do_saldo' });
      return { ...item, excede };
    }

    app.get<{ Params: { id: string; tipo: string; fid: string } }>('/obras/:id/canteiro/centrais/:tipo/frentes/:fid/contratos', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const tipo = centralValida(req.params.tipo);
      const f = (await banco.query('SELECT eap_no_id FROM canteiro_frentes WHERE id = $1 AND obra_id = $2 AND central = $3', [req.params.fid, obra.id, tipo])).rows[0];
      if (!f) throw naoEncontrado('Frente');
      return { contratos: await contratosDoServico(banco, empresaId, obra.id, f.eap_no_id, null) };
    });

    const esquemaDestinos = z.object({
      destinos: z.array(z.object({ eapNoId: z.string().uuid(), central: z.enum(['argamassa', 'carpintaria', 'armacao', 'almoxarifado']).nullable(), obra: z.boolean() })).min(1).max(2000),
    });

    /** Destino definido no planejamento (ou confirmado da sugestão da IA): o cartão já aparece em Planejada no canteiro. */
    app.put<{ Params: { id: string } }>('/obras/:id/canteiro/destinos', { bodyLimit: LIMITE_CORPO, schema: { body: esquemaDestinos } }, async (req) => {
      const { destinos } = esquemaDestinos.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await garantirCentrais(c, obra.id);
        const folhas = new Set((await folhasDoCanteiro(c, obra.id)).map((f) => f.eapNoId));
        if (destinos.some((d) => !folhas.has(d.eapNoId))) throw new ErroHttp(400, 'Escolha só serviços da EAP desta obra.');
        for (const d of destinos) {
          if (d.central) await c.query(SQL_NA_CENTRAL, [d.eapNoId, obra.id, d.central]);
          else await c.query("DELETE FROM canteiro_servicos WHERE eap_no_id = $1 AND tipo <> 'obra'", [d.eapNoId]);
          if (d.obra) await c.query(SQL_NA_OBRA, [d.eapNoId, obra.id]);
          else await c.query("DELETE FROM canteiro_servicos WHERE eap_no_id = $1 AND tipo = 'obra'", [d.eapNoId]);
        }
        for (const tipo of CENTRAIS) await sincronizarFrentes(c, obra.id, tipo);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'canteiro_destinos', entidadeId: obra.id, depois: { servicos: destinos.length } });
      });
      return { ok: true };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/canteiro/destinos/sugerir-ia', { config: LIMITE_IA }, async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      if (!iaDisponivel()) throw new ErroHttp(503, 'A IA não está configurada. Escolha o destino manualmente.');
      const comAtividade = new Map((await banco.query('SELECT eap_no_id FROM obra_atividades WHERE obra_id = $1', [obra.id])).rows.map((a) => [a.eap_no_id as string, true]));
      const pendentes = (await folhasDoCanteiro(banco, obra.id)).filter((f) => atividadeDoServico(f, comAtividade) && !f.central && !f.naObra);
      const lote = pendentes.slice(0, 150);
      if (!lote.length) return { sugestoes: [], restantes: 0 };
      try {
        const r = await sugerirDestinosIa(lote.map((f, i) => ({ n: i + 1, servico: f.descricao.slice(0, 200), etapa: f.grupos.map((g) => g.descricao).join(' / ') })));
        return {
          sugestoes: r.filter((s) => lote[s.n - 1] && (s.central || s.obra)).map((s) => ({ eapNoId: lote[s.n - 1].eapNoId, central: s.central, obra: s.obra, motivo: s.motivo.slice(0, 160) })),
          restantes: pendentes.length - lote.length,
        };
      } catch (e) {
        if (e instanceof ErroIa) throw new ErroHttp(502, e.message);
        throw e;
      }
    });

    /** Todas as OS da obra, para o relatório. */
    async function osDaObra(c: Cliente, obraId: string) {
      const controle = await controleDasOs(c, obraId);
      const r = await c.query(
        `SELECT o.id, o.numero, o.status, o.equipe, o.quantidade, o.unidade, to_char(o.prazo, 'YYYY-MM-DD') AS prazo, to_char(o.criado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS emissao,
                o.contrato_item_id, o.problema, o.conclusao_informada_em, o.visualizada_em, o.justificativa_excesso, f.central, f.eap_no_id, f.prioridade, n.codigo, n.descricao, k.numero AS contrato_numero, k.id AS contrato_id
           FROM canteiro_os o JOIN canteiro_frentes f ON f.id = o.frente_id JOIN eap_nos n ON n.id = f.eap_no_id
           LEFT JOIN contratos_itens ci ON ci.id = o.contrato_item_id LEFT JOIN contratos k ON k.id = ci.contrato_id
          WHERE o.obra_id = $1 ORDER BY o.numero`,
        [obraId],
      );
      const dia = hoje();
      return r.rows.map((o) => ({
        ...(() => {
          const k = controle.os.get(o.id);
          return {
            aferido: k?.aferido ?? 0, medido: k?.medido ?? 0, materialPct: k?.materialPct ?? null,
            materialDoPrestador: !!k?.materialDoPrestador, liberacaoMaterial: k?.liberacaoMaterial ?? null,
            semMaterial: o.status === 'liberada' && !!k && faltaMaterial(controle.travas, k),
            aMedir: !!o.contrato_item_id && (k?.aMedir ?? 0) > 0,
            medida: !!k && k.medido > 0 && k.aMedir <= 0 && o.status === 'concluida',
          };
        })(),
        id: o.id as string, numero: Number(o.numero), codigo: codigoOs(Number(o.numero)), status: o.status as string,
        destino: o.central as string, destinoNome: NOMES_CENTRAL[o.central as TipoCentral], eapNoId: o.eap_no_id as string, eapCodigo: o.codigo as string, servico: o.descricao as string,
        prioridade: o.prioridade as string, executor: (o.equipe as string) ?? '', terceirizado: !!o.contrato_item_id,
        contratoNumero: o.contrato_numero === null ? null : Number(o.contrato_numero), contratoId: (o.contrato_id as string | null) ?? null,
        quantidade: o.quantidade === null ? null : Number(o.quantidade), unidade: (o.unidade as string) ?? '', emissao: o.emissao as string, prazo: (o.prazo as string | null) ?? null,
        atrasada: osAtrasada({ status: o.status, prazo: o.prazo ?? null }, dia),
        justificativa: (o.justificativa_excesso as string | null) ?? null,
        problema: (o.problema as string | null) ?? null, conclusaoInformada: !!o.conclusao_informada_em, visualizada: !!o.visualizada_em,
      }));
    }

    app.get<{ Params: { id: string } }>('/obras/:id/canteiro/relatorio-os', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      return { obra: { id: obra.id as string, codigo: obra.codigo as string, nome: obra.nome as string }, os: await osDaObra(banco, obra.id), travas: await travasDaObra(banco, obra.id) };
    });

    // ---------------------------------------------------------------- OS em campo: o mestre e o engenheiro de obra iniciam, aferem e devolvem

    const EM_CAMPO = ['dono', 'gestor', 'engenheiro_obra', 'mestre_obra'];

    /** OS abertas (e concluídas ainda sem aferição) das obras da pessoa. */
    app.get('/campo/os', async (req) => {
      const empresaId = empresaDo(req);
      const permitidas = await obrasPermitidas(banco, empresaId, req.usuario);
      const obras = (
        await banco.query(
          `SELECT b.id, b.codigo, b.nome FROM obras b
            WHERE b.empresa_id = $1 AND b.ativo AND ($2::uuid[] IS NULL OR b.id = ANY($2)) AND EXISTS (SELECT 1 FROM canteiro_os o WHERE o.obra_id = b.id AND o.status <> 'cancelada')
            ORDER BY b.codigo`,
          [empresaId, permitidas],
        )
      ).rows;
      const lista = [];
      for (const obra of obras) {
        const { travas, os } = await controleDasOs(banco, obra.id);
        const predecessoras = await predecessorasPorTarefa(banco, obra.id);
        const conferem = travas.exigeAfericao || travas.medeSoAferido;
        for (const o of await osDaObra(banco, obra.id)) {
          const k = os.get(o.id);
          if (!k) continue;
          const falta = o.quantidade === null ? o.status !== 'concluida' : o.aferido < o.quantidade - 0.0005;
          if (o.status === 'concluida' && !(conferem && falta)) continue;
          lista.push({
            ...o,
            obraId: obra.id as string,
            obra: `${obra.codigo} · ${obra.nome}`,
            minimoPct: travas.minimoPct,
            exigeMaterial: travas.exigeMaterial,
            aAferir: o.status !== 'liberada' && falta,
            predecessorasPendentes: o.status === 'liberada' ? predecessorasPendentes(predecessoras.get(o.eapNoId) ?? []).map((p) => p.descricao) : [],
          });
        }
      }
      return { os: lista, podeLiberar: temPerfil(req, 'dono', 'gestor', 'engenheiro_obra') };
    });

    type OsEmCampo = { id: string; numero: number; status: string; quantidade: string | null; aferido: string; unidade: string; eap_no_id: string; obraId: string };
    /** Trava a OS da obra, confere o perfil e registra a auditoria do que mudou. */
    async function naOsEmCampo(req: FastifyRequest, perfis: string[], fn: (c: Cliente, o: OsEmCampo) => Promise<Record<string, unknown>>) {
      if (!temPerfil(req, ...perfis)) throw semPermissao();
      const { id, oid } = req.params as { id: string; oid: string };
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, id);
        const o = (
          await c.query(
            'SELECT o.id, o.numero, o.status, o.quantidade, o.aferido, o.unidade, f.eap_no_id FROM canteiro_os o JOIN canteiro_frentes f ON f.id = o.frente_id WHERE o.id::text = $1 AND o.obra_id = $2 FOR UPDATE OF o',
            [oid, obra.id],
          )
        ).rows[0];
        if (!o) throw naoEncontrado('OS');
        const depois = await fn(c, { ...o, numero: Number(o.numero), obraId: obra.id as string });
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'canteiro_os', entidadeId: o.id, antes: { status: o.status, aferido: Number(o.aferido) }, depois });
      });
      return { ok: true };
    }

    const esquemaIniciarCampo = z.object({ confirmarPredecessoras: z.boolean().optional() });
    app.post('/obras/:id/campo/os/:oid/iniciar', { schema: { body: esquemaIniciarCampo } }, async (req) => {
      const d = esquemaIniciarCampo.parse(req.body ?? {});
      return naOsEmCampo(req, EM_CAMPO, async (c, o) => {
        if (o.status !== 'liberada') throw new ErroHttp(409, `A ${codigoOs(o.numero)} não está aguardando início.`);
        if (!d.confirmarPredecessoras) {
          const pendentes = predecessorasPendentes((await predecessorasPorTarefa(c, o.obraId)).get(o.eap_no_id) ?? []);
          if (pendentes.length) throw new ErroHttp(409, `Há serviços anteriores que ainda não terminaram: ${pendentes.map((p) => p.descricao).join('; ')}.`, { codigo: 'predecessoras_pendentes' });
        }
        await exigirMaterialParaIniciar(c, o.obraId, o.id);
        await c.query("UPDATE canteiro_os SET status = 'em_execucao', problema = NULL, atualizado_em = now() WHERE id = $1", [o.id]);
        return { status: 'em_execucao' };
      });
    });

    // quantidade = total executado até hoje (não o do dia).
    const esquemaAferir = z.object({ quantidade: z.number().min(0).max(1e9).optional(), concluir: z.boolean().optional() });
    app.post('/obras/:id/campo/os/:oid/aferir', { schema: { body: esquemaAferir } }, async (req) => {
      const d = esquemaAferir.parse(req.body ?? {});
      return naOsEmCampo(req, EM_CAMPO, async (c, o) => {
        if (o.status !== 'em_execucao' && o.status !== 'concluida') throw new ErroHttp(409, `A ${codigoOs(o.numero)} ainda não está em execução.`);
        const total = o.quantidade === null ? null : Number(o.quantidade);
        const antes = Number(o.aferido);
        const nova = d.quantidade ?? (d.concluir ? (total ?? antes) : undefined);
        if (nova === undefined) throw new ErroHttp(400, 'Informe a quantidade executada até hoje.');
        if (total === null && !d.concluir) throw new ErroHttp(400, 'Esta OS não tem quantidade: confirme a conclusão.');
        if (total !== null && nova > total + 0.0005) throw new ErroHttp(400, `A OS é de ${total.toLocaleString('pt-BR')} ${o.unidade}: não dá para aferir mais que isso.`);
        if (nova < antes - 0.0005) throw new ErroHttp(400, `Já foram aferidos ${antes.toLocaleString('pt-BR')} ${o.unidade}: informe o total executado até hoje.`);
        const concluida = o.status === 'concluida' || !!d.concluir || (total !== null && nova >= total - 0.0005);
        await c.query(
          `UPDATE canteiro_os SET aferido = $2, aferido_em = now(), aferido_por = $3, status = $4, problema = NULL,
                  conclusao_informada_em = CASE WHEN $4 = 'concluida' THEN conclusao_informada_em END, atualizado_em = now() WHERE id = $1`,
          [o.id, nova, req.usuario!.id, concluida ? 'concluida' : 'em_execucao'],
        );
        return { aferido: nova, status: concluida ? 'concluida' : 'em_execucao' };
      });
    });

    const esquemaDevolver = z.object({ motivo: z.string().trim().min(3, 'Diga o que precisa ser refeito.').max(400) });
    app.post('/obras/:id/campo/os/:oid/devolver', { schema: { body: esquemaDevolver } }, async (req) => {
      const d = esquemaDevolver.parse(req.body);
      return naOsEmCampo(req, EM_CAMPO, async (c, o) => {
        if (o.status !== 'em_execucao') throw new ErroHttp(409, `Só dá para devolver OS em execução.`);
        await c.query('UPDATE canteiro_os SET problema = $2, conclusao_informada_em = NULL, atualizado_em = now() WHERE id = $1', [o.id, `Devolvida: ${d.motivo}`]);
        return { devolvida: d.motivo };
      });
    });

    /** Exceção: iniciar sem o material mínimo. O mestre pede; quem libera é a engenharia ou a gestão. */
    const esquemaLiberar = z.object({ justificativa: z.string().trim().min(5, 'Escreva a justificativa.').max(500) });
    app.post('/obras/:id/campo/os/:oid/liberar-material', { schema: { body: esquemaLiberar } }, async (req) => {
      const d = esquemaLiberar.parse(req.body);
      return naOsEmCampo(req, ['dono', 'gestor', 'engenheiro_obra'], async (c, o) => {
        if (o.status !== 'liberada') throw new ErroHttp(409, `A ${codigoOs(o.numero)} já foi iniciada ou encerrada.`);
        await c.query('UPDATE canteiro_os SET liberacao_material = $2, atualizado_em = now() WHERE id = $1', [o.id, d.justificativa]);
        return { liberacaoMaterial: d.justificativa };
      });
    });

    /** Dados do fluxo (planejamento, destinos, OS e subida vertical) e os avisos calculados sobre eles. */
    async function fluxoDaObra(c: Cliente, obra: { id: string; tipo_canteiro?: string | null }) {
      const ativs = (await c.query('SELECT id, numero, descricao, descricao_resumida, eap_no_id, inicio, duracao_dias, predecessora_id FROM obra_atividades WHERE obra_id = $1 ORDER BY numero', [obra.id])).rows;
      const datas = calcularDatas(ativs.map((a) => ({ id: a.id as string, inicio: dataIso(a.inicio), duracaoDias: Number(a.duracao_dias), predecessoraId: (a.predecessora_id ?? null) as string | null })));
      const folhas = await folhasDoCanteiro(c, obra.id);
      const porNo = new Map(ativs.filter((a) => a.eap_no_id).map((a) => [a.eap_no_id as string, a]));
      const servicosDa = new Map<string, typeof folhas>();
      const atividadeDoNo = new Map<string, number>();
      for (const f of folhas) {
        const a = atividadeDoServico(f, porNo);
        if (!a) continue;
        servicosDa.set(a.id, [...(servicosDa.get(a.id) ?? []), f]);
        atividadeDoNo.set(f.eapNoId, Number(a.numero));
      }
      // Uma linha por atividade e por central: etapa programada inteira pode passar por mais de uma central.
      const tarefas = ativs.flatMap((a) => {
        const servicos = servicosDa.get(a.id);
        if (!servicos) return [];
        const centrais = [...new Set(servicos.flatMap((f) => (f.central ? [f.central] : [])))];
        return (centrais.length ? centrais : [null]).map((central) => ({
          atividade: Number(a.numero), descricao: (a.descricao_resumida ?? a.descricao) as string, inicio: datas.get(a.id)!.inicio, fim: datas.get(a.id)!.fim,
          predecessora: a.predecessora_id ? Number(ativs.find((x) => x.id === a.predecessora_id)?.numero ?? 0) || null : null,
          central, naObra: servicos.some((f) => f.naObra),
        }));
      });
      const os = (await osDaObra(c, obra.id)).filter((o) => o.status !== 'cancelada').map((o) => ({ codigo: o.codigo, atividade: atividadeDoNo.get(o.eapNoId) ?? null, descricao: o.servico, destino: o.destino, status: o.status, prazo: o.prazo, executor: o.executor }));
      const vertical = obra.tipo_canteiro === 'vertical';
      const ciclo = vertical
        ? (await c.query("SELECT p.nome AS pavimento, p.ordem, e.etapa, to_char(e.inicio, 'YYYY-MM-DD') AS inicio, to_char(e.fim, 'YYYY-MM-DD') AS fim FROM canteiro_ciclo_etapas e JOIN canteiro_pavimentos p ON p.id = e.pavimento_id WHERE e.obra_id = $1 ORDER BY p.ordem, e.inicio", [obra.id])).rows
        : [];
      const agenda = vertical
        ? (await c.query("SELECT a.equipamento, to_char(a.data, 'YYYY-MM-DD') AS data, to_char(a.inicio, 'HH24:MI') AS inicio, to_char(a.fim, 'HH24:MI') AS fim, p.nome AS pavimento FROM canteiro_agenda_vertical a JOIN canteiro_pavimentos p ON p.id = a.pavimento_id WHERE a.obra_id = $1 AND a.data >= current_date - 1 ORDER BY a.data, a.inicio LIMIT 300", [obra.id])).rows
        : [];
      const dados = { tarefas, os, ciclo: ciclo.map((x) => ({ ...x, ordem: Number(x.ordem) })), agenda, vertical, hoje: hoje() };
      return { dados, avisos: analisarCanteiro(dados) };
    }

    /** Panorama do canteiro de todas as obras, para o painel do gestor. */
    app.get('/canteiro/panorama', async (req) => {
      const empresaId = empresaDo(req);
      const r = await banco.query('SELECT recursos_contratados FROM empresas WHERE id = $1', [empresaId]);
      if (!recursosEfetivos(r.rows[0]?.recursos_contratados).includes('centrais')) return { os: [], avisos: [], planejadas: 0 };
      const obras = (
        await banco.query('SELECT * FROM obras o WHERE empresa_id = $1 AND EXISTS (SELECT 1 FROM canteiro_servicos s WHERE s.obra_id = o.id) ORDER BY codigo LIMIT 60', [empresaId])
      ).rows;
      const planejadas = (
        await banco.query(
          `SELECT count(*)::int AS n FROM canteiro_servicos s JOIN obras b ON b.id = s.obra_id AND b.empresa_id = $1
            WHERE NOT EXISTS (SELECT 1 FROM canteiro_frentes f JOIN canteiro_os o ON o.frente_id = f.id WHERE f.eap_no_id = s.eap_no_id AND f.central = s.tipo AND o.status <> 'cancelada')`,
          [empresaId],
        )
      ).rows[0].n as number;
      const os: Record<string, unknown>[] = [];
      const avisos: Record<string, unknown>[] = [];
      const limite = somarDias(hoje(), -120);
      for (const obra of obras) {
        const rotulo = { obraId: obra.id as string, obra: `${obra.codigo} · ${obra.nome}` };
        for (const o of await osDaObra(banco, obra.id)) {
          if (o.status === 'cancelada' || (o.status === 'concluida' && !o.aMedir && o.emissao < limite)) continue;
          os.push({ ...o, ...rotulo });
        }
        for (const a of (await fluxoDaObra(banco, obra)).avisos) avisos.push({ ...a, ...rotulo });
      }
      const peso = { perigo: 0, aviso: 1, info: 2 };
      avisos.sort((a, b) => peso[a.gravidade as keyof typeof peso] - peso[b.gravidade as keyof typeof peso]);
      return { os, avisos: avisos.slice(0, 30), planejadas };
    });

    app.get<{ Params: { id: string } }>('/obras/:id/canteiro/analise', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      return { avisos: (await fluxoDaObra(banco, obra)).avisos, ia: iaDisponivel() };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/canteiro/analise/ia', { config: LIMITE_IA }, async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      if (!iaDisponivel()) throw new ErroHttp(503, 'A IA não está configurada. Veja os avisos calculados pelo sistema.');
      const fluxo = await fluxoDaObra(banco, obra);
      if (!fluxo.dados.tarefas.length) throw new ErroHttp(400, 'Lance o planejamento da obra antes de pedir a análise.');
      try {
        // Só o que ainda não terminou: é o que pode gerar conflito.
        return { analise: await analisarFluxoIa({ ...fluxo.dados, tarefas: fluxo.dados.tarefas.filter((t) => t.fim >= fluxo.dados.hoje).slice(0, 250), avisos: fluxo.avisos }) };
      } catch (e) {
        if (e instanceof ErroIa) throw new ErroHttp(502, e.message);
        throw e;
      }
    });

    app.get<{ Params: { id: string } }>('/obras/:id/canteiro', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      await garantirCentrais(banco, obra.id);
      const centrais = (await banco.query('SELECT tipo, periodicidade_dias FROM canteiro_centrais WHERE obra_id = $1', [obra.id])).rows;
      const folhas = await folhasDoCanteiro(banco, obra.id);
      const boletins = await boletinsDaObra(banco, obra.id);
      const inicioObra = obra.data_inicio ? dataIso(obra.data_inicio) : null;
      return {
        obra: { id: obra.id as string, codigo: obra.codigo as string, nome: obra.nome as string, inicio: inicioObra, tipoCanteiro: (obra.tipo_canteiro as string) ?? 'horizontal' },
        centrais: CENTRAIS.map((tipo) => {
          const cfg = centrais.find((x) => x.tipo === tipo);
          const periodicidadeDias = Number(cfg?.periodicidade_dias ?? PERIODICIDADE_PADRAO);
          const bs = boletins.filter((b) => b.tipo === tipo);
          const ultimo = bs.at(-1) ?? null;
          return {
            tipo, nome: NOMES_CENTRAL[tipo], periodicidadeDias,
            servicos: folhas.filter((f) => estaNo(f, tipo)).length,
            boletins: bs.length,
            ultimoBoletim: ultimo ? { numero: ultimo.numero, inicio: ultimo.inicio, fim: ultimo.fim } : null,
            proximoPeriodo: proximoPeriodo({ ultimoFim: ultimo?.fim ?? null, inicioObra, hoje: hoje(), periodicidadeDias }),
          };
        }),
        folhas,
      };
    });

    app.get<{ Params: { id: string; tipo: string } }>('/obras/:id/canteiro/centrais/:tipo', async (req) => {
      const tipo = centralDe(req.params.tipo);
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      await garantirCentrais(banco, obra.id);
      const cfg = (await banco.query('SELECT periodicidade_dias FROM canteiro_centrais WHERE obra_id = $1 AND tipo = $2', [obra.id, tipo])).rows[0];
      const servicos = (await folhasDoCanteiro(banco, obra.id)).filter((f) => estaNo(f, tipo));
      return { tipo, nome: NOMES_CENTRAL[tipo], periodicidadeDias: Number(cfg.periodicidade_dias), servicos, boletins: await boletinsDaObra(banco, obra.id, tipo) };
    });

    /** Periodicidade e serviços da central. A lista de serviços substitui a anterior; um serviço sai da central em que estava. */
    app.put<{ Params: { id: string; tipo: string } }>('/obras/:id/canteiro/centrais/:tipo', { bodyLimit: LIMITE_CORPO, schema: { body: esquemaCentral } }, async (req) => {
      const tipo = centralDe(req.params.tipo);
      const d = esquemaCentral.parse(req.body);
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      await emTransacao(banco, async (c) => {
        await garantirCentrais(c, obra.id);
        if (d.periodicidadeDias !== undefined) {
          await c.query('UPDATE canteiro_centrais SET periodicidade_dias = $3, atualizado_em = now() WHERE obra_id = $1 AND tipo = $2', [obra.id, tipo, d.periodicidadeDias]);
        }
        if (d.servicos) {
          const unicos = [...new Set(d.servicos)];
          if (unicos.length) {
            const ok = await c.query('SELECT count(*)::int AS n FROM eap_nos WHERE id = ANY($1::uuid[]) AND obra_id = $2', [unicos, obra.id]);
            if (Number(ok.rows[0].n) !== unicos.length) throw new ErroHttp(400, 'Escolha só serviços da EAP desta obra.');
          }
          await c.query('DELETE FROM canteiro_servicos WHERE obra_id = $1 AND tipo = $2', [obra.id, tipo]);
          for (const eapNoId of unicos) {
            if (tipo === 'obra') await c.query(SQL_NA_OBRA, [eapNoId, obra.id]);
            else await c.query(SQL_NA_CENTRAL, [eapNoId, obra.id, tipo]);
          }
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'canteiro_central', entidadeId: obra.id, depois: { tipo, periodicidadeDias: d.periodicidadeDias, servicos: d.servicos?.length } });
      });
      return { ok: true };
    });

    /**
     * Gera o boletim da central para o próximo período (ou para o período informado). O previsto vem do planejamento
     * e o realizado das medições físicas do acompanhamento; os dois são gravados no boletim.
     */
    app.post<{ Params: { id: string; tipo: string } }>('/obras/:id/canteiro/centrais/:tipo/boletins', { bodyLimit: LIMITE_CORPO, schema: { body: esquemaBoletim } }, async (req) => {
      const tipo = centralDe(req.params.tipo);
      const d = esquemaBoletim.parse(req.body ?? {});
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      await garantirCentrais(banco, obra.id);
      const cfg = (await banco.query('SELECT periodicidade_dias FROM canteiro_centrais WHERE obra_id = $1 AND tipo = $2', [obra.id, tipo])).rows[0];
      const servicos = (await folhasDoCanteiro(banco, obra.id)).filter((f) => estaNo(f, tipo)).map((f) => f.eapNoId);
      if (!servicos.length) throw new ErroHttp(400, 'Associe ao menos um serviço a esta central antes de gerar o boletim.');
      const anteriores = await boletinsDaObra(banco, obra.id, tipo);
      const ultimoFim = anteriores.at(-1)?.fim ?? null;
      const padrao = proximoPeriodo({ ultimoFim, inicioObra: obra.data_inicio ? dataIso(obra.data_inicio) : null, hoje: hoje(), periodicidadeDias: Number(cfg.periodicidade_dias) });
      const inicio = d.inicio ?? padrao.inicio;
      const fim = d.fim ?? somarDias(inicio, Number(cfg.periodicidade_dias) - 1);
      if (fim < inicio) throw new ErroHttp(400, 'A data final do período é anterior à inicial.');
      if (ultimoFim && inicio <= ultimoFim) throw new ErroHttp(400, `O período se sobrepõe ao boletim anterior (até ${ultimoFim}).`);

      const ativs = (await banco.query('SELECT id, eap_no_id, inicio, duracao_dias, predecessora_id FROM obra_atividades WHERE obra_id = $1', [obra.id])).rows;
      const datas = calcularDatas(ativs.map((a) => ({ id: a.id as string, inicio: dataIso(a.inicio), duracaoDias: Number(a.duracao_dias), predecessoraId: (a.predecessora_id ?? null) as string | null })));
      const atividades = ativs.map((a) => ({ eapNoId: (a.eap_no_id ?? null) as string | null, inicio: datas.get(a.id)!.inicio, fim: datas.get(a.id)!.fim }));
      const medicoes = new Map<string, Medicao>();
      for (const m of (await banco.query('SELECT m.data, i.eap_no_id, i.percentual FROM obra_medicoes m JOIN obra_medicao_itens i ON i.medicao_id = m.id WHERE m.obra_id = $1', [obra.id])).rows) {
        const data = dataIso(m.data);
        const med = medicoes.get(data) ?? { data, itens: new Map<string, number>() };
        med.itens.set(m.eap_no_id as string, Number(m.percentual));
        medicoes.set(data, med);
      }
      const itens = montarItensBoletim({ servicos, atividades, medicoes: [...medicoes.values()], inicio, fim });

      const boletim = await emTransacao(banco, async (c) => {
        const n = await c.query('SELECT coalesce(max(numero), 0) + 1 AS n FROM canteiro_boletins WHERE obra_id = $1 AND tipo = $2', [obra.id, tipo]);
        const criado = (await c.query(
          'INSERT INTO canteiro_boletins (obra_id, tipo, numero, inicio, fim, criado_por) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, numero',
          [obra.id, tipo, Number(n.rows[0].n), inicio, fim, req.usuario!.id],
        )).rows[0];
        for (const it of itens) {
          await c.query('INSERT INTO canteiro_boletim_itens (boletim_id, eap_no_id, previsto_pct, realizado_pct) VALUES ($1, $2, $3, $4)', [criado.id, it.eapNoId, it.previstoPct, it.realizadoPct]);
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'canteiro_boletim', entidadeId: criado.id, depois: { tipo, numero: criado.numero, inicio, fim, servicos: itens.length } });
        return { id: criado.id as string, numero: Number(criado.numero) };
      });
      return { boletim: { ...boletim, tipo, inicio, fim } };
    });

    app.get<{ Params: { id: string; bId: string } }>('/obras/:id/canteiro/boletins/:bId', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const b = (await banco.query(
        'SELECT b.*, u.nome AS criado_por_nome FROM canteiro_boletins b LEFT JOIN usuarios u ON u.id = b.criado_por WHERE b.id = $1 AND b.obra_id = $2',
        [req.params.bId, obra.id],
      )).rows[0];
      if (!b) throw naoEncontrado('Boletim');
      const r = await banco.query(
        `SELECT i.eap_no_id, i.previsto_pct, i.realizado_pct, n.codigo, n.descricao
           FROM canteiro_boletim_itens i JOIN eap_nos n ON n.id = i.eap_no_id WHERE i.boletim_id = $1`,
        [b.id],
      );
      const itens = r.rows
        .map((i) => {
          const previsto = Number(i.previsto_pct);
          const realizado = Number(i.realizado_pct);
          return { eapNoId: i.eap_no_id as string, codigo: i.codigo as string, descricao: i.descricao as string, previstoPct: previsto, realizadoPct: realizado, diferencaPct: Math.round((realizado - previsto) * 100) / 100 };
        })
        .sort((x, y) => compararCodigo(x.codigo, y.codigo));
      return {
        boletim: {
          id: b.id as string, tipo: b.tipo as string, nome: NOMES_CENTRAL[centralDe(b.tipo as string)], numero: Number(b.numero), inicio: dataIso(b.inicio), fim: dataIso(b.fim),
          criadoEm: new Date(b.criado_em).toISOString(), criadoPor: (b.criado_por_nome ?? null) as string | null,
        },
        obra: { id: obra.id as string, codigo: obra.codigo as string, nome: obra.nome as string },
        itens,
      };
    });

    /** Exclui o boletim. Só o último de cada central, para a numeração e os períodos seguirem em sequência. */
    app.delete<{ Params: { id: string; bId: string } }>('/obras/:id/canteiro/boletins/:bId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const b = (await c.query('SELECT id, tipo, numero, inicio, fim FROM canteiro_boletins WHERE id = $1 AND obra_id = $2 FOR UPDATE', [req.params.bId, obra.id])).rows[0];
        if (!b) throw naoEncontrado('Boletim');
        const ultimo = (await c.query('SELECT max(numero) AS n FROM canteiro_boletins WHERE obra_id = $1 AND tipo = $2', [obra.id, b.tipo])).rows[0];
        if (Number(ultimo.n) !== Number(b.numero)) throw new ErroHttp(400, `Só o último boletim da central pode ser excluído (hoje o nº ${ultimo.n}).`);
        await c.query('DELETE FROM canteiro_boletins WHERE id = $1', [b.id]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'canteiro_boletim', entidadeId: b.id, antes: { tipo: b.tipo, numero: Number(b.numero), inicio: dataIso(b.inicio), fim: dataIso(b.fim) } });
      });
      return { ok: true };
    });

    app.get<{ Params: { id: string } }>('/obras/:id/planejamento', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const r = await banco.query(
        `SELECT a.*, n.codigo AS eap_codigo, n.descricao AS eap_descricao, p.numero AS predecessora_numero
           FROM obra_atividades a LEFT JOIN eap_nos n ON n.id = a.eap_no_id LEFT JOIN obra_atividades p ON p.id = a.predecessora_id
          WHERE a.obra_id = $1 ORDER BY a.ordem, a.criado_em`,
        [req.params.id],
      );
      const nosObra = (await banco.query('SELECT id, pai_id FROM eap_nos WHERE obra_id = $1', [req.params.id])).rows.map((n) => ({ id: n.id as string, paiId: (n.pai_id ?? null) as string | null }));
      const datas = datasComResumos(
        calcularDatas(r.rows.map((a) => ({ id: a.id, inicio: dataIso(a.inicio), duracaoDias: Number(a.duracao_dias), predecessoraId: a.predecessora_id ?? null }))),
        r.rows.map((a) => ({ id: a.id as string, eapNoId: (a.eap_no_id ?? null) as string | null })),
        nosObra,
      );
      const resumos = resumosDaEap(nosObra);
      const caminho = analisarCaminhoCritico(r.rows.map((a) => ({ id: a.id, inicio: dataIso(a.inicio), duracaoDias: Number(a.duracao_dias), predecessoraId: a.predecessora_id ?? null })));
      // Na ordem da EAP (planilha): a estrutura do planejamento é a da planilha.
      const porEap = [...r.rows].sort((x, y) => {
        if (!x.eap_codigo || !y.eap_codigo) return x.eap_codigo ? -1 : y.eap_codigo ? 1 : 0;
        return compararCodigo(x.eap_codigo, y.eap_codigo);
      });
      const destinos = new Map((await folhasDoCanteiro(banco, req.params.id)).map((f) => [f.eapNoId, f]));
      return {
        atividades: porEap.map((a) => {
          const d = datas.get(a.id)!;
          return {
            id: a.id, numero: a.numero, ordem: a.ordem, descricao: a.descricao, descricaoResumida: a.descricao_resumida ?? a.descricao,
            predecessoraNumero: a.predecessora_numero ?? null, eapNoId: a.eap_no_id ?? null, eapCodigo: a.eap_codigo ?? null, eapDescricao: a.eap_descricao ?? null,
            inicioInformado: dataIso(a.inicio), duracaoDias: Number(a.duracao_dias), predecessoraId: a.predecessora_id ?? null, inicio: d.inicio, fim: d.fim,
            resumo: !!a.eap_no_id && resumos.has(a.eap_no_id),
            central: destinos.get(a.eap_no_id)?.central ?? null,
            naObra: destinos.get(a.eap_no_id)?.naObra ?? false,
            critica: caminho.get(a.id)?.critica ?? false, folgaDias: caminho.get(a.id)?.folgaDias ?? 0,
          };
        }),
      };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/planejamento', { schema: { body: esquemaAtividade } }, async (req, reply) => {
      const d = esquemaAtividade.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await validarLinhaPlanejamento(c, obra, d.eapNoId);
        if (d.predecessoraId && !(await c.query('SELECT 1 FROM obra_atividades WHERE id = $1 AND obra_id = $2', [d.predecessoraId, obra.id])).rowCount)
          throw naoEncontrado('Atividade predecessora');
        const ordem = (await c.query('SELECT coalesce(max(ordem), 0) + 1 AS n FROM obra_atividades WHERE obra_id = $1', [obra.id])).rows[0].n;
        const numero = (await c.query('SELECT coalesce(max(numero), 0) + 1 AS n FROM obra_atividades WHERE obra_id = $1', [obra.id])).rows[0].n;
        const r = await c.query(
          `INSERT INTO obra_atividades (obra_id, eap_no_id, descricao, descricao_resumida, inicio, duracao_dias, predecessora_id, ordem, numero)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [obra.id, d.eapNoId ?? null, d.descricao, resumoDaDescricao(d.descricao), d.inicio, d.duracaoDias, d.predecessoraId ?? null, ordem, numero],
        );
        return r.rows[0].id as string;
      });
      reply.code(201);
      return { id };
    });

    app.put<{ Params: { id: string; atId: string } }>('/obras/:id/planejamento/:atId', { schema: { body: esquemaAtividade.partial() } }, async (req) => {
      const d = esquemaAtividade.partial().parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const atual = (await c.query('SELECT * FROM obra_atividades WHERE id = $1 AND obra_id = $2', [req.params.atId, obra.id])).rows[0];
        if (!atual) throw naoEncontrado('Atividade');
        const campos = {
          descricao: d.descricao ?? atual.descricao,
          eapNoId: d.eapNoId !== undefined ? d.eapNoId : atual.eap_no_id,
          inicio: d.inicio ?? dataIso(atual.inicio),
          duracaoDias: d.duracaoDias ?? Number(atual.duracao_dias),
          predecessoraId: d.predecessoraId !== undefined ? d.predecessoraId : atual.predecessora_id,
        };
        await validarLinhaPlanejamento(c, obra, campos.eapNoId);
        if (campos.predecessoraId) {
          if (!(await c.query('SELECT 1 FROM obra_atividades WHERE id = $1 AND obra_id = $2', [campos.predecessoraId, obra.id])).rowCount)
            throw naoEncontrado('Atividade predecessora');
          const todas = (await c.query('SELECT id, predecessora_id, inicio, duracao_dias FROM obra_atividades WHERE obra_id = $1', [obra.id])).rows;
          const mudadas = todas.map((x) => ({ id: x.id as string, inicio: dataIso(x.inicio), duracaoDias: Number(x.duracao_dias), predecessoraId: (x.id === atual.id ? campos.predecessoraId : x.predecessora_id) as string | null }));
          if (temCiclo(mudadas)) throw new ErroHttp(409, 'Essa predecessora cria um ciclo: a atividade depende dela mesma.');
        }
        await c.query(
          `UPDATE obra_atividades SET descricao = $3, eap_no_id = $4, inicio = $5, duracao_dias = $6, predecessora_id = $7, descricao_resumida = $8, atualizado_em = now()
            WHERE id = $1 AND obra_id = $2`,
          [atual.id, obra.id, campos.descricao, campos.eapNoId ?? null, campos.inicio, campos.duracaoDias, campos.predecessoraId ?? null, resumoDaDescricao(campos.descricao)],
        );
      });
      return { ok: true };
    });

    /**
     * Cria uma atividade por tarefa da EAP (folha: nó sem filhos) que ainda não tem atividade.
     * Etapas e subetapas não viram atividade: aparecem no planejamento como resumo, com início e fim das tarefas abaixo.
     * Início: data de início da obra (ou hoje); duração 1 dia.
     */
    app.post<{ Params: { id: string } }>('/obras/:id/planejamento/gerar-da-eap', async (req) => {
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const linhas = (await c.query('SELECT id, pai_id, codigo, descricao FROM eap_nos WHERE obra_id = $1 ORDER BY string_to_array(codigo, \'.\')::int[]', [obra.id])).rows;
        const comAtividade = new Set((await c.query('SELECT eap_no_id FROM obra_atividades WHERE obra_id = $1 AND eap_no_id IS NOT NULL', [obra.id])).rows.map((r) => r.eap_no_id as string));
        const comFilhos = resumosDaEap(linhas.map((l) => ({ id: l.id as string, paiId: (l.pai_id ?? null) as string | null })));
        const folhas = linhas
          .filter((l) => !comFilhos.has(l.id as string) && !comAtividade.has(l.id as string))
          .map((l) => ({ id: l.id as string, descricao: l.descricao as string }));
        if (!folhas.length) return { criadas: 0 };
        const inicio = obra.data_inicio ? dataIso(obra.data_inicio) : new Date().toISOString().slice(0, 10);
        let ordem = (await c.query('SELECT coalesce(max(ordem), 0) AS n FROM obra_atividades WHERE obra_id = $1', [obra.id])).rows[0].n as number;
        let numeroSeq = Number((await c.query('SELECT coalesce(max(numero), 0) + 1 AS n FROM obra_atividades WHERE obra_id = $1', [obra.id])).rows[0].n);
        for (const folha of folhas) {
          ordem += 1;
          await c.query(
            `INSERT INTO obra_atividades (obra_id, eap_no_id, descricao, descricao_resumida, inicio, duracao_dias, predecessora_id, ordem, numero)
             VALUES ($1,$2,$3,$4,$5,1,NULL,$6,$7)`,
            [obra.id, folha.id, folha.descricao.slice(0, 200), resumoDaDescricao(folha.descricao.slice(0, 200)), inicio, ordem, numeroSeq++],
          );
        }
        return { criadas: folhas.length };
      });
    });

    app.delete<{ Params: { id: string; atId: string } }>('/obras/:id/planejamento/:atId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const n = (await c.query('DELETE FROM obra_atividades WHERE id = $1 AND obra_id = $2', [req.params.atId, obra.id])).rowCount;
        if (!n) throw naoEncontrado('Atividade');
      });
      return { ok: true };
    });

    // ---------------------------------------------------------------- relatórios do planejamento (Gantt, equipes, compras)

    /** Atividades com as datas calculadas e os insumos do orçamento de cada linha da EAP (quantidade = orçamento × coeficiente). */
    async function atividadesComRecursos(c: Cliente, obraId: string) {
      const linhas = (await c.query(
        `SELECT a.id, a.descricao, a.inicio, a.duracao_dias, a.predecessora_id, a.eap_no_id, n.codigo AS eap_codigo
           FROM obra_atividades a LEFT JOIN eap_nos n ON n.id = a.eap_no_id
          WHERE a.obra_id = $1 ORDER BY a.ordem, a.criado_em`,
        [obraId],
      )).rows;
      const nosObra = (await c.query('SELECT id, pai_id FROM eap_nos WHERE obra_id = $1', [obraId])).rows.map((n) => ({ id: n.id as string, paiId: (n.pai_id ?? null) as string | null }));
      const datas = datasComResumos(
        calcularDatas(linhas.map((a) => ({ id: a.id as string, inicio: dataIso(a.inicio), duracaoDias: Number(a.duracao_dias), predecessoraId: (a.predecessora_id ?? null) as string | null }))),
        linhas.map((a) => ({ id: a.id as string, eapNoId: (a.eap_no_id ?? null) as string | null })),
        nosObra,
      );
      const resumos = resumosDaEap(nosObra);
      const insumos = (await c.query(
        `SELECT a.id AS atividade_id, i.codigo, i.descricao, i.unidade, i.grupo, sum(oq.quantidade * ci.coeficiente)::float AS quantidade
           FROM obra_atividades a
           JOIN orcamento_itens oq ON oq.eap_no_id = a.eap_no_id AND oq.obra_id = a.obra_id
           JOIN obra_composicao_insumos ci ON ci.composicao_id = oq.obra_item_id
           JOIN obra_itens i ON i.id = ci.insumo_id
          WHERE a.obra_id = $1 AND a.eap_no_id IS NOT NULL
          GROUP BY a.id, i.codigo, i.descricao, i.unidade, i.grupo`,
        [obraId],
      )).rows;
      const porAtividade = new Map<string, { codigo: string; descricao: string; unidade: string; grupo: string | null; quantidade: number }[]>();
      for (const i of insumos) {
        const lista = porAtividade.get(i.atividade_id as string) ?? [];
        lista.push({ codigo: i.codigo as string, descricao: i.descricao as string, unidade: i.unidade as string, grupo: (i.grupo ?? null) as string | null, quantidade: Number(i.quantidade) });
        porAtividade.set(i.atividade_id as string, lista);
      }
      return linhas.map((a) => {
        const d = datas.get(a.id as string)!;
        return {
          id: a.id as string,
          descricao: a.descricao as string,
          eapCodigo: (a.eap_codigo ?? null) as string | null,
          inicio: d.inicio,
          fim: d.fim,
          duracaoDias: Number(a.duracao_dias),
          predecessoraId: (a.predecessora_id ?? null) as string | null,
          resumo: !!a.eap_no_id && resumos.has(a.eap_no_id as string),
          insumos: porAtividade.get(a.id as string) ?? [],
        };
      });
    }

    const granularidadeDe = (v: string | undefined): Granularidade => ((GRANULARIDADES as string[]).includes(v ?? '') ? (v as Granularidade) : 'semana');

    app.get<{ Params: { id: string }; Querystring: { granularidade?: string } }>('/obras/:id/relatorios-planejamento/gantt', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const atividades = await atividadesComRecursos(banco, req.params.id);
      const g = montarGantt(
        atividades.map((a) => ({ id: a.id, descricao: a.descricao, eapCodigo: a.eapCodigo, inicio: a.inicio, fim: a.fim, duracaoDias: a.duracaoDias, predecessoraId: a.predecessoraId })),
        granularidadeDe(req.query.granularidade),
      );
      return { granularidade: granularidadeDe(req.query.granularidade), ...g, atividadesSemEap: atividades.filter((a) => !a.eapCodigo).length };
    });

    app.get<{ Params: { id: string }; Querystring: { granularidade?: string } }>('/obras/:id/relatorios-planejamento/equipes', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const horasDia = Number(obra.horas_dia ?? 8);
      const atividades = await atividadesComRecursos(banco, req.params.id);
      // Mão de obra horista (unidade h) entra no cálculo. Mensalista (unidade mês) não tem hora: fica de fora e é listada.
      const mensalistas = new Map<string, string>();
      const equipes = montarEquipes(
        atividades.map((a) => ({
          id: a.id,
          descricao: a.descricao,
          inicio: a.inicio,
          duracaoDias: a.duracaoDias,
          eapCodigo: a.eapCodigo,
          fim: a.fim,
          resumo: a.resumo,
          recursos: a.insumos
            .filter((i) => classeSinapi(i.grupo) === 'Mao_obra' && (i.unidade === 'h' || i.unidade === 'H'))
            .map((i) => ({ codigo: i.codigo, descricao: i.descricao, horas: i.quantidade })),
        })),
        horasDia,
        granularidadeDe(req.query.granularidade),
      );
      for (const a of atividades) for (const i of a.insumos) if (classeSinapi(i.grupo) === 'Mao_obra' && !/^h$/i.test(i.unidade)) mensalistas.set(i.codigo, i.descricao);
      return {
        granularidade: granularidadeDe(req.query.granularidade),
        horasDia,
        ...equipes,
        mensalistasNaoCalculados: [...mensalistas.values()],
        atividadesSemOrcamento: atividades.filter((a) => a.insumos.length === 0).length,
      };
    });

    /** Calendário de produção: as atividades (tarefas) em cada período, com início, continuação e término. */
    app.get<{ Params: { id: string }; Querystring: { granularidade?: string } }>('/obras/:id/relatorios-planejamento/calendario', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const atividades = await atividadesComRecursos(banco, req.params.id);
      const cal = montarCalendario(
        atividades.map((a) => ({ id: a.id, descricao: a.descricao, eapCodigo: a.eapCodigo, inicio: a.inicio, fim: a.fim })),
        granularidadeDe(req.query.granularidade),
      );
      return { granularidade: granularidadeDe(req.query.granularidade), ...cal };
    });

    /** Materiais ou equipamentos necessários (?classe=material | equipamento). Sem classe, a lista de compras completa. */
    app.get<{ Params: { id: string }; Querystring: { classe?: string } }>('/obras/:id/relatorios-planejamento/compras', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const atividades = await atividadesComRecursos(banco, req.params.id);
      const classe = req.query.classe === 'material' ? 'Material' : req.query.classe === 'equipamento' ? 'Equipamento' : undefined;
      const itens = montarCompras(atividades.map((a) => ({ id: a.id, descricao: a.descricao, inicio: a.inicio, insumos: a.insumos })), classe);
      return {
        // Cada item tem a data da primeira atividade que o usa (primeira): a entrega deve chegar até essa data.
        itens,
        // Insumos sem classe (não encontrados na tabela de insumos) entram na lista de compras; conferir antes de comprar.
        semClasse: itens.filter((i) => !i.grupo).length,
        atividadesSemOrcamento: atividades.filter((a) => a.insumos.length === 0).length,
      };
    });

    // ---------------------------------------------------------------- acompanhamento de obra (medições físicas e relatórios)

    const hojeIso = () => new Date().toISOString().slice(0, 10);
    /** O cálculo do acompanhamento é em centavos (lib/acompanhamento.ts); a resposta sai em reais, como o resto da API (D8, P28). */
    const emReais = (centavos: number) => Math.round(centavos) / 100;

    app.get<{ Params: { id: string } }>('/obras/:id/acompanhamento/planilha', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const d = await dadosDoAcompanhamento(banco, obra);
      const hoje = hojeIso();
      // % atual de cada nó: folhas pelo último valor informado; nós acima pela média ponderada pelo custo (relatorio de previsto x executado).
      const porNo = new Map(previstoXExecutado({ nos: d.nosEap, custos: d.custos, medicoes: d.medicoes, atividades: [], dataRef: hoje }).map((l) => [l.id, l]));
      const medicoes = (await banco.query(
        `SELECT m.id, m.data, m.descricao, count(i.eap_no_id)::int AS linhas
           FROM obra_medicoes m LEFT JOIN obra_medicao_itens i ON i.medicao_id = m.id
          WHERE m.obra_id = $1 GROUP BY m.id ORDER BY m.data`,
        [obra.id],
      )).rows;
      const linhas = d.nosEap
        .map((n) => {
          const folha = !d.nosEap.some((x) => x.paiId === n.id);
          const orc = d.orcado.get(n.id);
          const r = porNo.get(n.id);
          return {
            id: n.id, paiId: n.paiId, nivel: n.nivel, codigo: n.codigo, descricao: n.descricao, folha,
            unidade: orc?.unidade ?? null,
            quantidadeOrcada: orc?.quantidade ?? null,
            custoDireto: r ? emReais(r.custoPrevisto) : 0,
            percentualAtual: r && r.custoPrevisto > 0 ? Math.round(r.percentualExecutado * 100) / 100 : null,
          };
        })
        .sort((a, b) => compararCodigo(a.codigo, b.codigo));
      return {
        hoje,
        ultimaData: medicoes.length ? dataIso(medicoes[medicoes.length - 1].data) : null,
        linhas,
        medicoes: medicoes.map((m) => ({ id: m.id, data: dataIso(m.data), descricao: m.descricao, linhas: m.linhas })),
      };
    });

    const esquemaMedicao = z.object({
      data: z.string().regex(DATA, 'Informe a data da medição.'),
      descricao: texto(200),
      itens: z.array(z.object({
        eapNoId: z.string().uuid(),
        percentual: z.number().min(0).max(100).optional().nullable(),
        quantidade: z.number().min(0).optional().nullable(),
      })).min(1, 'Preencha ao menos uma linha.'),
      // Já há medição na data: só substitui com confirmação explícita (P34; antes apagava a anterior sem aviso).
      substituir: z.boolean().optional().default(false),
    });

    app.post<{ Params: { id: string } }>('/obras/:id/acompanhamento/medicoes', { schema: { body: esquemaMedicao } }, async (req, reply) => {
      const d = esquemaMedicao.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const dados = await dadosDoAcompanhamento(c, obra);
        const linhas: { eapNoId: string; percentual: number; quantidade: number | null }[] = [];
        for (const it of d.itens) {
          if (!dados.nosEap.some((n) => n.id === it.eapNoId) || dados.nosEap.some((n) => n.paiId === it.eapNoId)) throw new ErroHttp(400, 'Escolha uma linha da EAP que não seja agrupadora (etapa ou subetapa com filhos).');
          const orc = dados.orcado.get(it.eapNoId);
          if (it.quantidade !== undefined && it.quantidade !== null) {
            if (!orc?.unidade || !orc.quantidade) throw new ErroHttp(400, 'Esta linha tem mais de um serviço ou nenhum: informe o percentual.');
            linhas.push({ eapNoId: it.eapNoId, percentual: percentualDeQuantidade(it.quantidade, orc.quantidade), quantidade: it.quantidade });
          } else if (it.percentual !== undefined && it.percentual !== null) {
            linhas.push({ eapNoId: it.eapNoId, percentual: it.percentual, quantidade: null });
          }
        }
        if (!linhas.length) throw new ErroHttp(400, 'Preencha o percentual ou a quantidade de ao menos uma linha.');
        // Uma medição por data: regravar a mesma data substitui a anterior, mas só com `substituir: true`.
        const existe = (await c.query('SELECT 1 FROM obra_medicoes WHERE obra_id = $1 AND data = $2', [obra.id, d.data])).rowCount;
        if (existe && !d.substituir) {
          throw new ErroHttp(409, `Já existe uma medição em ${d.data.split('-').reverse().join('/')}. Confirme para substituí-la inteira.`, { jaExiste: true });
        }
        await c.query('DELETE FROM obra_medicoes WHERE obra_id = $1 AND data = $2', [obra.id, d.data]);
        const m = (await c.query(
          'INSERT INTO obra_medicoes (obra_id, data, descricao, criado_por) VALUES ($1,$2,$3,$4) RETURNING id',
          [obra.id, d.data, d.descricao ?? null, req.usuario!.id],
        )).rows[0];
        for (const l of linhas) {
          await c.query('INSERT INTO obra_medicao_itens (medicao_id, eap_no_id, percentual, quantidade) VALUES ($1,$2,$3,$4)', [m.id, l.eapNoId, l.percentual, l.quantidade]);
        }
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'obra_medicoes', entidadeId: m.id, depois: { data: d.data, linhas: linhas.length } });
        return m.id as string;
      });
      reply.code(201);
      return { id };
    });

    app.get<{ Params: { id: string; medId: string } }>('/obras/:id/acompanhamento/medicoes/:medId', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const m = (await banco.query('SELECT id, data, descricao FROM obra_medicoes WHERE id = $1 AND obra_id = $2', [req.params.medId, req.params.id])).rows[0];
      if (!m) throw naoEncontrado('Medição');
      const itens = (await banco.query('SELECT eap_no_id, percentual::float AS percentual, quantidade::float AS quantidade FROM obra_medicao_itens WHERE medicao_id = $1', [m.id])).rows;
      return { id: m.id, data: dataIso(m.data), descricao: m.descricao, itens: itens.map((i) => ({ eapNoId: i.eap_no_id, percentual: Number(i.percentual), quantidade: i.quantidade === null ? null : Number(i.quantidade) })) };
    });

    app.delete<{ Params: { id: string; medId: string } }>('/obras/:id/acompanhamento/medicoes/:medId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const n = (await c.query('DELETE FROM obra_medicoes WHERE id = $1 AND obra_id = $2', [req.params.medId, obra.id])).rowCount;
        if (!n) throw naoEncontrado('Medição');
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'obra_medicoes', entidadeId: req.params.medId, depois: null });
      });
      return { ok: true };
    });

    app.get<{ Params: { id: string } }>('/obras/:id/relatorios-gerenciais/curva-s', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const d = await dadosDoAcompanhamento(banco, obra);
      const hoje = hojeIso();
      if (!d.planejado.length) {
        return { pontos: [], hoje, custoTotal: emReais(d.custoTotal), dataUltimaMedicao: null, indices: { cpi: null, spi: null }, vazio: 'Monte o planejamento (atividades ligadas à EAP) para ver a Curva S.' };
      }
      const de = d.planejado.reduce((m, a) => (a.inicio < m ? a.inicio : m), d.planejado[0].inicio).slice(0, 8) + '01';
      const ate = d.planejado.reduce((m, a) => (a.fim > m ? a.fim : m), d.planejado[0].fim);
      const pontos = curvaS({ custos: d.custos, medicoes: d.medicoes, atividades: d.planejado, despesas: d.despesas, de, ate, hoje });
      const ultima = d.medicoes.reduce((m, x) => (x.data > m ? x.data : m), '');
      const executadoAtual = ultima ? valorExecutadoEm(d.custos, d.medicoes, ultima) : 0;
      const realizadoAtual = d.despesas.filter((x) => x.data <= (ultima || hoje)).reduce((s, x) => s + x.valor, 0);
      const previstoAtual = pontos.filter((p) => p.data <= (ultima || hoje)).slice(-1)[0]?.previsto ?? 0;
      return {
        pontos: pontos.map((p) => ({ data: p.data, previsto: emReais(p.previsto), executado: p.executado === null ? null : emReais(p.executado), realizado: p.realizado === null ? null : emReais(p.realizado) })),
        hoje, custoTotal: emReais(d.custoTotal), dataUltimaMedicao: ultima || null,
        indices: {
          cpi: realizadoAtual > 0 ? executadoAtual / realizadoAtual : null,
          spi: previstoAtual > 0 ? executadoAtual / previstoAtual : null,
        },
      };
    });

    /**
     * Relatório de medições físicas: cada medição registrada em Engenharia › Medições físicas, com as linhas da EAP medidas,
     * % anterior, % da medição (a diferença para a medição anterior da mesma linha), % acumulado, quantidade e custo direto
     * correspondente, e o avanço físico da obra naquela data (média dos % ponderada pelo custo direto).
     * Valores em reais, sem BDI. Obra restrita ao engenheiro: o filtro por obra atribuída está no preHandler.
     */
    app.get<{ Params: { id: string } }>('/obras/:id/acompanhamento/relatorio', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const d = await dadosDoAcompanhamento(banco, obra);
      const cab = (await banco.query(
        `SELECT m.id, m.data, m.descricao, u.nome AS responsavel FROM obra_medicoes m LEFT JOIN usuarios u ON u.id = m.criado_por WHERE m.obra_id = $1 ORDER BY m.data`,
        [obra.id],
      )).rows;
      const itens = (await banco.query(
        `SELECT i.medicao_id, i.eap_no_id, i.percentual::float AS percentual, i.quantidade::float AS quantidade
           FROM obra_medicao_itens i JOIN obra_medicoes m ON m.id = i.medicao_id WHERE m.obra_id = $1`,
        [obra.id],
      )).rows;
      const no = new Map(d.nosEap.map((n) => [n.id, n]));
      const ancestral = (id: string, nivel: string) => {
        for (let n = no.get(id); n; n = n.paiId ? no.get(n.paiId) : undefined) if (n.nivel === nivel) return { codigo: n.codigo, descricao: n.descricao };
        return null;
      };
      const ultimo = new Map<string, number>(); // % acumulado da linha na medição anterior
      let avancoAnterior = 0;
      const medicoes = cab.map((m) => {
        const data = dataIso(m.data);
        const doDia = itens.filter((i) => i.medicao_id === m.id);
        const linhas = doDia
          .map((i) => {
            const n = no.get(i.eap_no_id as string);
            if (!n) return null;
            const orc = d.orcado.get(n.id);
            const acumulado = Number(i.percentual);
            const anterior = ultimo.get(n.id) ?? 0;
            const medido = acumulado - anterior;
            const custoDireto = d.custos.get(n.id) ?? 0;
            return {
              eapNoId: n.id, codigo: n.codigo, descricao: n.descricao,
              etapa: ancestral(n.id, 'etapa'), subetapa: ancestral(n.id, 'subetapa'),
              unidade: orc?.unidade ?? null,
              quantidadeOrcada: orc?.quantidade ?? null,
              quantidadeMedicao: orc?.quantidade ? Math.round(((orc.quantidade * medido) / 100) * 10000) / 10000 : null,
              quantidadeAcumulada: i.quantidade !== null && i.quantidade !== undefined ? Number(i.quantidade) : orc?.quantidade ? Math.round(((orc.quantidade * acumulado) / 100) * 10000) / 10000 : null,
              percentualAnterior: anterior, percentualMedicao: Math.round(medido * 10000) / 10000, percentualAcumulado: acumulado,
              custoDiretoLinha: custoDireto > 0 ? emReais(custoDireto) : null,
              custoDireto: custoDireto > 0 ? emReais((custoDireto * medido) / 100) : null,
            };
          })
          .filter((l): l is NonNullable<typeof l> => l !== null)
          .sort((a, b) => compararCodigo(a.codigo, b.codigo));
        for (const i of doDia) ultimo.set(i.eap_no_id as string, Number(i.percentual));
        const avanco = d.custoTotal > 0 ? (valorExecutadoEm(d.custos, d.medicoes, data) / d.custoTotal) * 100 : 0;
        const r = {
          id: m.id as string, data, descricao: (m.descricao ?? null) as string | null, responsavel: (m.responsavel ?? null) as string | null,
          avancoAnterior: Math.round(avancoAnterior * 100) / 100, avancoFisico: Math.round(avanco * 100) / 100,
          custoMedicao: emReais(linhas.reduce((s, l) => s + (l.custoDireto ?? 0) * 100, 0)),
          linhas,
        };
        avancoAnterior = avanco;
        return r;
      });
      const ultima = d.medicoes.reduce((m, x) => (x.data > m ? x.data : m), '');
      return {
        obra: { id: obra.id as string, codigo: obra.codigo as string, nome: obra.nome as string },
        custoTotal: emReais(d.custoTotal),
        avancoFisico: ultima && d.custoTotal > 0 ? Math.round((valorExecutadoEm(d.custos, d.medicoes, ultima) / d.custoTotal) * 10000) / 100 : 0,
        dataUltimaMedicao: ultima || null,
        medicoes,
      };
    });

    app.get<{ Params: { id: string }; Querystring: { data?: string } }>('/obras/:id/relatorios-gerenciais/previsto-realizado', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const d = await dadosDoAcompanhamento(banco, obra);
      const hoje = hojeIso();
      const ultima = d.medicoes.reduce((m, x) => (x.data > m ? x.data : m), '');
      const dataRef = lerQuery({ data: diaQuery('data') }, req.query).data ?? (ultima || hoje);
      const linhas = previstoXExecutado({ nos: d.nosEap, custos: d.custos, medicoes: d.medicoes, atividades: d.planejado, dataRef });
      const realizado = d.despesas.filter((x) => x.data <= dataRef).reduce((s, x) => s + x.valor, 0);
      const totalPrevisto = linhas.filter((l) => l.nivel === 'etapa').reduce((s, l) => s + l.custoPrevisto, 0) || Math.round(d.custoTotal);
      const totalExecutado = linhas.filter((l) => l.nivel === 'etapa').reduce((s, l) => s + l.executado, 0);
      const totalPrevistoAte = linhas.filter((l) => l.nivel === 'etapa').reduce((s, l) => s + l.previstoAte, 0);
      return {
        dataRef,
        linhas: linhas
          .sort((a, b) => compararCodigo(a.codigo, b.codigo))
          .map((l) => ({ ...l, custoPrevisto: emReais(l.custoPrevisto), previstoAte: emReais(l.previstoAte), executado: emReais(l.executado), saldo: emReais(l.saldo) })),
        totais: {
          custoPrevisto: emReais(totalPrevisto),
          previstoAte: emReais(totalPrevistoAte),
          executado: emReais(totalExecutado),
          realizado: emReais(realizado),
          saldo: emReais(totalPrevisto - totalExecutado),
          cpi: realizado > 0 ? totalExecutado / realizado : null,
          spi: totalPrevistoAte > 0 ? totalExecutado / totalPrevistoAte : null,
        },
        observacao: 'O realizado é o total das despesas confirmadas apropriadas ao centro de custo da obra. Os lançamentos não são apropriados por etapa, então o realizado aparece só no total.',
      };
    });

    const esquemaEquipeServico = z.object({
      eapNoId: z.string().uuid('Escolha o serviço.'),
      colaboradorId: z.string().uuid('Escolha o colaborador.'),
      precoUnitario: z.number({ invalid_type_error: 'Informe o preço por unidade.' }).min(0, 'O preço não pode ser negativo.'),
    });

    // ---------------------------------------------------------------- produção da equipe (construtora)

    /** Equipe de cada serviço (folha da EAP) e preço por unidade. A produção do mês sai das medições. */
    async function orcadoDosServicos(c: Cliente, obraId: string) {
      const linhas = (await c.query(
        `SELECT oq.eap_no_id, count(*)::int AS linhas, max(oi.unidade) AS unidade, sum(oq.quantidade)::float AS quantidade
           FROM orcamento_itens oq JOIN obra_itens oi ON oi.id = oq.obra_item_id
          WHERE oq.obra_id = $1 AND oq.eap_no_id IS NOT NULL GROUP BY oq.eap_no_id`,
        [obraId],
      )).rows;
      const orcado = new Map<string, { unidade: string | null; quantidade: number | null }>();
      for (const l of linhas) {
        orcado.set(l.eap_no_id as string, Number(l.linhas) === 1 ? { unidade: l.unidade as string, quantidade: Number(l.quantidade) } : { unidade: null, quantidade: null });
      }
      return orcado;
    }

    app.get<{ Params: { id: string }; Querystring: { mes?: string } }>('/obras/:id/producao-equipe', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const mes = req.query.mes && /^\d{4}-\d{2}$/.test(req.query.mes) ? req.query.mes : hojeIso().slice(0, 7);
      const [ano, mesNum] = mes.split('-').map(Number);
      const de = `${mes}-01`;
      const ate = new Date(Date.UTC(ano, mesNum, 0)).toISOString().slice(0, 10);
      const atribuicoes = (await banco.query(
        `SELECT e.eap_no_id, e.colaborador_id, m.nome, e.preco_unitario_centavos, n.codigo, n.descricao
           FROM equipes_servicos e JOIN motoristas m ON m.id = e.colaborador_id JOIN eap_nos n ON n.id = e.eap_no_id
          WHERE e.obra_id = $1 AND e.empresa_id = $2`,
        [obra.id, empresaId],
      )).rows;
      const medicoes: Medicao[] = [];
      const mapa = new Map<string, Medicao>();
      for (const i of (await banco.query(
        `SELECT m.id, m.data, i.eap_no_id, i.percentual::float AS percentual
           FROM obra_medicoes m JOIN obra_medicao_itens i ON i.medicao_id = m.id WHERE m.obra_id = $1`,
        [obra.id],
      )).rows) {
        const m = mapa.get(i.id as string) ?? { data: dataIso(i.data), itens: new Map<string, number>() };
        m.itens.set(i.eap_no_id as string, Number(i.percentual));
        mapa.set(i.id as string, m);
      }
      medicoes.push(...mapa.values());
      const nos = (await banco.query('SELECT id, codigo, descricao FROM eap_nos WHERE obra_id = $1', [obra.id])).rows;
      const r = producaoDoMes({
        atribuicoes: atribuicoes.map((a) => ({ eapNoId: a.eap_no_id as string, codigo: a.codigo as string, descricao: a.descricao as string, colaboradorId: a.colaborador_id as string, nome: a.nome as string, precoCentavos: Number(a.preco_unitario_centavos) })),
        medicoes,
        orcado: await orcadoDosServicos(banco, obra.id),
        noEmMedicao: new Map(nos.map((n) => [n.id as string, { codigo: n.codigo as string, descricao: n.descricao as string }])),
        de,
        ate,
      });
      return { mes, de, ate, ...r };
    });

    app.get<{ Params: { id: string } }>('/obras/:id/equipes-servicos', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const orcado = await orcadoDosServicos(banco, obra.id);
      const equipes = (await banco.query(
        `SELECT e.eap_no_id, e.colaborador_id, m.nome, e.preco_unitario_centavos
           FROM equipes_servicos e JOIN motoristas m ON m.id = e.colaborador_id WHERE e.obra_id = $1`,
        [obra.id],
      )).rows;
      const porNo = new Map(equipes.map((e) => [e.eap_no_id as string, e]));
      // Folhas da EAP: são elas que recebem equipe (etapas e subetapas só agrupam).
      const folhas = (await banco.query(
        `SELECT n.id, n.codigo, n.descricao FROM eap_nos n
          WHERE n.obra_id = $1 AND NOT EXISTS (SELECT 1 FROM eap_nos f WHERE f.pai_id = n.id) ORDER BY n.codigo`,
        [obra.id],
      )).rows;
      const colaboradores = (await banco.query(
        'SELECT id, nome, funcao FROM motoristas WHERE empresa_id = $1 AND excluido_em IS NULL AND ativo ORDER BY nome',
        [empresaId],
      )).rows;
      return {
        folhas: folhas.map((f) => {
          const o = orcado.get(f.id as string);
          const e = porNo.get(f.id as string);
          return {
            eapNoId: f.id, codigo: f.codigo, descricao: f.descricao,
            unidade: o?.unidade ?? null, quantidade: o?.quantidade ?? null,
            colaboradorId: e?.colaborador_id ?? null, colaboradorNome: e?.nome ?? null,
            precoUnitario: e ? Number(e.preco_unitario_centavos) / 100 : null,
          };
        }),
        colaboradores: colaboradores.map((c) => ({ id: c.id, nome: c.nome, funcao: c.funcao ?? null })),
      };
    });

    app.put<{ Params: { id: string } }>('/obras/:id/equipes-servicos', { schema: { body: esquemaEquipeServico } }, async (req) => {
      const empresaId = empresaDo(req);
      const d = esquemaEquipeServico.parse(req.body);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      return emTransacao(banco, async (c) => {
        const no = (await c.query('SELECT id FROM eap_nos WHERE id = $1 AND obra_id = $2', [d.eapNoId, obra.id])).rows[0];
        if (!no) throw naoEncontrado('Serviço');
        const colab = (await c.query('SELECT id FROM motoristas WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL', [d.colaboradorId, empresaId])).rows[0];
        if (!colab) throw naoEncontrado('Colaborador');
        const r = await c.query(
          `INSERT INTO equipes_servicos (empresa_id, obra_id, eap_no_id, colaborador_id, preco_unitario_centavos)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (obra_id, eap_no_id) DO UPDATE SET colaborador_id = EXCLUDED.colaborador_id, preco_unitario_centavos = EXCLUDED.preco_unitario_centavos, atualizado_em = now()
           RETURNING id`,
          [empresaId, obra.id, d.eapNoId, d.colaboradorId, cent(d.precoUnitario)],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'equipes_servicos', entidadeId: r.rows[0].id, depois: { eapNoId: d.eapNoId, colaboradorId: d.colaboradorId, precoUnitario: cent(d.precoUnitario) } });
        return { ok: true };
      });
    });

    app.delete<{ Params: { id: string; noId: string } }>('/obras/:id/equipes-servicos/:noId', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      return emTransacao(banco, async (c) => {
        const r = (await c.query('DELETE FROM equipes_servicos WHERE obra_id = $1 AND eap_no_id = $2 AND empresa_id = $3 RETURNING id', [obra.id, req.params.noId, empresaId])).rows[0];
        if (!r) throw naoEncontrado('Equipe do serviço');
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'equipes_servicos', entidadeId: r.id, depois: null });
        return { ok: true };
      });
    });

    // ---------------------------------------------------------------- apropriação de insumos (fase 2)

    app.get<{ Params: { id: string } }>('/obras/:id/necessidades', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const r = await banco.query(
        `SELECT nec.*, oi.codigo, oi.descricao, oi.unidade, ${precoObra('oi')} AS preco, n.codigo AS eap_codigo, n.descricao AS eap_descricao
           FROM obra_necessidades nec JOIN obra_itens oi ON oi.id = nec.obra_item_id LEFT JOIN eap_nos n ON n.id = nec.eap_no_id
          WHERE nec.obra_id = $1 ORDER BY nec.criado_em`,
        [req.params.id],
      );
      return {
        necessidades: r.rows.map((x) => {
          const preco = reais(x.preco)!;
          const q = Number(x.quantidade);
          return {
            id: x.id, itemId: x.obra_item_id, codigo: x.codigo, descricao: x.descricao, unidade: x.unidade,
            eapNoId: x.eap_no_id ?? null, eapCodigo: x.eap_codigo ?? null, eapDescricao: x.eap_descricao ?? null,
            quantidade: q, dataNecessaria: x.data_necessaria ? dataIso(x.data_necessaria) : null, observacao: x.observacao ?? null,
            // Unidade e quantidade de compra (quando o pedido foi feito em outra unidade); o preço segue a base do orçamento.
            unidadeCompra: x.unidade_compra ?? null, quantidadeCompra: x.quantidade_compra === null || x.quantidade_compra === undefined ? null : Number(x.quantidade_compra),
            status: x.status, precoUnitario: preco, total: r2(q * preco),
          };
        }),
      };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/necessidades', { schema: { body: esquemaNecessidade } }, async (req, reply) => {
      const d = esquemaNecessidade.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        if (!(await c.query(`SELECT 1 FROM obra_itens WHERE id = $1 AND obra_id = $2 AND tipo = 'insumo'`, [d.itemId, obra.id])).rowCount)
          throw new ErroHttp(400, 'Só insumos da obra podem ser solicitados.');
        await validarNoDaAtividade(c, obra, d.eapNoId ?? null);
        const r = await c.query(
          `INSERT INTO obra_necessidades (obra_id, obra_item_id, eap_no_id, quantidade, data_necessaria, observacao)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [obra.id, d.itemId, d.eapNoId ?? null, d.quantidade, d.dataNecessaria ?? null, d.observacao ?? null],
        );
        return r.rows[0].id as string;
      });
      reply.code(201);
      return { id };
    });

    const corpoPutObrasNecessidades = esquemaNecessidade.omit({ itemId: true }).extend({ status: z.enum(['pendente', 'cancelada']).optional() }).partial();
    app.put<{ Params: { id: string; necId: string } }>('/obras/:id/necessidades/:necId', { schema: { body: corpoPutObrasNecessidades } }, async (req) => {
      const d = corpoPutObrasNecessidades.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const atual = (await c.query('SELECT * FROM obra_necessidades WHERE id = $1 AND obra_id = $2', [req.params.necId, obra.id])).rows[0];
        if (!atual) throw naoEncontrado('Necessidade');
        if (['solicitada', 'comprada'].includes(atual.status)) throw new ErroHttp(409, 'Esta necessidade já está em solicitação de compra ou comprada. Para alterá-la, cancele a solicitação antes.');
        const campos = {
          eapNoId: d.eapNoId !== undefined ? d.eapNoId : atual.eap_no_id,
          quantidade: d.quantidade ?? Number(atual.quantidade),
          dataNecessaria: d.dataNecessaria !== undefined ? d.dataNecessaria : atual.data_necessaria ? dataIso(atual.data_necessaria) : null,
          observacao: d.observacao !== undefined ? d.observacao : atual.observacao,
          status: d.status ?? atual.status,
        };
        await validarNoDaAtividade(c, obra, campos.eapNoId ?? null);
        await c.query(
          `UPDATE obra_necessidades SET eap_no_id = $3, quantidade = $4, data_necessaria = $5, observacao = $6, status = $7, atualizado_em = now()
            WHERE id = $1 AND obra_id = $2`,
          [atual.id, obra.id, campos.eapNoId ?? null, campos.quantidade, campos.dataNecessaria, campos.observacao ?? null, campos.status],
        );
      });
      return { ok: true };
    });

    app.delete<{ Params: { id: string; necId: string } }>('/obras/:id/necessidades/:necId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const atual = (await c.query('SELECT status FROM obra_necessidades WHERE id = $1 AND obra_id = $2', [req.params.necId, obra.id])).rows[0];
        if (atual && ['solicitada', 'comprada'].includes(atual.status)) throw new ErroHttp(409, 'Esta necessidade já está em solicitação de compra ou comprada. Não dá para excluí-la.');
        const n = (await c.query('DELETE FROM obra_necessidades WHERE id = $1 AND obra_id = $2', [req.params.necId, obra.id])).rowCount;
        if (!n) throw naoEncontrado('Necessidade');
      });
      return { ok: true };
    });

    /** Custos por classe (material, mão de obra, equipamento) no preço de venda (com BDI). */
    app.get<{ Params: { id: string } }>('/obras/:id/relatorio-custos', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const linhas = await linhasPlanilha(banco, obra.id);
      const composicoes = await composicoesDaPlanilha(linhas);
      const bdiPct = await bdiDaObra(banco, obra);
      return { obra: { id: obra.id, codigo: obra.codigo, nome: obra.nome, endereco: obra.endereco, cidade: obra.cidade, uf: obra.uf, responsavel: obra.responsavel, bdiPercentual: bdiPct }, ...montarRelatorioCustos(linhas, bdiPct, composicoes) };
    });

    app.get<{ Params: { id: string } }>('/obras/:id/orcamento', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const r = await banco.query(
        `SELECT oq.id, oq.eap_no_id, oq.quantidade, oq.ordem, n.codigo AS eap_codigo, n.descricao AS eap_descricao, n.nivel AS eap_nivel,
                oi.id AS item_id, oi.tipo, oi.codigo, oi.descricao, oi.unidade, oi.editado, ${precoObra('oi')} AS preco
           FROM orcamento_itens oq JOIN obra_itens oi ON oi.id = oq.obra_item_id LEFT JOIN eap_nos n ON n.id = oq.eap_no_id
          WHERE oq.obra_id = $1 ORDER BY string_to_array(n.codigo, '.')::int[] NULLS FIRST, oq.ordem, oq.criado_em`,
        [req.params.id],
      );
      const linhas = r.rows.map((x) => {
        const precoUnit = reais(x.preco)!;
        return {
          id: x.id, eapNoId: x.eap_no_id, eapCodigo: x.eap_codigo, eapDescricao: x.eap_descricao, eapNivel: x.eap_nivel,
          itemId: x.item_id, tipo: x.tipo, codigo: x.codigo, descricao: x.descricao, unidade: x.unidade, editado: x.editado,
          quantidade: Number(x.quantidade), precoUnitario: precoUnit, total: r2(Number(x.quantidade) * precoUnit),
        };
      });
      const subtotal = r2(linhas.reduce((s, l) => s + l.total, 0));
      const bdiPct = await bdiDaObra(banco, obra);
      const bdi = r2((subtotal * bdiPct) / 100);
      return { nivelApropriacao: obra.nivel_apropriacao, bdiPercentual: bdiPct, subtotal, bdi, total: r2(subtotal + bdi), linhas };
    });

    // ---------------------------------------------------------------- planilha orçamentária (EAP e orçamento juntos)
    // Cada linha é um nó da EAP (Obra, Etapa, Sub Etapa ou Tarefa); a Tarefa pode ter um serviço da obra com quantidade.

    /** Linhas da planilha com o serviço de cada Tarefa e o custo (sem BDI). */
    async function linhasPlanilha(c: Cliente, obraId: string) {
      const r = await c.query(
        `SELECT n.id, n.pai_id, n.nivel, n.codigo, n.descricao,
                oq.id AS linha_id, oq.quantidade, oi.id AS item_id, oi.codigo AS item_codigo, oi.descricao AS item_descricao,
                oi.unidade, ${precoObra('oi')} AS custo
           FROM eap_nos n
           LEFT JOIN orcamento_itens oq ON oq.eap_no_id = n.id
           LEFT JOIN obra_itens oi ON oi.id = oq.obra_item_id
          WHERE n.obra_id = $1`,
        [obraId],
      );
      return r.rows
        .map((x) => ({
          id: x.id as string,
          paiId: (x.pai_id as string | null) ?? null,
          nivel: x.nivel as NivelPlanilha,
          codigo: x.codigo as string,
          descricao: x.descricao as string,
          servico: x.linha_id
            ? {
                linhaId: x.linha_id as string,
                itemId: x.item_id as string,
                codigo: x.item_codigo as string,
                descricaoServico: x.item_descricao as string,
                unidade: x.unidade as string,
                quantidade: Number(x.quantidade),
                custoUnitario: reais(x.custo) ?? 0,
              }
            : null,
        }))
        .sort((a, b) => compararCodigo(a.codigo, b.codigo));
    }

    app.get<{ Params: { id: string } }>('/obras/:id/planilha', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const linhas = await linhasPlanilha(banco, obra.id);
      const bdi = await bdiDaObra(banco, obra);
      const fator = 1 + bdi / 100;
      // O BDI fica embutido no preço unitário de cada serviço e nos totais: a planilha mostra só o preço de venda.
      const precoUnit = (l: (typeof linhas)[number]) => (l.servico ? r2(l.servico.custoUnitario * fator) : 0);
      const rel = montarRelatorioOrcamento(linhas.map((l) => ({ ...l, servico: l.servico && { ...l.servico } })), bdi, false);
      const totais = totaisPlanilha(linhas.map((l) => ({ id: l.id, paiId: l.paiId, valor: l.servico ? r2(l.servico.quantidade * precoUnit(l)) : 0 })));
      return {
        precoTotal: rel.precoTotal,
        custoDireto: rel.custoTotal,
        bdiPercentual: bdi,
        bdiValor: rel.bdiValor,
        linhas: linhas.map((l) => ({
          ...l,
          servico: l.servico && { ...l.servico, precoUnitario: precoUnit(l) },
          precoTotal: totais.get(l.id) ?? 0,
        })),
      };
    });

    /** Composições cadastradas nas tabelas da empresa (SINAPI ou próprias), para sugerir na leitura de projeto. */
    async function composicoesDaEmpresa(empresaId: string): Promise<ComposicaoRef[]> {
      const r = await banco.query(
        `SELECT r.id, r.codigo, r.descricao, r.unidade, t.id AS tabela_id, t.nome AS tabela, t.fonte
           FROM ref_itens r JOIN ref_tabelas t ON t.id = r.tabela_id
          WHERE t.empresa_id = $1 AND r.tipo = 'composicao'`,
        [empresaId],
      );
      return r.rows.map((x) => ({ id: x.id as string, tabelaId: x.tabela_id as string, tabela: x.tabela as string, fonte: x.fonte as string, codigo: x.codigo as string, descricao: x.descricao as string, unidade: x.unidade as string }));
    }

    /**
     * Lê as tabelas de um HTML estático (quantitativos de projeto exportados) e sugere composições já cadastradas, pela
     * mesma conciliação da leitura por IA. Não executa script e não grava nada: o usuário confirma na planilha.
     */
    const corpoPostObrasLeituraHtml = z.object({ arquivo: z.string().min(1), nome: z.string().max(2000).optional().transform((v) => v?.slice(-200)) });
    app.post<{ Params: { id: string } }>('/obras/:id/leitura-html', { bodyLimit: 12 * 1024 * 1024, schema: { body: corpoPostObrasLeituraHtml } }, async (req) => {
      const { arquivo } = corpoPostObrasLeituraHtml.parse(req.body);
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const bytes = Buffer.from(base64Puro(arquivo), 'base64');
      if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new ErroHttp(400, 'Arquivo vazio ou grande demais (máximo 8 MB).');
      const html = bytes.toString('utf8');
      if (!/<(table|html|body)[\s>]/i.test(html)) throw new ErroHttp(400, 'Envie um arquivo HTML.');
      const tabelas = tabelasDoHtml(html);
      const { itens, pendencias } = quantitativosDasTabelas(tabelas);
      if (itens.length === 0 && geraTabelasPorScript(html, tabelas.length))
        pendencias.unshift('Este arquivo monta as tabelas por script (é um visualizador), e o Agrega não executa script de arquivo enviado. Exporte os quantitativos em tabelas HTML simples ou peça uma versão estática do arquivo.');
      const composicoes = await composicoesDaEmpresa(empresaId);
      return {
        obraId: obra.id as string,
        tabelasLidas: tabelas.length,
        itens: itens.map((q) => ({ ...q, candidatas: pontuarCandidatas(q, composicoes) })),
        pendencias,
      };
    });

    /**
     * Lê os quantitativos de um modelo IFC (volume por pavimento e tipo, portas e janelas em unidades) e sugere as
     * composições já cadastradas. Não grava nada: o usuário confere na tela e lança depois.
     */
    const corpoPostObrasLeituraIfc = z.object({ arquivo: z.string().min(1), nome: z.string().max(2000).optional().transform((v) => v?.slice(-200)) });
    // 60 MB de IFC (modelo de estrutura com ligações passa de 40 MB); o corpo vai em base64, um terço maior.
    app.post<{ Params: { id: string } }>('/obras/:id/leitura-ifc', { bodyLimit: 84 * 1024 * 1024, schema: { body: corpoPostObrasLeituraIfc } }, async (req) => {
      const { arquivo } = corpoPostObrasLeituraIfc.parse(req.body);
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const bytes = Buffer.from(base64Puro(arquivo), 'base64');
      if (!bytes.length || bytes.length > 60 * 1024 * 1024) throw new ErroHttp(400, 'Arquivo vazio ou grande demais (máximo 60 MB).');
      if (!bytes.subarray(0, 64).toString('latin1').includes('ISO-10303-21')) throw new ErroHttp(400, 'Envie um arquivo IFC.');
      let lido: Awaited<ReturnType<typeof quantitativosDoIfc>>;
      try {
        lido = await quantitativosDoIfc(new Uint8Array(bytes));
      } catch (e) {
        throw new ErroHttp(400, `Não consegui ler o IFC: ${(e as Error).message}`);
      }
      const composicoes = await composicoesDaEmpresa(empresaId);
      return {
        obraId: obra.id as string,
        itens: lido.itens.map((i) => {
          const q = { servico: 'outro' as const, descricao: i.descricao, unidade: i.unidade, quantidade: i.quantidade, origem: i.pavimento };
          return { ...q, pavimento: i.pavimento, tipo: i.tipo, elementos: i.elementos, candidatas: pontuarCandidatas(q, composicoes) };
        }),
        pendencias: lido.pendencias,
      };
    });

    /** Geometria do IFC para o desenho 3D das telas 4D/5D. A leitura é feita aqui; nada é gravado. */
    const corpoPostIfcGeometria = z.object({ arquivo: z.string().min(1) });
    app.post('/ifc/geometria', { bodyLimit: 40 * 1024 * 1024, schema: { body: corpoPostIfcGeometria } }, async (req) => {
      const { arquivo } = corpoPostIfcGeometria.parse(req.body);
      const bytes = Buffer.from(base64Puro(arquivo), 'base64');
      if (!bytes.length || bytes.length > 30 * 1024 * 1024) throw new ErroHttp(400, 'Arquivo vazio ou grande demais (máximo 30 MB).');
      if (!bytes.subarray(0, 64).toString('latin1').includes('ISO-10303-21')) throw new ErroHttp(400, 'Envie um arquivo IFC.');
      try {
        return await geometriaDoIfc(new Uint8Array(bytes));
      } catch (e) {
        throw new ErroHttp(400, `Não consegui ler o IFC: ${(e as Error).message}`);
      }
    });

    /** Modelo 3D convertido (.agrega3d) guardado na obra: dados do arquivo, sem o conteúdo. */
    app.get<{ Params: { id: string } }>('/obras/:id/modelo-3d', async (req) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const m = (
        await banco.query(
          `SELECT m.nome, m.tamanho, m.enviado_em, u.nome AS enviado_por
             FROM obra_modelos_3d m LEFT JOIN usuarios u ON u.id = m.enviado_por_id
            WHERE m.obra_id = $1 AND m.empresa_id = $2`,
          [req.params.id, empresaId],
        )
      ).rows[0];
      return { modelo: m ? { nome: m.nome as string, tamanho: m.tamanho as number, enviadoEm: m.enviado_em, enviadoPor: m.enviado_por as string | null } : null };
    });

    app.get<{ Params: { id: string } }>('/obras/:id/modelo-3d/arquivo', async (req, reply) => {
      const empresaId = empresaDo(req);
      await obraDaEmpresa(banco, empresaId, req.params.id);
      const m = (await banco.query('SELECT conteudo FROM obra_modelos_3d WHERE obra_id = $1 AND empresa_id = $2', [req.params.id, empresaId])).rows[0];
      if (!m) throw naoEncontrado('Modelo 3D');
      reply.header('Content-Type', 'application/octet-stream').header('Cache-Control', 'private, no-store');
      return reply.send(m.conteudo);
    });

    /** Guarda o modelo na obra; enviar de novo substitui o anterior. O IFC não vem: só o arquivo já convertido. */
    const corpoPutObrasModelo3d = z.object({ arquivo: z.string().min(1), nome: z.string().trim().min(1).max(2000).transform((v) => v.slice(-200)) });
    app.put<{ Params: { id: string } }>('/obras/:id/modelo-3d', { bodyLimit: 28 * 1024 * 1024, schema: { body: corpoPutObrasModelo3d } }, async (req) => {
      const empresaId = empresaDo(req);
      const d = corpoPutObrasModelo3d.parse(req.body);
      const bytes = Buffer.from(base64Puro(d.arquivo), 'base64');
      if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new ErroHttp(400, 'Arquivo vazio ou grande demais (máximo 20 MB).');
      if (!ehModelo3d(bytes)) throw new ErroHttp(400, 'Envie um modelo convertido (.agrega3d). Se ele foi gerado por uma versão antiga, converta o IFC de novo.');
      await emTransacao(banco, async (c) => {
        await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query(
          `INSERT INTO obra_modelos_3d (obra_id, empresa_id, nome, tamanho, conteudo, enviado_por_id)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (obra_id) DO UPDATE SET nome = EXCLUDED.nome, tamanho = EXCLUDED.tamanho, conteudo = EXCLUDED.conteudo,
             enviado_por_id = EXCLUDED.enviado_por_id, enviado_em = now()`,
          [req.params.id, empresaId, d.nome, bytes.length, bytes, req.usuario!.id],
        );
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'criar', entidade: 'obra_modelos_3d', entidadeId: req.params.id, depois: { nome: d.nome, tamanho: bytes.length } });
      });
      return { ok: true };
    });

    app.delete<{ Params: { id: string } }>('/obras/:id/modelo-3d', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        await obraDaEmpresa(c, empresaId, req.params.id);
        const r = await c.query('DELETE FROM obra_modelos_3d WHERE obra_id = $1 AND empresa_id = $2 RETURNING nome', [req.params.id, empresaId]);
        if (!r.rowCount) throw naoEncontrado('Modelo 3D');
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'obra_modelos_3d', entidadeId: req.params.id, antes: { nome: r.rows[0].nome } });
      });
      return { ok: true };
    });

    /** Lê o PDF do projeto pela IA e sugere composições já cadastradas. Não grava nada: o usuário confirma na planilha. */
    const corpoPostObrasLeituraProjeto = z.object({ arquivo: z.string().min(1), nome: z.string().max(2000).optional().transform((v) => v?.slice(-200)) });
    app.post<{ Params: { id: string } }>('/obras/:id/leitura-projeto', { config: LIMITE_IA, bodyLimit: 24 * 1024 * 1024, schema: { body: corpoPostObrasLeituraProjeto } }, async (req) => {
      const { arquivo, nome } = corpoPostObrasLeituraProjeto.parse(req.body);
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      if (!iaDisponivel()) throw new ErroHttp(503, 'A leitura por IA não está configurada. Lance os quantitativos manualmente.');
      if (!ehPdfBase64(arquivo)) throw new ErroHttp(400, 'Envie o projeto em PDF.');
      const bytes = Buffer.from(base64Puro(arquivo), 'base64');
      if (bytes.length > 20 * 1024 * 1024) throw new ErroHttp(400, 'Arquivo grande demais (máximo 20 MB).');
      const r = await chamarIaComFerramenta({
        bloco: blocoDocumento(bytes, 'application/pdf'),
        instrucao: instrucaoQuantitativos(nome),
        ferramenta: FERRAMENTA_QUANTITATIVOS,
        maxTokens: 3000,
      });
      const { itens, pendencias } = lerQuantitativos(r);
      const composicoes = await composicoesDaEmpresa(empresaId);
      return {
        obraId: obra.id as string,
        itens: itens.map((q) => ({ ...q, candidatas: pontuarCandidatas(q, composicoes) })),
        pendencias,
      };
    });

    const esquemaLinhaPlanilha = z.object({
      nivel: z.enum(NIVEIS_PLANILHA),
      // null: raiz; ausente: automático (última linha acima de nível mais alto).
      paiId: z.string().regex(UUID).nullable().optional(),
      descricao: z.string().trim().max(200).optional().default(''),
      itemId: z.string().regex(UUID).nullable().optional(),
      quantidade: z.number().positive('A quantidade precisa ser maior que zero.').nullable().optional(),
    });

    /** Confere o serviço (da obra, composição) e devolve a descrição dele. */
    async function servicoDaObra(c: Cliente, obraId: string, itemId: string) {
      const item = (await c.query('SELECT id, tipo, obra_id, descricao FROM obra_itens WHERE id = $1', [itemId])).rows[0];
      const erro = erroItemOrcamento(item ? { tipo: item.tipo, obraId: item.obra_id } : null, obraId);
      if (erro) throw new ErroHttp(400, erro);
      return item.descricao as string;
    }

    app.post<{ Params: { id: string } }>('/obras/:id/planilha', { schema: { body: esquemaLinhaPlanilha } }, async (req, reply) => {
      const d = esquemaLinhaPlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const erroServ = erroServicoNaLinha(d.nivel, !!d.itemId);
        if (erroServ) throw new ErroHttp(400, erroServ);
        if (d.itemId && !d.quantidade) throw new ErroHttp(400, 'Informe a quantidade do serviço.');
        const existentes = (await c.query('SELECT id, nivel, codigo FROM eap_nos WHERE obra_id = $1', [obra.id])).rows as { id: string; nivel: NivelPlanilha; codigo: string }[];
        const paiId = d.paiId === undefined ? paiAutomatico(existentes, d.nivel) : d.paiId;
        const pai = paiId ? existentes.find((n) => n.id === paiId) : null;
        if (paiId && !pai) throw naoEncontrado('Linha de cima');
        const erroPai = erroPaiPlanilha(pai?.nivel ?? null, d.nivel);
        if (erroPai) throw new ErroHttp(400, erroPai);
        let descricao = d.descricao;
        if (d.itemId) {
          const descServico = await servicoDaObra(c, obra.id, d.itemId);
          if (!descricao) descricao = descServico;
        }
        if (descricao.length < 2) throw new ErroHttp(400, 'Descreva a linha.');
        const irmaos = (await c.query('SELECT codigo FROM eap_nos WHERE obra_id = $1 AND pai_id IS NOT DISTINCT FROM $2', [obra.id, pai?.id ?? null])).rows as { codigo: string }[];
        const maior = irmaos.reduce((m, x) => Math.max(m, Number(x.codigo.split('.').pop())), 0);
        const no = (
          await c.query('INSERT INTO eap_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1,$2,$3,$4,$5) RETURNING id', [obra.id, pai?.id ?? null, d.nivel, codigoDoNo(pai?.codigo ?? null, maior), descricao])
        ).rows[0];
        if (d.itemId && d.quantidade) {
          const ordem = (await c.query('SELECT coalesce(max(ordem), 0) + 1 AS n FROM orcamento_itens WHERE obra_id = $1', [obra.id])).rows[0].n;
          await c.query('INSERT INTO orcamento_itens (obra_id, eap_no_id, obra_item_id, quantidade, ordem) VALUES ($1,$2,$3,$4,$5)', [obra.id, no.id, d.itemId, d.quantidade, ordem]);
        }
        return no.id as string;
      });
      reply.code(201);
      return { id };
    });

    const corpoPutObrasPlanilha = z
    .object({
      descricao: z.string().trim().min(2, 'Descreva a linha.').max(200).optional(),
      nivel: z.enum(NIVEIS_PLANILHA).optional(),
      // Linha de cima: null leva a linha para a raiz; ausente mantém o pai atual.
      paiId: z.string().regex(UUID).nullable().optional(),
      // null retira o serviço da Tarefa.
      itemId: z.string().regex(UUID).nullable().optional(),
      quantidade: z.number().positive('A quantidade precisa ser maior que zero.').optional(),
    });
    app.put<{ Params: { id: string; noId: string } }>('/obras/:id/planilha/:noId', { schema: { body: corpoPutObrasPlanilha } }, async (req) => {
      const d = corpoPutObrasPlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha:${obra.id}`]);
        const nos = (await c.query('SELECT id, pai_id, codigo, nivel FROM eap_nos WHERE obra_id = $1', [obra.id])).rows.map((n) => ({
          id: n.id as string,
          paiId: (n.pai_id as string | null) ?? null,
          codigo: n.codigo as string,
          nivel: n.nivel as NivelPlanilha,
        }));
        const no = nos.find((n) => n.id === req.params.noId);
        if (!no) throw naoEncontrado('Linha da planilha');
        if (d.descricao !== undefined) await c.query('UPDATE eap_nos SET descricao = $2 WHERE id = $1', [no.id, d.descricao]);
        let linha = (await c.query('SELECT id, quantidade FROM orcamento_itens WHERE eap_no_id = $1', [no.id])).rows[0];
        if (d.itemId === null && linha) {
          await c.query('DELETE FROM orcamento_itens WHERE id = $1', [linha.id]);
          linha = undefined;
        }
        const novoNivel = d.nivel ?? no.nivel;
        const novoPaiId = d.paiId !== undefined ? d.paiId : no.paiId;
        const mudaPai = novoPaiId !== no.paiId;
        const mudaNivel = novoNivel !== no.nivel;
        if (mudaPai || mudaNivel) {
          const pai = novoPaiId ? nos.find((n) => n.id === novoPaiId) : undefined;
          if (novoPaiId && !pai) throw naoEncontrado('Linha de cima');
          if (novoPaiId && subarvore(nos, [no.id]).has(novoPaiId)) throw new ErroHttp(400, 'A linha não pode ficar dentro dela mesma nem de uma linha abaixo dela.');
          if (mudaNivel) {
            const filhos = nos.filter((n) => n.paiId === no.id).map((n) => n.nivel);
            const erroNivel = erroMudarNivel(pai?.nivel ?? null, novoNivel, filhos, !!linha && !d.itemId);
            if (erroNivel) throw new ErroHttp(400, erroNivel);
          } else {
            const erroPai = erroPaiPlanilha(pai?.nivel ?? null, no.nivel);
            if (erroPai) throw new ErroHttp(400, erroPai);
          }
          if (mudaNivel) {
            await c.query('UPDATE eap_nos SET nivel = $2 WHERE id = $1', [no.id, novoNivel]);
            no.nivel = novoNivel;
          }
          if (mudaPai) {
            await c.query('UPDATE eap_nos SET pai_id = $2 WHERE id = $1', [no.id, novoPaiId]);
            await gravarCodigos(c, obra.id, reposicionarLinha(nos, no.id, novoPaiId));
          }
        }
        if (d.itemId === null) {
          // serviço já retirado acima
        } else if (d.itemId) {
          const erroServ = erroServicoNaLinha(no.nivel, true);
          if (erroServ) throw new ErroHttp(400, erroServ);
          await servicoDaObra(c, obra.id, d.itemId);
          const quantidade = d.quantidade ?? (linha ? Number(linha.quantidade) : null);
          if (!quantidade) throw new ErroHttp(400, 'Informe a quantidade do serviço.');
          if (linha) await c.query('UPDATE orcamento_itens SET obra_item_id = $2, quantidade = $3 WHERE id = $1', [linha.id, d.itemId, quantidade]);
          else {
            const ordem = (await c.query('SELECT coalesce(max(ordem), 0) + 1 AS n FROM orcamento_itens WHERE obra_id = $1', [obra.id])).rows[0].n;
            await c.query('INSERT INTO orcamento_itens (obra_id, eap_no_id, obra_item_id, quantidade, ordem) VALUES ($1,$2,$3,$4,$5)', [obra.id, no.id, d.itemId, quantidade, ordem]);
          }
        } else if (d.quantidade !== undefined) {
          if (!linha) throw new ErroHttp(400, 'Esta linha não tem serviço.');
          await c.query('UPDATE orcamento_itens SET quantidade = $2 WHERE id = $1', [linha.id, d.quantidade]);
        }
      });
      return { ok: true };
    });

    /** Grava a nova numeração (em dois passos, por causa do código único por obra). */
    async function gravarCodigos(c: Cliente, obraId: string, codigos: Map<string, string>) {
      const atuais = (await c.query('SELECT id, codigo FROM eap_nos WHERE obra_id = $1', [obraId])).rows as { id: string; codigo: string }[];
      const mudam = atuais.filter((n) => codigos.has(n.id) && codigos.get(n.id) !== n.codigo);
      if (!mudam.length) return;
      const ids = mudam.map((n) => n.id);
      await c.query(`UPDATE eap_nos SET codigo = 'tmp-' || id::text WHERE id = ANY($1::uuid[])`, [ids]);
      await c.query('UPDATE eap_nos n SET codigo = x.codigo FROM unnest($1::uuid[], $2::text[]) AS x(id, codigo) WHERE n.id = x.id', [ids, mudam.map((n) => codigos.get(n.id)!)]);
    }

    // Setas da planilha: a linha troca de lugar com a irmã de cima ou de baixo, levando junto as linhas de baixo dela.
    const corpoPostObrasPlanilhaMover = z.object({ direcao: z.enum(['cima', 'baixo']) });
    app.post<{ Params: { id: string; noId: string } }>('/obras/:id/planilha/:noId/mover', { schema: { body: corpoPostObrasPlanilhaMover } }, async (req) => {
      const d = corpoPostObrasPlanilhaMover.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha:${obra.id}`]);
        const nos = (await c.query('SELECT id, pai_id, codigo FROM eap_nos WHERE obra_id = $1', [obra.id])).rows.map((n) => ({ id: n.id as string, paiId: (n.pai_id as string | null) ?? null, codigo: n.codigo as string }));
        if (!nos.some((n) => n.id === req.params.noId)) throw naoEncontrado('Linha da planilha');
        const codigos = moverLinha(nos, req.params.noId, d.direcao);
        if (!codigos) throw new ErroHttp(400, d.direcao === 'cima' ? 'Esta linha já é a primeira do seu grupo.' : 'Esta linha já é a última do seu grupo.');
        await gravarCodigos(c, obra.id, codigos);
      });
      return { ok: true };
    });

    app.delete<{ Params: { id: string; noId: string } }>('/obras/:id/planilha/:noId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const no = (await c.query('SELECT id FROM eap_nos WHERE id = $1 AND obra_id = $2', [req.params.noId, obra.id])).rows[0];
        if (!no) throw naoEncontrado('Linha da planilha');
        if ((await c.query('SELECT 1 FROM eap_nos WHERE pai_id = $1 LIMIT 1', [no.id])).rowCount) throw new ErroHttp(409, 'Esta linha tem linhas abaixo dela. Exclua-as antes.');
        if ((await c.query('SELECT 1 FROM obra_necessidades WHERE eap_no_id = $1 LIMIT 1', [no.id])).rowCount) throw new ErroHttp(409, 'Esta linha tem insumos apropriados. Retire-os antes.');
        if ((await c.query('SELECT 1 FROM obra_atividades WHERE eap_no_id = $1 LIMIT 1', [no.id])).rowCount) throw new ErroHttp(409, 'Esta linha tem atividades no planejamento. Retire-as antes.');
        // O serviço da Tarefa sai junto (orcamento_itens apaga em cascata com o nó). Depois, a numeração fecha o buraco.
        await c.query('DELETE FROM eap_nos WHERE id = $1', [no.id]);
        const nos = (await c.query('SELECT id, pai_id, codigo FROM eap_nos WHERE obra_id = $1', [obra.id])).rows.map((n) => ({ id: n.id as string, paiId: (n.pai_id as string | null) ?? null, codigo: n.codigo as string }));
        await gravarCodigos(c, obra.id, renumerar(nos));
      });
      return { ok: true };
    });

    // Linhas marcadas na planilha: copiar (cada cópia entra logo depois da original, com o que está abaixo dela) e excluir.
    const corpoLotePlanilha = z.object({ ids: z.array(z.string().regex(UUID)).min(1, 'Marque ao menos uma linha.').max(500) });

    /** Cola as linhas da área de transferência logo acima da linha escolhida (no mesmo pai dela). */
    const corpoColarPlanilha = z.object({
      ids: z.array(z.string().regex(UUID)).min(1, 'Copie ao menos uma linha.').max(500),
      antesDeId: z.string().regex(UUID),
    });
    app.post<{ Params: { id: string } }>('/obras/:id/planilha/colar', { schema: { body: corpoColarPlanilha } }, async (req) => {
      const d = corpoColarPlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha:${obra.id}`]);
        const nos = (await c.query('SELECT id, pai_id, codigo, nivel, descricao FROM eap_nos WHERE obra_id = $1', [obra.id])).rows as { id: string; pai_id: string | null; codigo: string; nivel: NivelPlanilha; descricao: string }[];
        const porId = new Map(nos.map((n) => [n.id, n]));
        const alvo = porId.get(d.antesDeId);
        if (!alvo || d.ids.some((id) => !porId.has(id))) throw naoEncontrado('Linha da planilha');
        const paiNivel = alvo.pai_id ? porId.get(alvo.pai_id)!.nivel : null;
        const { copias, codigos } = planejarColagem(
          nos.map((n) => ({ id: n.id, paiId: n.pai_id, codigo: n.codigo, nivel: n.nivel })),
          d.ids,
          d.antesDeId,
          () => randomUUID(),
        );
        // Só as cópias de topo ficam no pai da linha de destino: elas precisam de um nível mais baixo que o dele.
        for (const k of copias) {
          if (k.paiId !== alvo.pai_id) continue;
          const erro = erroPaiPlanilha(paiNivel, k.nivel);
          if (erro) throw new ErroHttp(400, erro);
        }
        const servicos = (await c.query('SELECT eap_no_id, obra_item_id, quantidade FROM orcamento_itens WHERE obra_id = $1 ORDER BY ordem', [obra.id])).rows as { eap_no_id: string; obra_item_id: string; quantidade: number }[];
        const servicoDe = new Map(servicos.map((x) => [x.eap_no_id, x]));
        let ordem = Number((await c.query('SELECT coalesce(max(ordem), 0) AS n FROM orcamento_itens WHERE obra_id = $1', [obra.id])).rows[0].n);
        for (const k of copias) {
          await c.query('INSERT INTO eap_nos (id, obra_id, pai_id, nivel, codigo, descricao) VALUES ($1,$2,$3,$4,$5,$6)', [k.id, obra.id, k.paiId, k.nivel, `tmp-${k.id}`, porId.get(k.origemId)!.descricao]);
          const s = servicoDe.get(k.origemId);
          if (s) {
            ordem += 1;
            await c.query('INSERT INTO orcamento_itens (obra_id, eap_no_id, obra_item_id, quantidade, ordem) VALUES ($1,$2,$3,$4,$5)', [obra.id, k.id, s.obra_item_id, s.quantidade, ordem]);
          }
        }
        await gravarCodigos(c, obra.id, codigos);
        return { coladas: copias.length };
      });
    });

    app.post<{ Params: { id: string } }>('/obras/:id/planilha/excluir-lote', { schema: { body: corpoLotePlanilha } }, async (req) => {
      const d = corpoLotePlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha:${obra.id}`]);
        const nos = (await c.query('SELECT id, pai_id, codigo FROM eap_nos WHERE obra_id = $1', [obra.id])).rows.map((n) => ({
          id: n.id as string,
          paiId: (n.pai_id as string | null) ?? null,
          codigo: n.codigo as string,
        }));
        if (d.ids.some((id) => !nos.some((n) => n.id === id))) throw naoEncontrado('Linha da planilha');
        // Sai a linha marcada e tudo o que está abaixo dela (serviços lançados saem junto).
        const saem = [...subarvore(nos, d.ids)];
        if ((await c.query('SELECT 1 FROM obra_necessidades WHERE eap_no_id = ANY($1::uuid[]) LIMIT 1', [saem])).rowCount) throw new ErroHttp(409, 'Alguma linha marcada (ou abaixo dela) tem insumos apropriados. Retire-os antes.');
        if ((await c.query('SELECT 1 FROM obra_atividades WHERE eap_no_id = ANY($1::uuid[]) LIMIT 1', [saem])).rowCount) throw new ErroHttp(409, 'Alguma linha marcada (ou abaixo dela) tem atividades no planejamento. Retire-as antes.');
        await c.query('DELETE FROM eap_nos WHERE id = ANY($1::uuid[])', [saem]);
        const sobram = new Set(saem);
        await gravarCodigos(c, obra.id, renumerar(nos.filter((n) => !sobram.has(n.id))));
        return { excluidas: saem.length };
      });
    });

    // ---------------------------------------------------------------- planilha de custos indiretos
    // Mesma montagem do custo direto (Obra, Etapa, Sub Etapa e Tarefa com serviço da obra e quantidade), em tabelas próprias.
    // Sem BDI: o custo indireto entra na formação do preço (composição) e o BDI sai dela.

    async function linhasIndiretas(c: Cliente, obraId: string) {
      const r = await c.query(
        `SELECT n.id, n.pai_id, n.nivel, n.codigo, n.descricao,
                q.id AS linha_id, q.quantidade, oi.id AS item_id, oi.codigo AS item_codigo, oi.descricao AS item_descricao,
                oi.unidade, ${precoObra('oi')} AS custo
           FROM indireto_nos n
           LEFT JOIN indireto_itens q ON q.no_id = n.id
           LEFT JOIN obra_itens oi ON oi.id = q.obra_item_id
          WHERE n.obra_id = $1`,
        [obraId],
      );
      return r.rows
        .map((x) => ({
          id: x.id as string,
          paiId: (x.pai_id as string | null) ?? null,
          nivel: x.nivel as NivelPlanilha,
          codigo: x.codigo as string,
          descricao: x.descricao as string,
          servico: x.linha_id
            ? {
                linhaId: x.linha_id as string,
                itemId: x.item_id as string,
                codigo: x.item_codigo as string,
                descricaoServico: x.item_descricao as string,
                unidade: x.unidade as string,
                quantidade: Number(x.quantidade),
                custoUnitario: reais(x.custo) ?? 0,
              }
            : null,
        }))
        .sort((a, b) => compararCodigo(a.codigo, b.codigo));
    }

    app.get<{ Params: { id: string } }>('/obras/:id/planilha-indireta', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const linhas = await linhasIndiretas(banco, obra.id);
      const valor = (l: (typeof linhas)[number]) => (l.servico ? r2(l.servico.quantidade * l.servico.custoUnitario) : 0);
      const totais = totaisPlanilha(linhas.map((l) => ({ id: l.id, paiId: l.paiId, valor: valor(l) })));
      return {
        precoTotal: r2(linhas.reduce((t, l) => t + valor(l), 0)),
        linhas: linhas.map((l) => ({ ...l, servico: l.servico && { ...l.servico, precoUnitario: l.servico.custoUnitario }, precoTotal: totais.get(l.id) ?? 0 })),
      };
    });

    /**
     * Orçado × realizado do custo indireto: cada tarefa da planilha de indiretos com o orçado (quantidade × custo, sem BDI),
     * o contratado (contratos não cancelados) e o medido (medições aprovadas), somados em etapas e subetapas.
     * O realizado vem dos itens de contrato ligados à tarefa (solicitação de serviço com custo indireto).
     */
    app.get<{ Params: { id: string } }>('/obras/:id/relatorio-indireto', async (req) => {
      const empresaId = empresaDo(req);
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      const linhas = await linhasIndiretas(banco, obra.id);
      const contratos = await banco.query(
        `SELECT ci.indireto_no_id AS no, sum(ci.quantidade) AS q, sum(ci.quantidade * ci.preco_unitario_centavos) AS v
           FROM contratos_itens ci JOIN contratos k ON k.id = ci.contrato_id
          WHERE k.obra_id = $1 AND k.empresa_id = $2 AND k.status <> 'cancelado' AND ci.indireto_no_id IS NOT NULL
          GROUP BY ci.indireto_no_id`,
        [obra.id, empresaId],
      );
      const medicoes = await banco.query(
        `SELECT ci.indireto_no_id AS no, sum(mi.quantidade) AS q, sum(mi.valor_centavos) AS v
           FROM medicoes_itens mi JOIN medicoes m ON m.id = mi.medicao_id
                JOIN contratos_itens ci ON ci.id = mi.contrato_item_id JOIN contratos k ON k.id = ci.contrato_id
          WHERE k.obra_id = $1 AND k.empresa_id = $2 AND m.status = 'aprovada' AND ci.indireto_no_id IS NOT NULL
          GROUP BY ci.indireto_no_id`,
        [obra.id, empresaId],
      );
      const soma = (rows: { no: string; q: string; v: string }[]) => new Map(rows.map((x) => [x.no, { quantidade: Number(x.q), valor: Number(x.v) / 100 }]));
      const contratado = soma(contratos.rows);
      const medido = soma(medicoes.rows);
      const base = linhas.map((l) => ({
        orcado: l.servico ? r2(l.servico.quantidade * l.servico.custoUnitario) : 0,
        contratado: contratado.get(l.id)?.valor ?? 0,
        medido: medido.get(l.id)?.valor ?? 0,
      }));
      const totalDe = (campo: 'orcado' | 'contratado' | 'medido') => totaisPlanilha(linhas.map((l, i) => ({ id: l.id, paiId: l.paiId, valor: base[i]![campo] })));
      const orcadoT = totalDe('orcado');
      const contratadoT = totalDe('contratado');
      const medidoT = totalDe('medido');
      const saida = linhas.map((l) => {
        const o = orcadoT.get(l.id) ?? 0;
        const c = contratadoT.get(l.id) ?? 0;
        const m = medidoT.get(l.id) ?? 0;
        return {
          id: l.id,
          nivel: l.nivel,
          codigo: l.codigo,
          descricao: l.descricao,
          servico: l.servico && {
            codigo: l.servico.codigo,
            descricao: l.servico.descricaoServico,
            unidade: l.servico.unidade,
            quantidade: l.servico.quantidade,
            quantidadeContratada: contratado.get(l.id)?.quantidade ?? 0,
            quantidadeMedida: medido.get(l.id)?.quantidade ?? 0,
          },
          orcado: o,
          contratado: c,
          medido: m,
          /** Orçado que ainda não foi contratado (negativo = contratado acima do orçado). */
          saldo: r2(o - c),
          /** Contratado que ainda não foi medido. */
          aMedir: r2(c - m),
          percentualContratado: o > 0 ? r2((c / o) * 100) : null,
          percentualMedido: o > 0 ? r2((m / o) * 100) : null,
          acimaOrcado: c > o + 0.005,
        };
      });
      const raizes = linhas.map((l, i) => (l.paiId === null ? i : -1)).filter((i) => i >= 0);
      const somaRaizes = (campo: 'orcado' | 'contratado' | 'medido') => r2(raizes.reduce((t, i) => t + (saida[i]![campo] ?? 0), 0));
      const orcado = somaRaizes('orcado');
      const contratadoTotal = somaRaizes('contratado');
      const medidoTotal = somaRaizes('medido');
      return {
        obra: { id: obra.id, codigo: obra.codigo, nome: obra.nome, endereco: obra.endereco, cidade: obra.cidade, uf: obra.uf, responsavel: obra.responsavel },
        totais: {
          orcado,
          contratado: contratadoTotal,
          medido: medidoTotal,
          saldo: r2(orcado - contratadoTotal),
          aMedir: r2(contratadoTotal - medidoTotal),
          percentualContratado: orcado > 0 ? r2((contratadoTotal / orcado) * 100) : null,
          percentualMedido: orcado > 0 ? r2((medidoTotal / orcado) * 100) : null,
        },
        linhas: saida,
      };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/planilha-indireta', { schema: { body: esquemaLinhaPlanilha } }, async (req, reply) => {
      const d = esquemaLinhaPlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      const id = await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha-indireta:${obra.id}`]);
        const erroServ = erroServicoNaLinha(d.nivel, !!d.itemId);
        if (erroServ) throw new ErroHttp(400, erroServ);
        if (d.itemId && !d.quantidade) throw new ErroHttp(400, 'Informe a quantidade do serviço.');
        const existentes = (await c.query('SELECT id, nivel, codigo FROM indireto_nos WHERE obra_id = $1', [obra.id])).rows as { id: string; nivel: NivelPlanilha; codigo: string }[];
        const paiId = d.paiId === undefined ? paiAutomatico(existentes, d.nivel) : d.paiId;
        const pai = paiId ? existentes.find((n) => n.id === paiId) : null;
        if (paiId && !pai) throw naoEncontrado('Linha de cima');
        const erroPai = erroPaiPlanilha(pai?.nivel ?? null, d.nivel);
        if (erroPai) throw new ErroHttp(400, erroPai);
        let descricao = d.descricao;
        if (d.itemId) {
          const descServico = await servicoDaObra(c, obra.id, d.itemId);
          if (!descricao) descricao = descServico;
        }
        if (descricao.length < 2) throw new ErroHttp(400, 'Descreva a linha.');
        const irmaos = (await c.query('SELECT codigo FROM indireto_nos WHERE obra_id = $1 AND pai_id IS NOT DISTINCT FROM $2', [obra.id, pai?.id ?? null])).rows as { codigo: string }[];
        const maior = irmaos.reduce((m, x) => Math.max(m, Number(x.codigo.split('.').pop())), 0);
        const no = (
          await c.query('INSERT INTO indireto_nos (obra_id, pai_id, nivel, codigo, descricao) VALUES ($1,$2,$3,$4,$5) RETURNING id', [obra.id, pai?.id ?? null, d.nivel, codigoDoNo(pai?.codigo ?? null, maior), descricao])
        ).rows[0];
        if (d.itemId && d.quantidade) {
          const ordem = (await c.query('SELECT coalesce(max(ordem), 0) + 1 AS n FROM indireto_itens WHERE obra_id = $1', [obra.id])).rows[0].n;
          await c.query('INSERT INTO indireto_itens (obra_id, no_id, obra_item_id, quantidade, ordem) VALUES ($1,$2,$3,$4,$5)', [obra.id, no.id, d.itemId, d.quantidade, ordem]);
        }
        return no.id as string;
      });
      reply.code(201);
      return { id };
    });

    /** Grava a nova numeração dos custos indiretos (em dois passos, por causa do código único por obra). */
    async function gravarCodigosIndiretos(c: Cliente, obraId: string, codigos: Map<string, string>) {
      const atuais = (await c.query('SELECT id, codigo FROM indireto_nos WHERE obra_id = $1', [obraId])).rows as { id: string; codigo: string }[];
      const mudam = atuais.filter((n) => codigos.has(n.id) && codigos.get(n.id) !== n.codigo);
      if (!mudam.length) return;
      const ids = mudam.map((n) => n.id);
      await c.query(`UPDATE indireto_nos SET codigo = 'tmp-' || id::text WHERE id = ANY($1::uuid[])`, [ids]);
      await c.query('UPDATE indireto_nos n SET codigo = x.codigo FROM unnest($1::uuid[], $2::text[]) AS x(id, codigo) WHERE n.id = x.id', [ids, mudam.map((n) => codigos.get(n.id)!)]);
    }
    const nosIndiretos = async (c: Cliente, obraId: string) =>
      (await c.query('SELECT id, pai_id, codigo, nivel, descricao FROM indireto_nos WHERE obra_id = $1', [obraId])).rows.map((n) => ({
        id: n.id as string,
        paiId: (n.pai_id as string | null) ?? null,
        codigo: n.codigo as string,
        nivel: n.nivel as NivelPlanilha,
        descricao: n.descricao as string,
      }));

    app.put<{ Params: { id: string; noId: string } }>('/obras/:id/planilha-indireta/:noId', { schema: { body: corpoPutObrasPlanilha } }, async (req) => {
      const d = corpoPutObrasPlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha-indireta:${obra.id}`]);
        const nos = await nosIndiretos(c, obra.id);
        const no = nos.find((n) => n.id === req.params.noId);
        if (!no) throw naoEncontrado('Linha da planilha');
        if (d.descricao !== undefined) await c.query('UPDATE indireto_nos SET descricao = $2 WHERE id = $1', [no.id, d.descricao]);
        let linha = (await c.query('SELECT id, quantidade FROM indireto_itens WHERE no_id = $1', [no.id])).rows[0];
        if (d.itemId === null && linha) {
          await c.query('DELETE FROM indireto_itens WHERE id = $1', [linha.id]);
          linha = undefined;
        }
        const novoNivel = d.nivel ?? no.nivel;
        const novoPaiId = d.paiId !== undefined ? d.paiId : no.paiId;
        const mudaPai = novoPaiId !== no.paiId;
        const mudaNivel = novoNivel !== no.nivel;
        if (mudaPai || mudaNivel) {
          const pai = novoPaiId ? nos.find((n) => n.id === novoPaiId) : undefined;
          if (novoPaiId && !pai) throw naoEncontrado('Linha de cima');
          if (novoPaiId && subarvore(nos, [no.id]).has(novoPaiId)) throw new ErroHttp(400, 'A linha não pode ficar dentro dela mesma nem de uma linha abaixo dela.');
          if (mudaNivel) {
            const filhos = nos.filter((n) => n.paiId === no.id).map((n) => n.nivel);
            const erroNivel = erroMudarNivel(pai?.nivel ?? null, novoNivel, filhos, !!linha && !d.itemId);
            if (erroNivel) throw new ErroHttp(400, erroNivel);
          } else {
            const erroPai = erroPaiPlanilha(pai?.nivel ?? null, no.nivel);
            if (erroPai) throw new ErroHttp(400, erroPai);
          }
          if (mudaNivel) {
            await c.query('UPDATE indireto_nos SET nivel = $2 WHERE id = $1', [no.id, novoNivel]);
            no.nivel = novoNivel;
          }
          if (mudaPai) {
            await c.query('UPDATE indireto_nos SET pai_id = $2 WHERE id = $1', [no.id, novoPaiId]);
            await gravarCodigosIndiretos(c, obra.id, reposicionarLinha(nos, no.id, novoPaiId));
          }
        }
        if (d.itemId === null) {
          // serviço já retirado acima
        } else if (d.itemId) {
          const erroServ = erroServicoNaLinha(no.nivel, true);
          if (erroServ) throw new ErroHttp(400, erroServ);
          await servicoDaObra(c, obra.id, d.itemId);
          const quantidade = d.quantidade ?? (linha ? Number(linha.quantidade) : null);
          if (!quantidade) throw new ErroHttp(400, 'Informe a quantidade do serviço.');
          if (linha) await c.query('UPDATE indireto_itens SET obra_item_id = $2, quantidade = $3 WHERE id = $1', [linha.id, d.itemId, quantidade]);
          else {
            const ordem = (await c.query('SELECT coalesce(max(ordem), 0) + 1 AS n FROM indireto_itens WHERE obra_id = $1', [obra.id])).rows[0].n;
            await c.query('INSERT INTO indireto_itens (obra_id, no_id, obra_item_id, quantidade, ordem) VALUES ($1,$2,$3,$4,$5)', [obra.id, no.id, d.itemId, quantidade, ordem]);
          }
        } else if (d.quantidade !== undefined) {
          if (!linha) throw new ErroHttp(400, 'Esta linha não tem serviço.');
          await c.query('UPDATE indireto_itens SET quantidade = $2 WHERE id = $1', [linha.id, d.quantidade]);
        }
      });
      return { ok: true };
    });

    app.post<{ Params: { id: string; noId: string } }>('/obras/:id/planilha-indireta/:noId/mover', { schema: { body: corpoPostObrasPlanilhaMover } }, async (req) => {
      const d = corpoPostObrasPlanilhaMover.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha-indireta:${obra.id}`]);
        const nos = await nosIndiretos(c, obra.id);
        if (!nos.some((n) => n.id === req.params.noId)) throw naoEncontrado('Linha da planilha');
        const codigos = moverLinha(nos, req.params.noId, d.direcao);
        if (!codigos) throw new ErroHttp(400, d.direcao === 'cima' ? 'Esta linha já é a primeira do seu grupo.' : 'Esta linha já é a última do seu grupo.');
        await gravarCodigosIndiretos(c, obra.id, codigos);
      });
      return { ok: true };
    });

    app.delete<{ Params: { id: string; noId: string } }>('/obras/:id/planilha-indireta/:noId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha-indireta:${obra.id}`]);
        const no = (await c.query('SELECT id FROM indireto_nos WHERE id = $1 AND obra_id = $2', [req.params.noId, obra.id])).rows[0];
        if (!no) throw naoEncontrado('Linha da planilha');
        if ((await c.query('SELECT 1 FROM indireto_nos WHERE pai_id = $1 LIMIT 1', [no.id])).rowCount) throw new ErroHttp(409, 'Esta linha tem linhas abaixo dela. Exclua-as antes.');
        if ((await c.query('SELECT 1 FROM solicitacoes_itens WHERE indireto_no_id = $1 UNION ALL SELECT 1 FROM cotacoes_itens WHERE indireto_no_id = $1 UNION ALL SELECT 1 FROM contratos_itens WHERE indireto_no_id = $1 LIMIT 1', [no.id])).rowCount) throw new ErroHttp(409, 'Esta tarefa de custo indireto já foi usada em solicitação ou contrato. Não dá para excluir.');
        await c.query('DELETE FROM indireto_nos WHERE id = $1', [no.id]);
        await gravarCodigosIndiretos(c, obra.id, renumerar(await nosIndiretos(c, obra.id)));
      });
      return { ok: true };
    });

    app.post<{ Params: { id: string } }>('/obras/:id/planilha-indireta/colar', { schema: { body: corpoColarPlanilha } }, async (req) => {
      const d = corpoColarPlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha-indireta:${obra.id}`]);
        const nos = await nosIndiretos(c, obra.id);
        const porId = new Map(nos.map((n) => [n.id, n]));
        const alvo = porId.get(d.antesDeId);
        if (!alvo || d.ids.some((id) => !porId.has(id))) throw naoEncontrado('Linha da planilha');
        const paiNivel = alvo.paiId ? porId.get(alvo.paiId)!.nivel : null;
        const { copias, codigos } = planejarColagem(nos, d.ids, d.antesDeId, () => randomUUID());
        for (const k of copias) {
          if (k.paiId !== alvo.paiId) continue;
          const erro = erroPaiPlanilha(paiNivel, k.nivel);
          if (erro) throw new ErroHttp(400, erro);
        }
        const servicos = (await c.query('SELECT no_id, obra_item_id, quantidade FROM indireto_itens WHERE obra_id = $1 ORDER BY ordem', [obra.id])).rows as { no_id: string; obra_item_id: string; quantidade: number }[];
        const servicoDe = new Map(servicos.map((x) => [x.no_id, x]));
        let ordem = Number((await c.query('SELECT coalesce(max(ordem), 0) AS n FROM indireto_itens WHERE obra_id = $1', [obra.id])).rows[0].n);
        for (const k of copias) {
          await c.query('INSERT INTO indireto_nos (id, obra_id, pai_id, nivel, codigo, descricao) VALUES ($1,$2,$3,$4,$5,$6)', [k.id, obra.id, k.paiId, k.nivel, `tmp-${k.id}`, porId.get(k.origemId)!.descricao]);
          const sv = servicoDe.get(k.origemId);
          if (sv) {
            ordem += 1;
            await c.query('INSERT INTO indireto_itens (obra_id, no_id, obra_item_id, quantidade, ordem) VALUES ($1,$2,$3,$4,$5)', [obra.id, k.id, sv.obra_item_id, sv.quantidade, ordem]);
          }
        }
        await gravarCodigosIndiretos(c, obra.id, codigos);
        return { coladas: copias.length };
      });
    });

    app.post<{ Params: { id: string } }>('/obras/:id/planilha-indireta/excluir-lote', { schema: { body: corpoLotePlanilha } }, async (req) => {
      const d = corpoLotePlanilha.parse(req.body);
      const empresaId = empresaDo(req);
      return emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`planilha-indireta:${obra.id}`]);
        const nos = await nosIndiretos(c, obra.id);
        if (d.ids.some((id) => !nos.some((n) => n.id === id))) throw naoEncontrado('Linha da planilha');
        const saem = [...subarvore(nos, d.ids)];
        await c.query('DELETE FROM indireto_nos WHERE id = ANY($1::uuid[])', [saem]);
        const sobram = new Set(saem);
        await gravarCodigosIndiretos(c, obra.id, renumerar(nos.filter((n) => !sobram.has(n.id))));
        return { excluidas: saem.length };
      });
    });

    // ---------------------------------------------------------------- relatório de orçamento

    /** Insumos (já desdobrados) de cada serviço lançado na planilha, com o preço da obra. */
    async function composicoesDaPlanilha(linhas: { servico: { itemId: string } | null }[]) {
      const composicoes = new Map<string, InsumoComposicaoRel[]>();
      const ids = [...new Set(linhas.flatMap((l) => (l.servico ? [l.servico.itemId] : [])))];
      if (!ids.length) return composicoes;
      const r = await banco.query(
        `SELECT ci.composicao_id, ii.codigo, ii.descricao, ii.unidade, ci.coeficiente, ii.preco_centavos, ii.grupo
           FROM obra_composicao_insumos ci JOIN obra_itens ii ON ii.id = ci.insumo_id
          WHERE ci.composicao_id = ANY($1::uuid[]) ORDER BY ii.descricao`,
        [ids],
      );
      for (const k of r.rows) {
        const l = composicoes.get(k.composicao_id) ?? [];
        l.push({ codigo: k.codigo, descricao: k.descricao, unidade: k.unidade, coeficiente: Number(k.coeficiente), precoUnitario: reais(k.preco_centavos) ?? 0, grupo: k.grupo ?? null });
        composicoes.set(k.composicao_id, l);
      }
      return composicoes;
    }

    // Curva ABC: serviços (preço com BDI) ou insumos (custo direto), do maior para o menor valor, com classes A, B e C.
    // ---------------------------------------------------------------- composição do preço (custos indiretos pela planilha, acessórios, impostos, lucratividade)

    const pctCampo = z.number().min(0, 'O percentual não pode ser negativo.').max(99.99, 'Percentual alto demais.');
    const esquemaComposicao = z.object({
      administracao: pctCampo,
      imprevistos: pctCampo,
      cdi: pctCampo,
      lucro: pctCampo,
      // Só os impostos digitados; o DAS é calculado pelo enquadramento da empresa.
      impostos: z.array(z.object({ descricao: z.string().trim().min(2, 'Descreva o imposto.').max(200), percentual: pctCampo })),
    });

    /**
     * Formação do preço da obra. Impostos: DAS pela faixa do Simples cadastrada na empresa + impostos digitados.
     * Custo financeiro = alíquota do CDI informada. BDI = preço de venda / custo direto - 1.
     */
    async function lerComposicao(c: Cliente, obra: Record<string, any>) {
      const linhas = await linhasPlanilha(c, obra.id);
      const direto = montarRelatorioOrcamento(linhas.map((l) => ({ ...l, servico: l.servico && { ...l.servico } })), 0, false).custoTotal;
      const p = (await c.query('SELECT * FROM obra_composicao_preco WHERE obra_id = $1', [obra.id])).rows[0];
      // Impostos pela empresa escolhida para a obra (grupo); sem escolha, pela empresa logada.
      const emp = obra.empresa_grupo_id
        ? (await c.query('SELECT regime_tributario, simples_anexo, simples_faixa FROM empresas_grupo WHERE id = $1', [obra.empresa_grupo_id])).rows[0]
        : (await c.query('SELECT regime_tributario, simples_anexo, simples_faixa FROM empresas WHERE id = $1', [obra.empresa_id])).rows[0];
      const simples = !emp || emp.regime_tributario === 'simples';
      const indireto = (await linhasIndiretas(c, obra.id)).reduce((t, l) => t + (l.servico ? r2(l.servico.quantidade * l.servico.custoUnitario) : 0), 0);
      const imp = (await c.query('SELECT id, descricao, percentual FROM obra_impostos WHERE obra_id = $1 ORDER BY ordem, criado_em', [obra.id])).rows;
      const percentuais = {
        administracao: Number(p?.administracao_pct ?? 0),
        imprevistos: Number(p?.imprevistos_pct ?? 0),
        cdi: Number(p?.cdi_pct ?? 0),
        lucro: Number(p?.lucro_pct ?? 0),
      };
      const aliquota = aliquotaSimples(emp?.simples_anexo, emp?.simples_faixa === null || emp?.simples_faixa === undefined ? null : Number(emp.simples_faixa));
      const das = {
        descricao: aliquota === null ? 'Simples Nacional (DAS): enquadre a empresa no cadastro' : `Simples Nacional (DAS), anexo ${emp.simples_anexo}, faixa ${emp.simples_faixa}`,
        percentual: aliquota ?? 0,
        automatico: true,
      };
      const digitados = (imp.length ? imp : [{ descricao: 'ISS (quando devido na nota)', percentual: 0 }]).map((x) => ({ descricao: x.descricao as string, percentual: Number(x.percentual), automatico: false }));
      // Fora do Simples não há DAS automático: valem só os impostos digitados.
      const impostos = simples ? [das, ...digitados] : digitados;
      const formacao = formacaoPreco(direto, indireto, { administracao: percentuais.administracao, imprevistos: percentuais.imprevistos, financeiro: percentuais.cdi, lucro: percentuais.lucro }, impostos.map((x) => x.percentual));
      return { direto: r2(direto), indireto: r2(indireto), percentuais, impostos, formacao };
    }

    /** BDI que vale para a obra: o da composição quando ela existe; senão, o cadastrado. */
    async function bdiDaObra(c: Cliente, obra: Record<string, any>): Promise<number> {
      if (!(await c.query('SELECT 1 FROM obra_composicao_preco WHERE obra_id = $1', [obra.id])).rowCount) return Number(obra.bdi_percentual);
      return (await lerComposicao(c, obra)).formacao.bdi;
    }

    app.get<{ Params: { id: string } }>('/obras/:id/composicao', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      return lerComposicao(banco, obra);
    });

    /** Substitui a composição da obra e guarda o BDI resultante no cadastro. */
    app.put<{ Params: { id: string } }>('/obras/:id/composicao', { schema: { body: esquemaComposicao } }, async (req) => {
      const d = esquemaComposicao.parse(req.body);
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        await c.query(
          `INSERT INTO obra_composicao_preco (obra_id, administracao_pct, imprevistos_pct, cdi_pct, lucro_pct) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (obra_id) DO UPDATE SET administracao_pct = EXCLUDED.administracao_pct, imprevistos_pct = EXCLUDED.imprevistos_pct,
             cdi_pct = EXCLUDED.cdi_pct, lucro_pct = EXCLUDED.lucro_pct, atualizado_em = now()`,
          [obra.id, d.administracao, d.imprevistos, d.cdi, d.lucro],
        );
        await c.query('DELETE FROM obra_impostos WHERE obra_id = $1', [obra.id]);
        for (const [n, x] of d.impostos.entries()) {
          await c.query('INSERT INTO obra_impostos (obra_id, descricao, percentual, ordem) VALUES ($1,$2,$3,$4)', [obra.id, x.descricao, x.percentual, n]);
        }
        const atual = await lerComposicao(c, obra);
        await c.query('UPDATE obras SET bdi_percentual = $2 WHERE id = $1', [obra.id, atual.formacao.bdi]);
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'alterar', entidade: 'obras', entidadeId: obra.id, depois: { composicaoPreco: true, bdi: atual.formacao.bdi } });
      });
      const obra = await obraDaEmpresa(banco, empresaId, req.params.id);
      return lerComposicao(banco, obra);
    });

    app.get<{ Params: { id: string }; Querystring: { tipo?: string } }>('/obras/:id/relatorio-abc', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const insumos = req.query.tipo === 'insumos';
      const linhas = await linhasPlanilha(banco, obra.id);
      const bdiPct = await bdiDaObra(banco, obra);
      const itens = insumos ? abcInsumos(linhas, await composicoesDaPlanilha(linhas)) : abcServicos(linhas, bdiPct);
      return {
        tipo: insumos ? 'insumos' : 'servicos',
        obra: { id: obra.id, codigo: obra.codigo, nome: obra.nome, endereco: obra.endereco, cidade: obra.cidade, uf: obra.uf, responsavel: obra.responsavel, bdiPercentual: bdiPct }, // o BDI usado no cálculo (P34)
        limites: LIMITES_ABC,
        ...curvaAbc(itens),
      };
    });

    app.get<{ Params: { id: string }; Querystring: { tipo?: string } }>('/obras/:id/relatorio-orcamento', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const analitico = req.query.tipo === 'analitico';
      const linhas = await linhasPlanilha(banco, obra.id);
      const composicoes = analitico ? await composicoesDaPlanilha(linhas) : new Map<string, InsumoComposicaoRel[]>();
      const bdiPct = await bdiDaObra(banco, obra);
      const rel = montarRelatorioOrcamento(linhas, bdiPct, analitico, composicoes);
      return {
        tipo: analitico ? 'analitico' : 'sintetico',
        obra: { id: obra.id, codigo: obra.codigo, nome: obra.nome, endereco: obra.endereco, cidade: obra.cidade, uf: obra.uf, responsavel: obra.responsavel, bdiPercentual: bdiPct }, // o BDI usado no cálculo (P34)
        ...rel,
      };
    });

    // ---------------------------------------------------------------- versões do orçamento
    /** Retrato atual da obra: planilha, serviços e insumos com os preços de agora, e o BDI. */
    async function retratoDaObra(c: Cliente, obra: Record<string, any>) {
      const linhas = await linhasPlanilha(c, obra.id);
      const ids = [...new Set(linhas.flatMap((l) => (l.servico ? [l.servico.itemId] : [])))];
      const composicoes = new Map<string, InsumoComposicaoRel[]>();
      if (ids.length) {
        const r = await c.query(
          `SELECT ci.composicao_id, ii.codigo, ii.descricao, ii.unidade, ci.coeficiente, ii.preco_centavos, ii.grupo
             FROM obra_composicao_insumos ci JOIN obra_itens ii ON ii.id = ci.insumo_id
            WHERE ci.composicao_id = ANY($1::uuid[]) ORDER BY ii.descricao`,
          [ids],
        );
        for (const k of r.rows) {
          const l = composicoes.get(k.composicao_id) ?? [];
          l.push({ codigo: k.codigo, descricao: k.descricao, unidade: k.unidade, coeficiente: Number(k.coeficiente), precoUnitario: reais(k.preco_centavos) ?? 0, grupo: k.grupo ?? null });
          composicoes.set(k.composicao_id, l);
        }
      }
      const bdi = await bdiDaObra(c, obra);
      return criarSnapshot(
        { codigo: obra.codigo, nome: obra.nome, endereco: obra.endereco, cidade: obra.cidade, uf: obra.uf, responsavel: obra.responsavel },
        bdi,
        linhas,
        composicoes,
      );
    }

    /** Snapshot de uma versão salva ("atual" = orçamento de agora, sem salvar). */
    async function snapshotDeReferencia(c: Cliente, obra: Record<string, any>, ref: string): Promise<{ snap: SnapshotVersao; rotulo: string }> {
      if (ref === 'atual') return { snap: await retratoDaObra(c, obra), rotulo: 'Orçamento atual' };
      if (!UUID.test(ref)) throw new ErroHttp(400, 'Versão inválida.');
      const v = (await c.query('SELECT numero, nome, snapshot FROM orcamento_versoes WHERE id = $1 AND obra_id = $2', [ref, obra.id])).rows[0];
      if (!v) throw naoEncontrado('Versão');
      return { snap: v.snapshot as SnapshotVersao, rotulo: `V${v.numero} · ${v.nome}` };
    }

    app.get<{ Params: { id: string } }>('/obras/:id/versoes', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const r = await banco.query(
        'SELECT id, numero, nome, observacao, criado_por_nome, criado_em, snapshot FROM orcamento_versoes WHERE obra_id = $1 ORDER BY numero DESC',
        [obra.id],
      );
      return {
        versoes: r.rows.map((v) => {
          const rel = relatorioDaVersao(v.snapshot as SnapshotVersao);
          return { id: v.id, numero: v.numero, nome: v.nome, observacao: v.observacao, criadoPor: v.criado_por_nome, criadoEm: v.criado_em, precoTotal: rel.precoTotal, bdiPercentual: Number((v.snapshot as SnapshotVersao).bdiPercentual) };
        }),
      };
    });

    const esquemaVersao = z.object({
      nome: z.string().trim().min(2, 'Dê um nome à versão.').max(120, 'Nome longo demais.'),
      observacao: z.string().trim().max(500, 'Observação longa demais.').optional().default(''),
    });

    app.post<{ Params: { id: string } }>('/obras/:id/versoes', { schema: { body: esquemaVersao } }, async (req, reply) => {
      const d = esquemaVersao.parse(req.body);
      const empresaId = empresaDo(req);
      const usuario = req.usuario!;
      const salva = await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        // Trava a obra para dois salvamentos simultâneos não pegarem o mesmo número.
        await c.query('SELECT id FROM obras WHERE id = $1 FOR UPDATE', [obra.id]);
        const snap = await retratoDaObra(c, obra);
        const numero = Number((await c.query('SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM orcamento_versoes WHERE obra_id = $1', [obra.id])).rows[0].n);
        const v = (
          await c.query(
            `INSERT INTO orcamento_versoes (obra_id, empresa_id, numero, nome, observacao, snapshot, criado_por_id, criado_por_nome)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, numero, nome, criado_em`,
            [obra.id, empresaId, numero, d.nome, d.observacao || null, JSON.stringify(snap), usuario.id, usuario.nome],
          )
        ).rows[0];
        await auditar(c, { empresaId, usuarioId: usuario.id, acao: 'criar', entidade: 'orcamento_versoes', entidadeId: v.id, depois: { numero, nome: d.nome } });
        return { id: v.id, numero: v.numero, nome: v.nome, criadoEm: v.criado_em, precoTotal: relatorioDaVersao(snap).precoTotal };
      });
      reply.code(201);
      return { versao: salva };
    });

    app.delete<{ Params: { id: string; versaoId: string } }>('/obras/:id/versoes/:versaoId', async (req) => {
      const empresaId = empresaDo(req);
      await emTransacao(banco, async (c) => {
        const obra = await obraDaEmpresa(c, empresaId, req.params.id);
        const r = (await c.query('DELETE FROM orcamento_versoes WHERE id = $1 AND obra_id = $2 RETURNING id, numero, nome', [req.params.versaoId, obra.id])).rows[0];
        if (!r) throw naoEncontrado('Versão');
        await auditar(c, { empresaId, usuarioId: req.usuario!.id, acao: 'excluir', entidade: 'orcamento_versoes', entidadeId: r.id, antes: { numero: r.numero, nome: r.nome } });
      });
      return { ok: true };
    });

    app.get<{ Params: { id: string }; Querystring: { a?: string; b?: string } }>('/obras/:id/comparacao', async (req) => {
      const obra = await obraDaEmpresa(banco, empresaDo(req), req.params.id);
      const a = req.query.a ?? '';
      const b = req.query.b ?? '';
      if (!a || !b) throw new ErroHttp(400, 'Escolha as duas versões a comparar.');
      if (a === b) throw new ErroHttp(400, 'Escolha duas versões diferentes.');
      const [ra, rb] = await Promise.all([snapshotDeReferencia(banco, obra, a), snapshotDeReferencia(banco, obra, b)]);
      return { rotuloA: ra.rotulo, rotuloB: rb.rotulo, obra: { codigo: obra.codigo, nome: obra.nome }, ...compararVersoes(ra.snap, rb.snap) };
    });
  };
}

async function tabelaDetalhe(c: Cliente | Banco, empresaId: string, id: string) {
  const r = (
    await c.query(
      `SELECT t.*, (SELECT count(*) FROM ref_itens i WHERE i.tabela_id = t.id AND i.tipo = 'insumo')::int AS insumos,
              (SELECT count(*) FROM ref_itens i WHERE i.tabela_id = t.id AND i.tipo = 'composicao')::int AS composicoes
         FROM ref_tabelas t WHERE t.id = $1 AND t.empresa_id = $2`,
      [id, empresaId],
    )
  ).rows[0];
  if (!r) throw naoEncontrado('Tabela de referência');
  return r;
}

async function obraDetalhe(c: Cliente | Banco, empresaId: string, id: string) {
  const r = (
    await c.query(
      `SELECT o.*, cc.nome AS centro_nome, eg.razao_social AS empresa_grupo_nome,
              (SELECT coalesce(json_agg(json_build_object('id', u.id, 'nome', u.nome) ORDER BY u.nome), '[]'::json)
                 FROM obra_responsaveis r JOIN usuarios u ON u.id = r.usuario_id WHERE r.obra_id = o.id) AS responsaveis
         FROM obras o JOIN centros_custo cc ON cc.id = o.centro_custo_id LEFT JOIN empresas_grupo eg ON eg.id = o.empresa_grupo_id
        WHERE o.id = $1 AND o.empresa_id = $2`,
      [id, empresaId],
    )
  ).rows[0];
  if (!r) throw naoEncontrado('Obra');
  return r;
}

function tabelaPublica(t: Record<string, any>) {
  return {
    id: t.id as string,
    fonte: t.fonte as 'sinapi' | 'proprio',
    nome: t.nome as string,
    uf: (t.uf as string | null) ?? null,
    mesReferencia: (t.mes_referencia as string | null) ?? null,
    desonerado: !!t.desonerado,
    insumos: Number(t.insumos ?? 0),
    composicoes: Number(t.composicoes ?? 0),
    editavel: t.fonte === 'proprio',
  };
}

function obraPublica(o: Record<string, any>) {
  return {
    id: o.id as string,
    tipo: (o.tipo as string | undefined) ?? 'execucao',
    tipoCanteiro: (o.tipo_canteiro as string | undefined) ?? 'horizontal',
    formaExecucao: (o.forma_execucao as 'contratada' | 'direta' | null | undefined) ?? null,
    exigeMaterialInicio: !!o.exige_material_inicio,
    materialMinimoPct: Number(o.material_minimo_pct ?? 30),
    exigeAfericao: !!o.exige_afericao,
    medeSoAferido: !!o.mede_so_aferido,
    codigo: o.codigo as string,
    nome: o.nome as string,
    endereco: (o.endereco as string | null) ?? null,
    cidade: (o.cidade as string | null) ?? null,
    uf: (o.uf as string | null) ?? null,
    responsavel: (o.responsavel as string | null) ?? null,
    contatoObraNome: (o.contato_obra_nome as string | null) ?? null,
    contatoObraTelefone: (o.contato_obra_telefone as string | null) ?? null,
    referenciaEntrega: (o.referencia_entrega as string | null) ?? null,
    status: o.status as string,
    dataInicio: (o.data_inicio as string | null) ?? null,
    dataPrevisao: (o.data_previsao as string | null) ?? null,
    nivelApropriacao: o.nivel_apropriacao as string,
    empresaGrupoId: (o.empresa_grupo_id as string | null | undefined) ?? null,
    empresaGrupoNome: (o.empresa_grupo_nome as string | null | undefined) ?? null,
    bdiPercentual: Number(o.bdi_percentual),
    horasDia: Number(o.horas_dia ?? 8),
    bdiModo: (o.bdi_modo as 'calculado' | 'informado' | undefined) ?? 'informado',
    bdiParametros: (o.bdi_parametros as Partial<ParametrosBdi> | null) ?? null,
    centroCustoId: o.centro_custo_id as string,
    centroCustoNome: (o.centro_nome as string | null) ?? null,
    responsaveis: (o.responsaveis as { id: string; nome: string }[] | undefined) ?? [],
  };
}

function itemObraPublico(i: Record<string, any>) {
  return {
    id: i.id as string,
    tipo: i.tipo as 'insumo' | 'composicao',
    codigo: i.codigo as string,
    descricao: i.descricao as string,
    unidade: i.unidade as string,
    unidadesCompra: ((i.unidades_compra as { unidade: string; fator: number | string }[] | undefined) ?? []).map((u) => ({ unidade: u.unidade, fator: Number(u.fator) })),
    grupo: (i.grupo as string | null) ?? null,
    /** Só insumos: material, mão de obra ou equipamento (direciona a busca na solicitação de serviço). */
    classe: i.tipo === 'insumo' ? classeInsumoObra(i.grupo as string | null, (i.grupo_insumo_nome as string | null) ?? null) : null,
    grupoInsumoId: (i.grupo_insumo_id as string | null) ?? null,
    grupoServicoId: (i.grupo_servico_id as string | null) ?? null,
    preco: reais(i.preco),
    precoReferencia: reais(i.preco_referencia_centavos),
    editado: !!i.editado,
    origem: i.origem_fonte ? `${i.origem_versao ?? i.origem_fonte}` : null,
    componentes: Number(i.componentes ?? 0),
    origemTabelaId: (i.origem_tabela_id as string | null) ?? null,
    noOrcamento: Number(i.no_orcamento ?? 0) > 0,
  };
}
