// Suprimentos · Contratos com prestadores de serviço, medições e autorizações de pagamento.
// A autorização aprovada só autoriza o valor. A conta a pagar do fornecedor (líquido) e a dos impostos retidos nascem quando o
// financeiro recebe a medição: com a nota fiscal confirmada ou, sem nota, com o motivo registrado.
import { controleDasOs } from '../lib/controle-execucao.ts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Banco, Cliente } from '../db.ts';
import { emTransacao } from '../db.ts';
import { auditar } from '../auditoria.ts';
import { ErroHttp, naoEncontrado } from '../lib/erros.ts';
import { idQuery, lerQuery, opcaoQuery } from '../lib/consulta.ts';
import { hojeBrasil } from '../lib/frota.ts';
import { somarDias, somarMeses } from '../lib/financeiro.ts';
import { renumerarMedicoes } from '../lib/medicao-ordem.ts';
import { dispensaAprovacao, ehAutorDoDocumento, lerRegras, MSG_AUTOR_NAO_APROVA, podeAprovar, podeAprovarDocumento, proximoNumero, textoRegras } from '../lib/aprovacao.ts';
import { codigoOs } from '../lib/canteiro-kanban.ts';
import { caminhoDaRota, empresaDo, exigir } from '../sessao.ts';
import { ErroIa, iaDisponivel } from '../lib/ia-nota.ts';
import { lerNotaServicoComIa } from '../lib/ia-autorizacao.ts';
import { LIMITE_IA } from '../lib/limites.ts';
import { centrosPermitidos, ehEngenheiroDeObra } from '../lib/obras-acesso.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const reais = (c: unknown) => (c === null || c === undefined ? null : Math.round(Number(c)) / 100);
const preco = (c: unknown) => (c === null || c === undefined ? null : Math.round(Number(c) * 100) / 10000);
const cent = (r: number) => Math.round(r * 100);
const centPreco = (r: number) => Math.round(r * 1_000_000) / 10_000;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const texto = (max = 200) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const dataOpc = z.string().regex(DATA, 'Data inválida.').optional().nullable().transform((v) => v || null);
const dataObr = (msg: string) => z.string({ required_error: msg }).regex(DATA, msg);
const uuidOpc = z.string().regex(UUID).optional().nullable().transform((v) => v || null);
const decimal = (msg: string) =>
  z.union([z.number(), z.string()]).transform((v, ctx) => {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(n)) {
      ctx.addIssue({ code: 'custom', message: msg });
      return z.NEVER;
    }
    return n;
  });
const naoNegativo = (msg: string) => decimal(msg).refine((n) => n >= 0, msg);
const positivo = (msg: string) => decimal(msg).refine((n) => n > 0, msg);
const FORMAS = ['pix', 'boleto', 'transferencia', 'cartao', 'dinheiro', 'cheque', 'debito_automatico', 'permuta'] as const;
const usuarioDe = (req: FastifyRequest) => req.usuario!;
const pctNum = (v: unknown) => Number(v ?? 0);
/** Medições que contam no saldo do contrato (as que não foram reprovadas nem canceladas). */
const MEDICAO_CONTA = `('rascunho', 'aguardando_aprovacao', 'aprovada')`;

// ---------------------------------------------------------------- contrato

type LinhaContrato = Record<string, any>;

async function carregarContrato(c: Cliente, empresaId: string, id: string, travar = false): Promise<LinhaContrato> {
  if (!UUID.test(id)) throw naoEncontrado('Contrato');
  const r = (await c.query(`SELECT * FROM contratos WHERE id = $1 AND empresa_id = $2${travar ? ' FOR UPDATE' : ''}`, [id, empresaId])).rows[0];
  if (!r) throw naoEncontrado('Contrato');
  return r;
}

/** Valor do contrato: o global ou a soma dos itens (quantidade × preço). */
async function valorDoContrato(c: Cliente, k: LinhaContrato): Promise<number> {
  return k.tipo === 'global'
    ? Number(k.valor_global_centavos)
    : Number((await c.query('SELECT coalesce(sum(round(quantidade * preco_unitario_centavos)), 0) AS v FROM contratos_itens WHERE contrato_id = $1', [k.id])).rows[0].v);
}

/** Retenções de um valor bruto pelas % do contrato. */
function calcularRetencoes(k: LinhaContrato, bruto: number) {
  const v = (p: unknown) => Math.round((bruto * pctNum(p)) / 100);
  const r = { caucao: v(k.caucao_pct), iss: v(k.iss_pct), inss: v(k.inss_pct), ir: v(k.ir_pct), pcc: v(k.pcc_pct) };
  return { ...r, liquido: bruto - r.caucao - r.iss - r.inss - r.ir - r.pcc };
}

/**
 * Autorizações de medição ainda sem pagamento cujas retenções gravadas diferem das do contrato hoje
 * (o contrato foi alterado depois, ou a autorização nasceu sem retenção). Só entram as que não têm parcela paga.
 */
async function autorizacoesComRetencaoDesatualizada(c: Cliente, empresaId: string, k: Record<string, any>, todas = false) {
  const r = await c.query(
    `SELECT a.* FROM autorizacoes_pagamento a
      WHERE a.empresa_id = $1 AND a.contrato_id = $2 AND a.tipo = 'medicao' AND a.status IN ('aguardando_aprovacao', 'aprovada')
        AND NOT EXISTS (SELECT 1 FROM parcelas p WHERE p.lancamento_id IN (a.lancamento_id, a.lancamento_impostos_id) AND p.status = 'paga')
      ORDER BY a.numero`,
    [empresaId, k.id],
  );
  const saida: { a: Record<string, any>; ret: ReturnType<typeof calcularRetencoes>; liquido: number }[] = [];
  for (const a of r.rows) {
    const ret = calcularRetencoes(k as LinhaContrato, Number(a.bruto_centavos));
    const liquido = ret.liquido - Number(a.descontos_centavos ?? 0);
    const igual = ret.caucao === Number(a.caucao_centavos) && ret.iss === Number(a.iss_centavos) && ret.inss === Number(a.inss_centavos) && ret.ir === Number(a.ir_centavos) && ret.pcc === Number(a.pcc_centavos);
    if ((todas || !igual) && liquido > 0) saida.push({ a, ret, liquido });
  }
  return saida;
}

/** Recalcula as retenções das autorizações sem pagamento pelas % atuais do contrato e regera as contas a pagar delas (a nota anexada passa para a nova). */
async function recalcularAutorizacoes(c: Cliente, empresaId: string, contratoId: string, usuarioId: string): Promise<number> {
  const k = await carregarContrato(c, empresaId, contratoId, true);
  let n = 0;
  for (const x of await autorizacoesComRetencaoDesatualizada(c, empresaId, k)) {
    const antigos = [x.a.lancamento_id, x.a.lancamento_impostos_id].filter(Boolean) as string[];
    await c.query(
      'UPDATE autorizacoes_pagamento SET caucao_centavos = $2, iss_centavos = $3, inss_centavos = $4, ir_centavos = $5, pcc_centavos = $6, liquido_centavos = $7, atualizado_em = now() WHERE id = $1',
      [x.a.id, x.ret.caucao, x.ret.iss, x.ret.inss, x.ret.ir, x.ret.pcc, x.liquido],
    );
    if (x.a.status === 'aprovada' && x.a.lancamento_id) {
      await cancelarContasAPagar(c, x.a, usuarioId);
      await gerarContasAPagar(c, empresaId, x.a.id, usuarioId);
      const novo = (await c.query('SELECT lancamento_id FROM autorizacoes_pagamento WHERE id = $1', [x.a.id])).rows[0].lancamento_id;
      await c.query('UPDATE notas_fiscais SET lancamento_id = $2 WHERE autorizacao_id = $1 AND lancamento_id = ANY($3::uuid[])', [x.a.id, novo, antigos]);
    }
    await auditar(c, { empresaId, usuarioId, acao: 'alterar', entidade: 'autorizacoes_pagamento', entidadeId: x.a.id, antes: { liquido: Number(x.a.liquido_centavos) / 100 }, depois: { acao: 'retenções recalculadas pelo contrato', liquido: x.liquido / 100 } });
    n++;
  }
  return n;
}

/** Lançamentos das autorizações do contrato que ainda têm parcela em aberto e estão com categoria diferente da do contrato. */
async function lancamentosComOutraCategoria(c: Cliente, empresaId: string, contratoId: string, planoContaId: string): Promise<string[]> {
  const r = await c.query(
    `SELECT DISTINCT l.id
       FROM autorizacoes_pagamento a
       JOIN lancamentos l ON l.id IN (a.lancamento_id, a.lancamento_impostos_id)
      WHERE a.empresa_id = $1 AND a.contrato_id = $2 AND l.excluido_em IS NULL AND l.status <> 'cancelado'
        AND EXISTS (SELECT 1 FROM parcelas p WHERE p.lancamento_id = l.id AND p.status = 'aberta')
        AND EXISTS (SELECT 1 FROM apropriacoes ap WHERE ap.lancamento_id = l.id AND ap.valor_centavos > 0 AND ap.plano_conta_id <> $3)`,
    [empresaId, contratoId, planoContaId],
  );
  return r.rows.map((x) => x.id as string);
}

async function detalharContrato(c: Cliente, empresaId: string, id: string, usuario?: { id: string; perfil: string; administrador: boolean; somenteLeitura?: boolean }) {
  const k = (
    await c.query(
      `SELECT k.*, f.razao_social, f.nome_fantasia, f.cnpj_cpf, f.telefone, f.email, f.cidade, f.uf, f.chave_pix, f.endereco AS fornecedor_endereco, eg.endereco AS obra_endereco,
              pc.codigo AS plano_codigo, pc.nome AS plano_nome, cc.nome AS centro_custo, u.nome AS criado_por, ua.nome AS aprovado_por
         FROM contratos k JOIN fornecedores f ON f.id = k.fornecedor_id JOIN plano_contas pc ON pc.id = k.plano_conta_id
         LEFT JOIN centros_custo cc ON cc.id = k.centro_custo_id LEFT JOIN usuarios u ON u.id = k.criado_por_id LEFT JOIN usuarios ua ON ua.id = k.aprovado_por_id
         LEFT JOIN obras ob ON ob.id = k.obra_id LEFT JOIN empresas_grupo eg ON eg.id = ob.empresa_grupo_id
        WHERE k.id = $1 AND k.empresa_id = $2`,
      [UUID.test(id) ? id : '00000000-0000-0000-0000-000000000000', empresaId],
    )
  ).rows[0];
  if (!k) throw naoEncontrado('Contrato');
  const itens = (
    await c.query(
      `SELECT ci.*, NULL::text AS codigo,
              coalesce((SELECT sum(mi.quantidade) FROM medicoes_itens mi JOIN medicoes m ON m.id = mi.medicao_id WHERE mi.contrato_item_id = ci.id AND m.status = 'aprovada'), 0) AS medido,
              coalesce((SELECT sum(mi.quantidade) FROM medicoes_itens mi JOIN medicoes m ON m.id = mi.medicao_id WHERE mi.contrato_item_id = ci.id AND m.status IN ('rascunho', 'aguardando_aprovacao')), 0) AS pendente
         FROM contratos_itens ci WHERE ci.contrato_id = $1 ORDER BY ci.ordem, ci.descricao`,
      [k.id],
    )
  ).rows;
  const medicoes = (
    await c.query(
      `SELECT m.id, m.numero, m.sequencia, m.periodo_inicio, m.periodo_fim, m.data, m.valor_centavos, m.status, m.nota_id,
              (SELECT json_build_object('id', a.id, 'numero', a.numero, 'status', a.status) FROM autorizacoes_pagamento a
                WHERE a.medicao_id = m.id AND a.status IN ('aguardando_aprovacao', 'aprovada') LIMIT 1) AS autorizacao
         FROM medicoes m WHERE m.contrato_id = $1 ORDER BY m.sequencia`,
      [k.id],
    )
  ).rows;
  const autorizacoes = (
    await c.query(
      `SELECT a.id, a.numero, a.tipo, a.data, a.vencimento, a.bruto_centavos, a.caucao_centavos, a.liquido_centavos, a.status,
              (a.iss_centavos + a.inss_centavos + a.ir_centavos + a.pcc_centavos) AS impostos,
              m.sequencia AS medicao_sequencia,
              coalesce((SELECT sum(p.valor_pago_centavos) FROM parcelas p WHERE p.lancamento_id = a.lancamento_id AND p.status = 'paga'), 0) AS pago
         FROM autorizacoes_pagamento a LEFT JOIN medicoes m ON m.id = a.medicao_id WHERE a.contrato_id = $1 ORDER BY a.numero`,
      [k.id],
    )
  ).rows;
  const pagoPorNota = Number(
    (
      await c.query(
        `SELECT coalesce(sum(p.valor_pago_centavos), 0) AS v FROM medicoes m JOIN notas_fiscais n ON n.id = m.nota_id JOIN parcelas p ON p.lancamento_id = n.lancamento_id
          WHERE m.contrato_id = $1 AND m.status = 'aprovada' AND p.status = 'paga'`,
        [k.id],
      )
    ).rows[0].v,
  );
  const linhas = itens.map((i) => {
    const q = Number(i.quantidade);
    const pu = Number(i.preco_unitario_centavos);
    const medido = Number(i.medido);
    return {
      id: i.id as string,
      codigo: i.codigo as string | null,
      /** Vínculo com o orçamento: nó da EAP (custo direto) ou tarefa da planilha de custos indiretos. */
      eapNoId: (i.eap_no_id ?? null) as string | null,
      indiretoNoId: (i.indireto_no_id ?? null) as string | null,
      descricao: i.descricao as string,
      unidade: i.unidade as string,
      quantidade: q,
      precoUnitario: preco(pu)!,
      total: Math.round(pu * q) / 100,
      medido: r3(medido),
      pendente: r3(Number(i.pendente)),
      saldo: r3(q - medido),
      valorMedido: Math.round(pu * medido) / 100,
    };
  });
  const valorContrato = k.tipo === 'global' ? Number(k.valor_global_centavos) : itens.reduce((s, i) => s + Math.round(Number(i.quantidade) * Number(i.preco_unitario_centavos)), 0);
  const aprovadas = medicoes.filter((m) => m.status === 'aprovada');
  const medido = aprovadas.reduce((s, m) => s + Number(m.valor_centavos), 0);
  const pendente = medicoes.filter((m) => ['rascunho', 'aguardando_aprovacao'].includes(m.status)).reduce((s, m) => s + Number(m.valor_centavos), 0);
  const autAprov = autorizacoes.filter((a) => a.status === 'aprovada');
  const caucaoRetida = autAprov.filter((a) => a.tipo === 'medicao').reduce((s, a) => s + Number(a.caucao_centavos), 0);
  const caucaoLiberada = autAprov.filter((a) => a.tipo === 'caucao').reduce((s, a) => s + Number(a.bruto_centavos), 0);
  const caucaoEmLiberacao = autorizacoes.filter((a) => a.tipo === 'caucao' && a.status === 'aguardando_aprovacao').reduce((s, a) => s + Number(a.bruto_centavos), 0);
  const hoje = hojeBrasil();
  const regras = await lerRegras(c, empresaId);
  return {
    id: k.id as string,
    obraId: (k.obra_id ?? null) as string | null,
    numero: k.numero as number,
    status: k.status as 'rascunho' | 'aguardando_aprovacao' | 'reprovado' | 'vigente' | 'encerrado' | 'cancelado',
    enviadoAprovacaoEm: k.enviado_aprovacao_em as string | null,
    aprovadoPor: k.aprovado_por as string | null,
    aprovadoEm: k.aprovado_em as string | null,
    aprovacaoAutomatica: !!k.aprovacao_automatica,
    motivoReprovacao: k.motivo_reprovacao as string | null,
    podeAprovar: usuario ? podeAprovarDocumento(usuario, valorContrato, regras, k) : false,
    autorNaoAprova: usuario ? k.status === 'aguardando_aprovacao' && podeAprovar(usuario, valorContrato, regras) && ehAutorDoDocumento(usuario, k) : false,
    regrasAprovacao: textoRegras(regras),
    fornecedorId: k.fornecedor_id as string,
    fornecedor: {
      nome: (k.nome_fantasia || k.razao_social) as string,
      razaoSocial: k.razao_social as string,
      documento: k.cnpj_cpf as string | null,
      telefone: k.telefone as string | null,
      email: k.email as string | null,
      cidade: k.cidade ? `${k.cidade}${k.uf ? `/${String(k.uf).trim()}` : ''}` : null,
      chavePix: k.chave_pix as string | null,
    },
    objeto: k.objeto as string,
    tipo: k.tipo as 'itens' | 'global',
    /** Escopo e modalidade de empreitada vindos da solicitação de serviço (definem as cláusulas da minuta). */
    escopo: (k.escopo ?? null) as string | null,
    modalidade: (k.modalidade_empreitada ?? null) as 'global' | 'unitarios' | null,
    dataAssinatura: k.data_assinatura as string | null,
    inicio: k.inicio as string,
    fim: k.fim as string | null,
    vencido: !!k.fim && k.fim < hoje && k.status === 'vigente',
    valorGlobal: reais(k.valor_global_centavos),
    planoContaId: k.plano_conta_id as string,
    planoConta: `${k.plano_codigo} ${k.plano_nome}`,
    /** Quantos lançamentos em aberto deste contrato estão com outra categoria (o contrato foi trocado depois de gerados). */
    lancamentosOutraCategoria: (await lancamentosComOutraCategoria(c, empresaId, k.id as string, k.plano_conta_id as string)).length,
    /** Autorizações ainda sem pagamento: as que o cálculo de retenções alcança (bruto e descontos para a prévia). */
    autorizacoesSemPagamento: (await autorizacoesComRetencaoDesatualizada(c, empresaId, k, true)).map((x) => ({ numero: x.a.numero as number, bruto: Number(x.a.bruto_centavos) / 100, descontos: Number(x.a.descontos_centavos ?? 0) / 100, liquidoAtual: Number(x.a.liquido_centavos) / 100 })),
    /** Autorizações sem pagamento com retenção diferente da do contrato hoje: dá para recalcular. */
    autorizacoesRetencaoDesatualizada: (await autorizacoesComRetencaoDesatualizada(c, empresaId, k)).map((x) => ({
      numero: x.a.numero as number,
      liquidoAtual: Number(x.a.liquido_centavos) / 100,
      liquidoNovo: x.liquido / 100,
    })),
    centroCustoId: k.centro_custo_id as string | null,
    centroCusto: k.centro_custo as string | null,
    prazoPagamentoDias: k.prazo_pagamento_dias as number,
    formaPagamento: k.forma_pagamento as string | null,
    retencoes: { caucao: pctNum(k.caucao_pct), iss: pctNum(k.iss_pct), inss: pctNum(k.inss_pct), ir: pctNum(k.ir_pct), pcc: pctNum(k.pcc_pct) },
    observacao: k.observacao as string | null,
    materialDoPrestador: !!k.material_do_prestador,
    // Endereço gravado no contrato, quando houver; senão o do cadastro (empresa que executa a obra e prestador).
    // Antes o gravado era ignorado na leitura (P32).
    enderecoContratante: (k.endereco_contratante as string | null) || (k.obra_endereco as string | null) || null,
    enderecoContratada: (k.endereco_contratada as string | null) || (k.fornecedor_endereco as string | null) || null,
    prazoCorrecaoDias: k.prazo_correcao_dias as number | null,
    garantiaMeses: k.garantia_meses as number | null,
    encerradoEm: k.encerrado_em as string | null,
    criadoPor: k.criado_por as string | null,
    itens: linhas,
    medicoes: medicoes.map((m) => ({
      id: m.id,
      numero: m.numero,
      sequencia: m.sequencia,
      periodoInicio: m.periodo_inicio,
      periodoFim: m.periodo_fim,
      data: m.data,
      valor: reais(m.valor_centavos),
      status: m.status,
      autorizacao: m.autorizacao,
      notaId: (m.nota_id ?? null) as string | null,
    })),
    autorizacoes: autorizacoes.map((a) => ({
      id: a.id,
      numero: a.numero,
      tipo: a.tipo,
      data: a.data,
      vencimento: a.vencimento,
      bruto: reais(a.bruto_centavos),
      caucao: reais(a.caucao_centavos),
      impostos: reais(a.impostos),
      liquido: reais(a.liquido_centavos),
      pago: reais(a.pago),
      status: a.status,
      medicaoSequencia: a.medicao_sequencia,
    })),
    resumo: {
      valorContrato: reais(valorContrato)!,
      medido: reais(medido)!,
      pendente: reais(pendente)!,
      saldo: reais(valorContrato - medido)!,
      percentualMedido: valorContrato > 0 ? Math.round((medido / valorContrato) * 10000) / 10000 : 0,
      autorizado: reais(autAprov.filter((a) => a.tipo === 'medicao').reduce((s, a) => s + Number(a.bruto_centavos), 0))!,
      liquidoAutorizado: reais(autAprov.reduce((s, a) => s + Number(a.liquido_centavos), 0))!,
      pago: reais(autAprov.reduce((s, a) => s + Number(a.pago), 0) + pagoPorNota)!,
      impostosRetidos: reais(autAprov.reduce((s, a) => s + Number(a.impostos), 0))!,
      caucaoRetida: reais(caucaoRetida)!,
      caucaoLiberada: reais(caucaoLiberada)!,
      caucaoALiberar: reais(Math.max(caucaoRetida - caucaoLiberada - caucaoEmLiberacao, 0))!,
      medicoesPendentes: medicoes.filter((m) => ['rascunho', 'aguardando_aprovacao'].includes(m.status)).length,
      medicoesSemAutorizacao: medicoes.filter((m) => m.status === 'aprovada' && !m.autorizacao && !m.nota_id).length,
    },
  };
}

/** % de retenção do contrato (caução e impostos retidos), com os tetos aceitos. */
const retencoesPct = z.object({
  caucao: naoNegativo('Caução inválida.').refine((n) => n <= 30, 'Caução até 30%.'),
  iss: naoNegativo('ISS inválido.').refine((n) => n <= 10, 'ISS até 10%.'),
  inss: naoNegativo('INSS inválido.').refine((n) => n <= 20, 'INSS até 20%.'),
  ir: naoNegativo('IR inválido.').refine((n) => n <= 10, 'IR até 10%.'),
  pcc: naoNegativo('PIS/COFINS/CSLL inválido.').refine((n) => n <= 10, 'PIS/COFINS/CSLL até 10%.'),
});

const esquemaContrato = z.object({
  // Obra do contrato manual (P34: só os contratos gerados por cotação de serviço ficavam ligados à obra).
  obraId: uuidOpc,
  fornecedorId: z.string().regex(UUID, 'Escolha o prestador.'),
  objeto: z.string().trim().min(3, 'Descreva o objeto do contrato.').max(300),
  tipo: z.enum(['itens', 'global']),
  dataAssinatura: dataOpc,
  inicio: dataObr('Informe o início da vigência.'),
  fim: dataOpc,
  valorGlobal: z.union([positivo('Valor global inválido.'), z.null()]).optional().default(null),
  planoContaId: z.string().regex(UUID, 'Escolha a categoria (plano de contas) para apropriar.'),
  centroCustoId: uuidOpc,
  prazoPagamentoDias: z.number().int().min(0).max(180).optional().default(15),
  formaPagamento: z.enum(FORMAS).optional().nullable().transform((v) => v ?? null),
  enderecoContratante: texto(300),
  enderecoContratada: texto(300),
  prazoCorrecaoDias: z.union([z.number().int().min(1).max(365), z.null()]).optional().default(null),
  garantiaMeses: z.union([z.number().int().min(1).max(120), z.null()]).optional().default(null),
  retencoes: retencoesPct.optional().default({ caucao: 0, iss: 0, inss: 0, ir: 0, pcc: 0 }),
  observacao: texto(1000),
  itens: z
    .array(
      z.object({
        id: uuidOpc,
        descricao: z.string().trim().min(1, 'Descreva cada item.').max(1000, 'Descrição do item muito longa.'),
        unidade: z.string().trim().min(1).max(10),
        quantidade: positivo('Quantidade inválida.'),
        precoUnitario: naoNegativo('Preço inválido.'),
      }),
    )
    .max(200)
    .optional()
    .default([]),
});

/** Categoria de desconto: despesa, ativa e que aceite lançamento. */
async function validarCategoriasDesconto(c: Cliente, empresaId: string, planos: (string | null | undefined)[]) {
  for (const id of new Set(planos.filter(Boolean) as string[])) {
    const pc = (await c.query('SELECT tipo, aceita_lancamento, ativo, nome FROM plano_contas WHERE id = $1 AND empresa_id = $2', [id, empresaId])).rows[0];
    if (!pc) throw new ErroHttp(400, 'Categoria do desconto não encontrada no plano de contas.');
    if (pc.tipo !== 'despesa') throw new ErroHttp(400, `"${pc.nome}" é categoria de receita. O desconto abate uma categoria de despesa.`);
    if (!pc.aceita_lancamento) throw new ErroHttp(400, `"${pc.nome}" é um grupo. Escolha uma categoria dentro dele.`);
    if (!pc.ativo) throw new ErroHttp(400, `A categoria "${pc.nome}" está desativada.`);
  }
}

/** A autorização desta medição já tem conta a pagar ativa? */
async function medicaoTemConta(c: Banco | Cliente, medicaoId: string): Promise<boolean> {
  const r = await c.query(
    `SELECT 1 FROM autorizacoes_pagamento a JOIN lancamentos l ON l.id = a.lancamento_id
      WHERE a.medicao_id = $1 AND a.status = 'aprovada' AND l.status <> 'cancelado' AND l.excluido_em IS NULL LIMIT 1`,
    [medicaoId],
  );
  return !!r.rowCount;
}

async function validarContrato(c: Cliente, empresaId: string, d: z.infer<typeof esquemaContrato>) {
  if (d.obraId && !(await c.query('SELECT 1 FROM obras WHERE id = $1 AND empresa_id = $2 AND ativo', [d.obraId, empresaId])).rowCount)
    throw new ErroHttp(400, 'Obra não encontrada.');
  if (!(await c.query("SELECT 1 FROM fornecedores WHERE id = $1 AND empresa_id = $2 AND excluido_em IS NULL", [d.fornecedorId, empresaId])).rowCount)
    throw new ErroHttp(400, 'Prestador não encontrado.');
  const pc = (await c.query('SELECT tipo, aceita_lancamento, nome FROM plano_contas WHERE id = $1 AND empresa_id = $2', [d.planoContaId, empresaId])).rows[0];
  if (!pc) throw new ErroHttp(400, 'Categoria não encontrada no plano de contas.');
  if (pc.tipo !== 'despesa') throw new ErroHttp(400, `"${pc.nome}" é categoria de receita.`);
  if (!pc.aceita_lancamento) throw new ErroHttp(400, `"${pc.nome}" é um grupo. Escolha uma categoria dentro dele.`);
  if (d.centroCustoId && !(await c.query('SELECT 1 FROM centros_custo WHERE id = $1 AND empresa_id = $2', [d.centroCustoId, empresaId])).rowCount)
    throw new ErroHttp(400, 'Centro de custo não encontrado.');
  if (d.fim && d.fim < d.inicio) throw new ErroHttp(400, 'O fim da vigência é antes do início.');
  if (d.tipo === 'global' && !d.valorGlobal) throw new ErroHttp(400, 'Informe o valor global do contrato.');
  if (d.tipo === 'itens' && !d.itens.length) throw new ErroHttp(400, 'Inclua os itens do contrato (serviço, unidade, quantidade e preço).');
}

async function gravarItensContrato(c: Cliente, empresaId: string, contratoId: string, itens: z.infer<typeof esquemaContrato>['itens']) {
  // Itens já medidos não podem sumir nem ficar abaixo do medido (aditivo só aumenta ou inclui).
  const atuais = (
    await c.query(
      `SELECT ci.id, ci.descricao, coalesce((SELECT sum(mi.quantidade) FROM medicoes_itens mi JOIN medicoes m ON m.id = mi.medicao_id
                                              WHERE mi.contrato_item_id = ci.id AND m.status IN ${MEDICAO_CONTA}), 0) AS medido
         FROM contratos_itens ci WHERE ci.contrato_id = $1`,
      [contratoId],
    )
  ).rows;
  const manter = new Set(itens.map((i) => i.id).filter(Boolean));
  for (const a of atuais) {
    const novo = itens.find((i) => i.id === a.id);
    if (Number(a.medido) > 0 && !novo) throw new ErroHttp(409, `"${a.descricao}" já foi medido e não pode sair do contrato.`);
    if (novo && novo.quantidade < Number(a.medido)) throw new ErroHttp(409, `"${a.descricao}": a quantidade não pode ficar abaixo do já medido (${Number(a.medido).toLocaleString('pt-BR')}).`);
  }
  await c.query('DELETE FROM contratos_itens WHERE contrato_id = $1 AND NOT (id = ANY($2::uuid[]))', [contratoId, [...manter]]);
  for (const [n, i] of itens.entries()) {
    if (i.id && atuais.some((a) => a.id === i.id))
      await c.query('UPDATE contratos_itens SET ordem = $2, descricao = $3, unidade = $4, quantidade = $5, preco_unitario_centavos = $6 WHERE id = $1', [i.id, n + 1, i.descricao, i.unidade, r3(i.quantidade), centPreco(i.precoUnitario)]);
    else
      await c.query('INSERT INTO contratos_itens (empresa_id, contrato_id, ordem, descricao, unidade, quantidade, preco_unitario_centavos) VALUES ($1,$2,$3,$4,$5,$6,$7)', [empresaId, contratoId, n + 1, i.descricao, i.unidade, r3(i.quantidade), centPreco(i.precoUnitario)]);
  }
}


// ---------------------------------------------------------------- medição

const LIMITE_FOTO = 2 * 1024 * 1024;
const LIMITE_FOTOS_MEDICAO = 60;
/**
 * As fotos mudam até a decisão do gestor: depois de aprovada, elas são a prova do que foi aprovado.
 * Na aprovação automática (dispensa), a medição já nasce aprovada e as fotos chegam em seguida: valem até o pagamento ser pedido.
 */
const fotosAbertas = (m: Record<string, any>, temAutorizacao: boolean) =>
  ['rascunho', 'aguardando_aprovacao', 'reprovada'].includes(m.status) || (m.status === 'aprovada' && !!m.aprovacao_automatica && !m.nota_id && !temAutorizacao);

async function detalharMedicao(c: Cliente, empresaId: string, id: string, usuario?: { id: string; perfil: string; administrador: boolean; somenteLeitura?: boolean }) {
  if (!UUID.test(id)) throw naoEncontrado('Medição');
  const m = (
    await c.query(
      `SELECT m.*, ua.nome AS aprovado_por, uc.nome AS criado_por FROM medicoes m
         LEFT JOIN usuarios ua ON ua.id = m.aprovado_por_id LEFT JOIN usuarios uc ON uc.id = m.criado_por_id
        WHERE m.id = $1 AND m.empresa_id = $2`,
      [id, empresaId],
    )
  ).rows[0];
  if (!m) throw naoEncontrado('Medição');
  const k = await detalharContrato(c, empresaId, m.contrato_id);
  const lancados = (await c.query('SELECT * FROM medicoes_itens WHERE medicao_id = $1', [m.id])).rows;
  // Anterior = medições aprovadas desta obra com sequência menor.
  const anteriores = (
    await c.query(
      `SELECT mi.contrato_item_id, sum(mi.quantidade) AS q, sum(mi.valor_centavos) AS v FROM medicoes_itens mi JOIN medicoes x ON x.id = mi.medicao_id
        WHERE x.contrato_id = $1 AND x.status = 'aprovada' AND x.sequencia < $2 GROUP BY mi.contrato_item_id`,
      [m.contrato_id, m.sequencia],
    )
  ).rows;
  const ant = (itemId: string | null) => anteriores.find((a) => (a.contrato_item_id ?? null) === itemId);
  const itens =
    k.tipo === 'itens' || lancados.some((l) => l.contrato_item_id)
      ? k.itens.map((i) => {
          const atual = lancados.find((l) => l.contrato_item_id === i.id);
          const qAnt = Number(ant(i.id)?.q ?? 0);
          const qAtual = Number(atual?.quantidade ?? 0);
          return {
            contratoItemId: i.id,
            descricao: i.descricao,
            unidade: i.unidade,
            quantidadeContrato: i.quantidade,
            precoUnitario: i.precoUnitario,
            totalContrato: i.total,
            anterior: r3(qAnt),
            atual: r3(qAtual),
            acumulado: r3(qAnt + qAtual),
            saldo: r3(i.quantidade - qAnt - qAtual),
            valorAnterior: Math.round(qAnt * i.precoUnitario * 100) / 100,
            valorAtual: reais(atual?.valor_centavos ?? 0)!,
            percentualAcumulado: i.quantidade > 0 ? Math.round(((qAnt + qAtual) / i.quantidade) * 10000) / 10000 : 0,
          };
        })
      : [];
  const valorAnterior = anteriores.reduce((s, a) => s + Number(a.v), 0);
  const valorContratoCent = cent(k.resumo.valorContrato);
  const valorAtual = Number(m.valor_centavos);
  const regras = await lerRegras(c, empresaId);
  const aut = (
    await c.query(
      "SELECT id, numero, status FROM autorizacoes_pagamento WHERE medicao_id = $1 AND status IN ('aguardando_aprovacao', 'aprovada') LIMIT 1",
      [m.id],
    )
  ).rows[0];
  const descontos = (await c.query('SELECT d.id, d.descricao, d.valor_centavos, d.plano_conta_id, pc.codigo, pc.nome FROM medicoes_descontos d LEFT JOIN plano_contas pc ON pc.id = d.plano_conta_id WHERE d.medicao_id = $1 ORDER BY d.ordem', [m.id])).rows;
  const totalDescontos = descontos.reduce((s, x) => s + Number(x.valor_centavos), 0);
  const contaAtiva = await medicaoTemConta(c, m.id);
  const fotos = (await c.query('SELECT f.id, f.legenda, f.ordem, f.criado_em, u.nome AS enviado_por FROM medicoes_fotos f LEFT JOIN usuarios u ON u.id = f.enviado_por_id WHERE f.medicao_id = $1 ORDER BY f.ordem, f.criado_em', [m.id])).rows;
  return {
    id: m.id as string,
    numero: m.numero as number,
    sequencia: m.sequencia as number,
    contratoId: k.id,
    contrato: { numero: k.numero, objeto: k.objeto, tipo: k.tipo, escopo: k.escopo, fornecedor: k.fornecedor, retencoes: k.retencoes, valor: k.resumo.valorContrato, status: k.status, prazoPagamentoDias: k.prazoPagamentoDias, formaPagamento: k.formaPagamento },
    periodoInicio: m.periodo_inicio as string,
    periodoFim: m.periodo_fim as string,
    data: m.data as string,
    valor: reais(valorAtual)!,
    observacao: m.observacao as string | null,
    base: m.base as 'quantidades' | 'percentual' | 'valor' | null,
    percentual: m.percentual === null ? null : Number(m.percentual),
    descontos: descontos.map((x) => ({ id: x.id as string, descricao: x.descricao as string, valor: reais(x.valor_centavos)!, planoContaId: (x.plano_conta_id ?? null) as string | null, planoConta: x.plano_conta_id ? `${x.codigo} ${x.nome}` : null })),
    /** A categoria do desconto vale até a conta a pagar nascer. */
    descontosCategorizaveis: m.status !== 'cancelada' && !contaAtiva,
    totalDescontos: reais(totalDescontos)!,
    status: m.status as 'rascunho' | 'aguardando_aprovacao' | 'aprovada' | 'reprovada' | 'cancelada',
    criadoPor: m.criado_por as string | null,
    enviadoAprovacaoEm: m.enviado_aprovacao_em as string | null,
    aprovadoPor: m.aprovado_por as string | null,
    aprovadoEm: m.aprovado_em as string | null,
    aprovacaoAutomatica: !!m.aprovacao_automatica,
    motivoReprovacao: m.motivo_reprovacao as string | null,
    itens,
    /** Registro fotográfico, sem a imagem: ela vem de /medicoes/:id/fotos/:fotoId. */
    fotos: fotos.map((f) => ({ id: f.id as string, legenda: f.legenda as string | null, ordem: f.ordem as number, enviadoPor: f.enviado_por as string | null, enviadoEm: f.criado_em as string })),
    fotosEditaveis: !usuario?.somenteLeitura && fotosAbertas(m, !!aut),
    totais: {
      contrato: k.resumo.valorContrato,
      anterior: reais(valorAnterior)!,
      atual: reais(valorAtual)!,
      acumulado: reais(valorAnterior + valorAtual)!,
      saldo: reais(valorContratoCent - valorAnterior - valorAtual)!,
      percentualAcumulado: valorContratoCent > 0 ? Math.round(((valorAnterior + valorAtual) / valorContratoCent) * 10000) / 10000 : 0,
    },
    retencoesPrevistas: (() => {
      const x = calcularRetencoes({ caucao_pct: k.retencoes.caucao, iss_pct: k.retencoes.iss, inss_pct: k.retencoes.inss, ir_pct: k.retencoes.ir, pcc_pct: k.retencoes.pcc }, valorAtual);
      return { caucao: reais(x.caucao)!, iss: reais(x.iss)!, inss: reais(x.inss)!, ir: reais(x.ir)!, pcc: reais(x.pcc)!, liquido: reais(x.liquido)!, descontos: reais(totalDescontos)!, liquidoAPagar: reais(x.liquido - totalDescontos)! };
    })(),
    notaId: (m.nota_id ?? null) as string | null,
    autorizacao: aut ? { id: aut.id as string, numero: aut.numero as number, status: aut.status as string } : null,
    podeAprovar: usuario ? podeAprovarDocumento(usuario, valorAtual, regras, m) : false,
    autorNaoAprova: usuario ? m.status === 'aguardando_aprovacao' && podeAprovar(usuario, valorAtual, regras) && ehAutorDoDocumento(usuario, m) : false,
    regrasAprovacao: textoRegras(regras),
  };
}

/** OS do contrato com quantidade que pode ser medida agora (aferida, ou concluída quando a obra não exige aferição). */
async function osAMedir(c: Cliente | Banco, contratoId: string) {
  const r = await c.query(
    `SELECT o.id, o.numero, o.obra_id, o.unidade, o.contrato_item_id, n.codigo, n.descricao
       FROM canteiro_os o JOIN contratos_itens ci ON ci.id = o.contrato_item_id JOIN canteiro_frentes f ON f.id = o.frente_id JOIN eap_nos n ON n.id = f.eap_no_id
      WHERE ci.contrato_id = $1 AND o.status <> 'cancelada' ORDER BY o.numero`,
    [contratoId],
  );
  const controles = new Map<string, Awaited<ReturnType<typeof controleDasOs>>>();
  const lista = [];
  for (const o of r.rows) {
    if (!controles.has(o.obra_id)) controles.set(o.obra_id, await controleDasOs(c, o.obra_id));
    const k = controles.get(o.obra_id)!.os.get(o.id);
    if (!k || (k.aMedir <= 0 && !(k.quantidade === null && k.status === 'concluida' && !controles.get(o.obra_id)!.travas.medeSoAferido))) continue;
    lista.push({ id: o.id as string, codigo: codigoOs(Number(o.numero)), contratoItemId: o.contrato_item_id as string, quantidade: k.aMedir, unidade: o.unidade as string, servico: `${o.codigo} ${o.descricao}` });
  }
  return lista;
}

/** Reparte a quantidade medida de cada item entre as OS escolhidas; o que sobrar continua a medir. */
async function ligarOsNaMedicao(c: Cliente, contratoId: string, medicaoId: string, osIds: string[]) {
  await c.query('DELETE FROM medicoes_os WHERE medicao_id = $1', [medicaoId]);
  if (!osIds.length) return;
  const escolhidas = (await osAMedir(c, contratoId)).filter((o) => osIds.includes(o.id));
  if (escolhidas.length !== new Set(osIds).size) throw new ErroHttp(409, 'Alguma OS escolhida não tem quantidade a medir, é de outro contrato ou já foi medida.');
  const resta = new Map(
    (await c.query('SELECT contrato_item_id, sum(quantidade) AS q FROM medicoes_itens WHERE medicao_id = $1 AND contrato_item_id IS NOT NULL GROUP BY 1', [medicaoId])).rows.map((x) => [x.contrato_item_id as string, Number(x.q)]),
  );
  for (const o of escolhidas) {
    const q = Math.min(o.quantidade, resta.get(o.contratoItemId) ?? 0);
    resta.set(o.contratoItemId, r3((resta.get(o.contratoItemId) ?? 0) - q));
    if (q > 0 || o.quantidade === 0) await c.query('INSERT INTO medicoes_os (medicao_id, os_id, quantidade) VALUES ($1,$2,$3)', [medicaoId, o.id, r3(q)]);
  }
}

/** Obra que só mede o que foi aferido: cada item do contrato fica limitado ao aferido nas OS dele. */
async function conferirAferido(c: Cliente, medicaoId: string, contratoId: string, justificativa: string | null, podeLiberar: boolean) {
  const r = await c.query(
    `SELECT ci.descricao, ci.unidade, sum(mi.quantidade) AS agora,
            coalesce((SELECT sum(o.aferido) FROM canteiro_os o WHERE o.contrato_item_id = ci.id AND o.status <> 'cancelada'), 0) AS aferido,
            coalesce((SELECT sum(x.quantidade) FROM medicoes_itens x JOIN medicoes m ON m.id = x.medicao_id WHERE x.contrato_item_id = ci.id AND m.status <> 'cancelada' AND m.id <> $1), 0) AS outros
       FROM medicoes_itens mi JOIN contratos_itens ci ON ci.id = mi.contrato_item_id JOIN contratos k ON k.id = ci.contrato_id JOIN obras b ON b.id = k.obra_id
      WHERE mi.medicao_id = $1 AND k.id = $2 AND b.mede_so_aferido AND ci.indireto_no_id IS NULL
      GROUP BY ci.id`,
    [medicaoId, contratoId],
  );
  const passou = r.rows.filter((x) => Number(x.agora) > Number(x.aferido) - Number(x.outros) + 0.0005);
  let motivo: string | null = null;
  if (passou.length) {
    const x = passou[0];
    const saldo = Math.max(0, r3(Number(x.aferido) - Number(x.outros)));
    if (!justificativa || justificativa.length < 5)
      throw new ErroHttp(409, `"${x.descricao}": há ${saldo.toLocaleString('pt-BR')} ${x.unidade} aferidos a medir e a medição tem ${Number(x.agora).toLocaleString('pt-BR')}. Peça a aferição ao mestre ou ao engenheiro de obra${podeLiberar ? ' ou escreva a justificativa para medir assim mesmo' : ''}.`, { codigo: 'sem_afericao' });
    if (!podeLiberar) throw new ErroHttp(403, 'Só o gestor ou o dono libera medição acima do aferido.');
    motivo = justificativa;
  }
  await c.query('UPDATE medicoes SET justificativa_sem_afericao = $2 WHERE id = $1', [medicaoId, motivo]);
}

const esquemaMedicao = z.object({
  contratoId: z.string().regex(UUID, 'Escolha o contrato.'),
  // OS de campo concluídas que esta medição está pagando.
  osIds: z.array(z.string().regex(UUID)).max(500).optional(),
  // Exceção do gestor quando a obra só mede o que foi aferido.
  justificativaSemAfericao: z.string().trim().max(500).optional(),
  periodoInicio: dataObr('Informe o início do período medido.'),
  periodoFim: dataObr('Informe o fim do período medido.'),
  data: dataOpc,
  observacao: texto(1000),
  itens: z.array(z.object({ contratoItemId: z.string().regex(UUID), quantidade: naoNegativo('Quantidade inválida.'), valor: z.number().positive().max(1e12).optional() })).max(200).optional().default([]),
  valor: z.union([positivo('Valor inválido.'), z.null()]).optional().default(null),
  percentual: z.union([positivo('Percentual inválido.'), z.null()]).optional().default(null),
  // Valores a deduzir do pagamento ao terceiro (adiantamento, alimentação, EPI...).
  descontos: z
    .array(z.object({ descricao: z.string({ required_error: 'Informe o que é o desconto.' }).trim().min(1, 'Informe o que é o desconto.').max(120), valor: positivo('Valor do desconto inválido.'), planoContaId: uuidOpc }))
    .max(50, 'Até 50 descontos por medição.')
    .optional()
    .default([]),
});

/** Lançada a medição, ela segue sozinha para o gestor (ou já sai aprovada, se o valor está abaixo do limite de dispensa). */
async function encaminharAoGestor(c: Cliente, empresaId: string, usuarioId: string, medicaoId: string) {
  const v = Number((await c.query('SELECT valor_centavos FROM medicoes WHERE id = $1', [medicaoId])).rows[0].valor_centavos);
  if (dispensaAprovacao(v, await lerRegras(c, empresaId)))
    await c.query("UPDATE medicoes SET status = 'aprovada', enviado_aprovacao_em = now(), aprovado_em = now(), aprovado_por_id = NULL, aprovacao_automatica = true, motivo_reprovacao = NULL WHERE id = $1", [medicaoId]);
  else await c.query("UPDATE medicoes SET status = 'aguardando_aprovacao', enviado_aprovacao_em = now(), enviado_aprovacao_por_id = $2, motivo_reprovacao = NULL WHERE id = $1", [medicaoId, usuarioId]);
  await auditar(c, { empresaId, usuarioId, acao: 'alterar', entidade: 'medicoes', entidadeId: medicaoId, depois: { acao: 'enviar para aprovação', valor: v / 100, automatico: true } });
}

/** Grava os itens (ou o valor do contrato global) e confere o saldo. Devolve o valor em centavos. */
async function gravarMedicao(c: Cliente, empresaId: string, medicaoId: string, k: LinhaContrato, d: z.infer<typeof esquemaMedicao>) {
  if (d.periodoFim < d.periodoInicio) throw new ErroHttp(400, 'O fim do período é antes do início.');
  await c.query('DELETE FROM medicoes_itens WHERE medicao_id = $1', [medicaoId]);
  let total = 0;
  // O contrato global com planilha também mede por quantitativos; o saldo do valor global continua valendo.
  const porItens = k.tipo === 'itens' || d.itens.some((i) => i.quantidade > 0);
  const saldoGlobal = async (v: number) => {
    const global = Number(k.valor_global_centavos);
    const outros = Number(
      (await c.query(`SELECT coalesce(sum(valor_centavos), 0) AS v FROM medicoes WHERE contrato_id = $1 AND id <> $2 AND status IN ${MEDICAO_CONTA}`, [k.id, medicaoId])).rows[0].v,
    );
    if (v > global - outros) throw new ErroHttp(409, `A medição passa do saldo do contrato (${((global - outros) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}). Faça um aditivo antes.`);
  };
  if (porItens) {
    const itens = (
      await c.query(
        `SELECT ci.*, coalesce((SELECT sum(mi.quantidade) FROM medicoes_itens mi JOIN medicoes m ON m.id = mi.medicao_id
                                 WHERE mi.contrato_item_id = ci.id AND m.status IN ${MEDICAO_CONTA} AND m.id <> $2), 0) AS outros
           FROM contratos_itens ci WHERE ci.contrato_id = $1`,
        [k.id, medicaoId],
      )
    ).rows;
    // Por percentual: aplica o % a cada item, sobre o quantitativo contratado. Por quantitativos: o que foi digitado.
    const lista = k.tipo === 'itens' && d.percentual !== null ? itens.map((i) => ({ contratoItemId: i.id as string, quantidade: (Number(i.quantidade) * d.percentual!) / 100 })) : d.itens;
    for (const l of lista) {
      if (!l.quantidade) continue;
      const i = itens.find((x) => x.id === l.contratoItemId);
      if (!i) throw new ErroHttp(400, 'Item não pertence ao contrato.');
      const saldo = Number(i.quantidade) - Number(i.outros);
      if (l.quantidade > saldo + 0.0005)
        throw new ErroHttp(409, `"${i.descricao}": a medição (${l.quantidade.toLocaleString('pt-BR')}) passa do saldo do contrato (${r3(saldo).toLocaleString('pt-BR')} ${i.unidade}). Faça um aditivo no contrato antes.`);
      const preco = Number(i.preco_unitario_centavos);
      let v = Math.round(r3(l.quantidade) * preco);
      // Valor digitado na tela: vale exatamente o que foi digitado, desde que bata com a quantidade
      // (a quantidade tem 3 casas, então o valor difere até meio milésimo do preço, mais um centavo).
      const digitado = (l as { valor?: number }).valor;
      if (digitado !== undefined) {
        const vc = cent(digitado);
        if (Math.abs(vc - r3(l.quantidade) * preco) <= preco * 0.0005 + 1) v = vc;
      }
      total += v;
      await c.query('INSERT INTO medicoes_itens (empresa_id, medicao_id, contrato_item_id, quantidade, valor_centavos) VALUES ($1,$2,$3,$4,$5)', [empresaId, medicaoId, i.id, r3(l.quantidade), v]);
    }
    if (k.tipo === 'global') await saldoGlobal(total);
  } else {
    const v = d.valor !== null ? cent(d.valor) : d.percentual !== null ? Math.round((Number(k.valor_global_centavos) * d.percentual) / 100) : 0;
    await saldoGlobal(v);
    total = v;
    if (v) await c.query('INSERT INTO medicoes_itens (empresa_id, medicao_id, contrato_item_id, quantidade, valor_centavos) VALUES ($1,$2,NULL,0,$3)', [empresaId, medicaoId, v]);
  }
  if (total <= 0) throw new ErroHttp(400, 'Informe o que foi executado no período.');
  const descontos = d.descontos ?? [];
  const somaDescontos = descontos.reduce((s, x) => s + cent(x.valor), 0);
  if (somaDescontos > total) throw new ErroHttp(400, 'Os descontos passam do valor da medição.');
  await validarCategoriasDesconto(c, empresaId, descontos.map((x) => x.planoContaId));
  await c.query('DELETE FROM medicoes_descontos WHERE medicao_id = $1', [medicaoId]);
  for (const [i, x] of descontos.entries())
    await c.query('INSERT INTO medicoes_descontos (empresa_id, medicao_id, ordem, descricao, valor_centavos, plano_conta_id) VALUES ($1,$2,$3,$4,$5,$6)', [empresaId, medicaoId, i + 1, x.descricao, cent(x.valor), x.planoContaId ?? null]);
  const base = porItens ? (k.tipo === 'itens' && d.percentual !== null ? 'percentual' : 'quantidades') : d.valor !== null ? 'valor' : d.percentual !== null ? 'percentual' : null;
  await c.query('UPDATE medicoes SET valor_centavos = $2, base = $3, percentual = $4, atualizado_em = now() WHERE id = $1', [medicaoId, total, base, base === 'quantidades' ? null : d.percentual]);
  return total;
}

/** Nota de fornecimento confirmada: a entrega vira medição aprovada do contrato, sem autorização de pagamento. */
export async function registrarMedicaoDaNota(c: Cliente, empresaId: string, n: Record<string, any>, usuarioId: string) {
  const k = await carregarContrato(c, empresaId, n.contrato_id, true);
  if (k.status !== 'vigente') throw new ErroHttp(409, `O contrato ${k.numero} não está vigente.`);
  const itens = ((n.contrato_itens ?? []) as { contratoItemId: string; quantidade: number }[]).filter((i) => i.quantidade > 0);
  const temItens = (await c.query('SELECT 1 FROM contratos_itens WHERE contrato_id = $1 LIMIT 1', [k.id])).rowCount;
  if (temItens && !itens.length) throw new ErroHttp(400, 'Informe as quantidades do contrato entregues nesta nota.');
  const numero = await proximoNumero(c, 'medicoes', empresaId);
  const data = String(n.data_emissao instanceof Date ? n.data_emissao.toISOString() : n.data_emissao ?? hojeBrasil()).slice(0, 10);
  const documento = `Nota ${n.numero ?? 's/n'}`;
  const m = (
    await c.query(
      'INSERT INTO medicoes (empresa_id, numero, contrato_id, periodo_inicio, periodo_fim, data, observacao, criado_por_id, nota_id) VALUES ($1,$2,$3,$4,$4,$4,$5,$6,$7) RETURNING id',
      [empresaId, numero, k.id, data, `Entrega registrada pela ${documento}. O pagamento é o da nota.`, usuarioId, n.id],
    )
  ).rows[0];
  await gravarMedicao(c, empresaId, m.id, k, {
    contratoId: k.id, periodoInicio: data, periodoFim: data, data, observacao: null,
    itens: temItens ? itens : [], valor: temItens ? null : Number(n.total_centavos) / 100, percentual: null, descontos: [],
  });
  await c.query("UPDATE medicoes SET status = 'aprovada', aprovado_em = now(), aprovado_por_id = $2 WHERE id = $1", [m.id, usuarioId]);
  await renumerarMedicoes(c, k.id as string);
  await auditar(c, { empresaId, usuarioId, acao: 'criar', entidade: 'medicoes', entidadeId: m.id, depois: { numero, origem: documento } });
}

// ---------------------------------------------------------------- autorização de pagamento

async function detalharAutorizacao(c: Cliente, empresaId: string, id: string, usuario?: { id: string; perfil: string; administrador: boolean; somenteLeitura?: boolean }) {
  if (!UUID.test(id)) throw naoEncontrado('Autorização');
  const a = (
    await c.query(
      `SELECT a.*, m.sequencia AS medicao_sequencia, m.numero AS medicao_numero, m.periodo_inicio, m.periodo_fim, ua.nome AS aprovado_por, uc.nome AS criado_por,
              (SELECT json_agg(json_build_object('numero', p.numero, 'vencimento', p.vencimento, 'valor', p.valor_centavos, 'status', p.status, 'pagoEm', p.data_pagamento, 'obs', p.observacoes) ORDER BY p.numero)
                 FROM parcelas p WHERE p.lancamento_id = a.lancamento_id) AS parcelas,
              (SELECT json_agg(json_build_object('numero', p.numero, 'vencimento', p.vencimento, 'valor', p.valor_centavos, 'status', p.status, 'obs', p.observacoes) ORDER BY p.numero)
                 FROM parcelas p WHERE p.lancamento_id = a.lancamento_impostos_id) AS parcelas_impostos
         FROM autorizacoes_pagamento a LEFT JOIN medicoes m ON m.id = a.medicao_id
         LEFT JOIN usuarios ua ON ua.id = a.aprovado_por_id LEFT JOIN usuarios uc ON uc.id = a.criado_por_id
        WHERE a.id = $1 AND a.empresa_id = $2`,
      [id, empresaId],
    )
  ).rows[0];
  if (!a) throw naoEncontrado('Autorização');
  const k = await detalharContrato(c, empresaId, a.contrato_id);
  const regras = await lerRegras(c, empresaId);
  const parc = (x: any) => ({ numero: x.numero, vencimento: x.vencimento, valor: reais(x.valor)!, status: x.status, pagoEm: x.pagoEm ?? null, observacao: x.obs ?? null });
  return {
    id: a.id as string,
    numero: a.numero as number,
    tipo: a.tipo as 'medicao' | 'caucao',
    contratoId: k.id,
    contrato: { numero: k.numero, objeto: k.objeto, fornecedor: k.fornecedor, planoConta: k.planoConta, centroCusto: k.centroCusto, retencoes: k.retencoes },
    medicao: a.medicao_id ? { id: a.medicao_id as string, numero: a.medicao_numero as number, sequencia: a.medicao_sequencia as number, periodoInicio: a.periodo_inicio as string, periodoFim: a.periodo_fim as string } : null,
    data: a.data as string,
    vencimento: a.vencimento as string,
    bruto: reais(a.bruto_centavos)!,
    caucao: reais(a.caucao_centavos)!,
    iss: reais(a.iss_centavos)!,
    inss: reais(a.inss_centavos)!,
    ir: reais(a.ir_centavos)!,
    pcc: reais(a.pcc_centavos)!,
    impostos: reais(Number(a.iss_centavos) + Number(a.inss_centavos) + Number(a.ir_centavos) + Number(a.pcc_centavos))!,
    descontos: reais(a.descontos_centavos)!,
    liquido: reais(a.liquido_centavos)!,
    documento: a.documento as string | null,
    formaPagamento: a.forma_pagamento as string | null,
    observacao: a.observacao as string | null,
    status: a.status as 'aguardando_aprovacao' | 'aprovada' | 'reprovada' | 'cancelada',
    criadoPor: a.criado_por as string | null,
    enviadoAprovacaoEm: a.enviado_aprovacao_em as string,
    aprovadoPor: a.aprovado_por as string | null,
    aprovadoEm: a.aprovado_em as string | null,
    aprovacaoAutomatica: !!a.aprovacao_automatica,
    motivoReprovacao: a.motivo_reprovacao as string | null,
    lancamentoId: a.lancamento_id as string | null,
    lancamentoImpostosId: a.lancamento_impostos_id as string | null,
    parcelas: ((a.parcelas ?? []) as any[]).map(parc),
    parcelasImpostos: ((a.parcelas_impostos ?? []) as any[]).map(parc),
    pago: ((a.parcelas ?? []) as any[]).length > 0 && ((a.parcelas ?? []) as any[]).every((p) => p.status === 'paga'),
    podeAprovar: usuario ? podeAprovarDocumento(usuario, Number(a.bruto_centavos), regras, a) : false,
    autorNaoAprova: usuario ? a.status === 'aguardando_aprovacao' && podeAprovar(usuario, Number(a.bruto_centavos), regras) && ehAutorDoDocumento(usuario, a) : false,
    regrasAprovacao: textoRegras(regras),
  };
}

/** No recebimento pelo financeiro (nota confirmada ou "receber sem nota"): conta a pagar do prestador (líquido) e, se houver, a dos impostos retidos (vence dia 20 do mês seguinte). */
export async function gerarContasAPagar(c: Cliente, empresaId: string, autorizacaoId: string, usuarioId: string) {
  const a = (await c.query('SELECT a.*, m.sequencia, m.periodo_fim FROM autorizacoes_pagamento a LEFT JOIN medicoes m ON m.id = a.medicao_id WHERE a.id = $1', [autorizacaoId])).rows[0];
  const k = (await c.query('SELECT k.*, coalesce(f.nome_fantasia, f.razao_social) AS fornecedor FROM contratos k JOIN fornecedores f ON f.id = k.fornecedor_id WHERE k.id = $1', [a.contrato_id])).rows[0];
  const competencia = a.tipo === 'medicao' ? a.periodo_fim : a.data;
  const ref = a.tipo === 'medicao' ? `Medição ${a.sequencia} · contrato ${k.numero}` : `Liberação da caução · contrato ${k.numero}`;
  const doc = `AP ${String(a.numero).padStart(4, '0')}${a.documento ? ` · ${a.documento}` : ''}`;
  const lanc = async (descricao: string, valor: number, fornecedorId: string | null, parcelas: { venc: string; valor: number; obs: string | null }[], abatimentos: { descricao: string; valor: number; plano: string }[] = []) => {
    const l = (
      await c.query(
        `INSERT INTO lancamentos (empresa_id, tipo, competencia, descricao, documento, valor_total_centavos, fornecedor_id, origem, observacoes, criado_por_id)
         VALUES ($1,'despesa',$2,$3,$4,$5,$6,'suprimentos',$7,$8) RETURNING id`,
        [empresaId, competencia, descricao, doc, valor, fornecedorId, `Gerado pela autorização de pagamento nº ${a.numero} (Suprimentos).`, usuarioId],
      )
    ).rows[0];
    await c.query('INSERT INTO apropriacoes (empresa_id, lancamento_id, plano_conta_id, centro_custo_id, descricao, valor_centavos) VALUES ($1,$2,$3,$4,$5,$6)', [empresaId, l.id, k.plano_conta_id, k.centro_custo_id, ref, valor + abatimentos.reduce((s, x) => s + x.valor, 0)]);
    for (const x of abatimentos)
      await c.query('INSERT INTO apropriacoes (empresa_id, lancamento_id, plano_conta_id, centro_custo_id, descricao, valor_centavos) VALUES ($1,$2,$3,$4,$5,$6)', [empresaId, l.id, x.plano, k.centro_custo_id, `Desconto: ${x.descricao}`.slice(0, 200), -x.valor]);
    for (const [i, p] of parcelas.entries())
      await c.query('INSERT INTO parcelas (empresa_id, lancamento_id, numero, vencimento, valor_centavos, forma_pagamento, observacoes) VALUES ($1,$2,$3,$4,$5,$6,$7)', [empresaId, l.id, i + 1, p.venc, p.valor, a.forma_pagamento, p.obs]);
    await auditar(c, { empresaId, usuarioId, acao: 'criar', entidade: 'lancamentos', entidadeId: l.id, depois: { origem: 'suprimentos', autorizacao: a.numero, valor: valor / 100 } });
    return l.id as string;
  };
  // Desconto com categoria: o serviço entra sem ele e a categoria escolhida é abatida. Sem categoria, só reduz o serviço.
  const abatimentos = a.medicao_id
    ? (await c.query('SELECT descricao, valor_centavos, plano_conta_id FROM medicoes_descontos WHERE medicao_id = $1 AND plano_conta_id IS NOT NULL ORDER BY ordem', [a.medicao_id])).rows.map((x) => ({
        descricao: x.descricao as string, valor: Number(x.valor_centavos), plano: x.plano_conta_id as string,
      }))
    : [];
  const principal = await lanc(`${k.fornecedor} · ${ref} · ${k.objeto}`.slice(0, 300), Number(a.liquido_centavos), k.fornecedor_id, [{ venc: a.vencimento, valor: Number(a.liquido_centavos), obs: null }], abatimentos);
  const impostos = [
    ['ISS retido', Number(a.iss_centavos)],
    ['INSS retido', Number(a.inss_centavos)],
    ['IR retido', Number(a.ir_centavos)],
    ['PIS/COFINS/CSLL retidos', Number(a.pcc_centavos)],
  ].filter(([, v]) => (v as number) > 0) as [string, number][];
  let lancImp: string | null = null;
  if (impostos.length) {
    const venc = `${somarMeses(`${String(competencia).slice(0, 7)}-01`, 1).slice(0, 7)}-20`;
    const soma = impostos.reduce((s, [, v]) => s + v, 0);
    lancImp = await lanc(`Impostos retidos · ${k.fornecedor} · ${ref}`.slice(0, 300), soma, null, impostos.map(([obs, v]) => ({ venc, valor: v, obs })));
  }
  await c.query('UPDATE autorizacoes_pagamento SET lancamento_id = $2, lancamento_impostos_id = $3 WHERE id = $1', [autorizacaoId, principal, lancImp]);
}

export async function cancelarContasAPagar(c: Cliente, a: Record<string, any>, usuarioId: string) {
  for (const l of [a.lancamento_id, a.lancamento_impostos_id].filter(Boolean)) {
    const pagas = (await c.query("SELECT count(*)::int AS n FROM parcelas WHERE lancamento_id = $1 AND status = 'paga'", [l])).rows[0].n;
    if (pagas) throw new ErroHttp(409, 'Já há pagamento lançado para esta autorização. Estorne o pagamento em Contas a pagar e receber antes.');
  }
  for (const l of [a.lancamento_id, a.lancamento_impostos_id].filter(Boolean)) {
    await c.query("UPDATE lancamentos SET status = 'cancelado', atualizado_em = now() WHERE id = $1", [l]);
    await c.query("UPDATE parcelas SET status = 'cancelada', atualizado_em = now() WHERE lancamento_id = $1 AND status = 'aberta'", [l]);
    await auditar(c, { empresaId: a.empresa_id, usuarioId, acao: 'excluir', entidade: 'lancamentos', entidadeId: l, depois: { status: 'cancelado', motivo: `autorização ${a.numero} cancelada` } });
  }
}

async function medicaoPara(c: Cliente, empresaId: string, id: string) {
  if (!UUID.test(id)) throw naoEncontrado('Medição');
  const m = (await c.query('SELECT * FROM medicoes WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [id, empresaId])).rows[0];
  if (!m) throw naoEncontrado('Medição');
  return m as Record<string, any>;
}

export const corpoPostAutorizacoes = z
.object({
  medicaoId: uuidOpc,
  contratoId: uuidOpc,
  tipo: z.enum(['medicao', 'caucao']).optional().default('medicao'),
  vencimento: dataOpc,
  documento: texto(80),
  formaPagamento: z.enum(FORMAS).optional().nullable().transform((v) => v ?? null),
  observacao: texto(500),
  // Ajuste manual das retenções (em R$), quando a nota de serviço trouxer valores diferentes.
  retencoes: z
    .object({ caucao: naoNegativo('Caução inválida.'), iss: naoNegativo('ISS inválido.'), inss: naoNegativo('INSS inválido.'), ir: naoNegativo('IR inválido.'), pcc: naoNegativo('PIS/COFINS/CSLL inválido.') })
    .optional()
    .nullable(),
});

/** Cria a autorização de pagamento (medição ou caução). Compartilhada por Suprimentos e pelo Financeiro. */
export async function criarAutorizacaoPagamento(banco: Banco, empresaId: string, u: NonNullable<FastifyRequest['usuario']>, d: z.infer<typeof corpoPostAutorizacoes>) {
    const id = await emTransacao(banco, async (c) => {
      let k: LinhaContrato;
      let bruto: number;
      let medicaoId: string | null = null;
      let ret: ReturnType<typeof calcularRetencoes>;
      if (d.tipo === 'medicao') {
        if (!d.medicaoId) throw new ErroHttp(400, 'Escolha a medição.');
        const m = await medicaoPara(c, empresaId, d.medicaoId);
        if (m.status !== 'aprovada') throw new ErroHttp(409, 'A medição precisa estar aprovada para autorizar o pagamento.');
        if (m.nota_id) throw new ErroHttp(409, 'Esta medição veio de uma nota fiscal e é paga pela própria nota.');
        if ((await c.query("SELECT 1 FROM autorizacoes_pagamento WHERE medicao_id = $1 AND status IN ('aguardando_aprovacao', 'aprovada')", [m.id])).rowCount)
          throw new ErroHttp(409, 'Esta medição já tem autorização de pagamento.');
        k = await carregarContrato(c, empresaId, m.contrato_id, true);
        bruto = Number(m.valor_centavos);
        medicaoId = m.id;
        ret = calcularRetencoes(k, bruto);
        if (d.retencoes) {
          const x = { caucao: cent(d.retencoes.caucao), iss: cent(d.retencoes.iss), inss: cent(d.retencoes.inss), ir: cent(d.retencoes.ir), pcc: cent(d.retencoes.pcc) };
          ret = { ...x, liquido: bruto - x.caucao - x.iss - x.inss - x.ir - x.pcc };
        }
      } else {
        if (!d.contratoId) throw new ErroHttp(400, 'Escolha o contrato.');
        const det = await detalharContrato(c, empresaId, d.contratoId);
        k = await carregarContrato(c, empresaId, d.contratoId, true);
        if (k.status !== 'encerrado') throw new ErroHttp(409, 'A caução é liberada no encerramento do contrato. Encerre o contrato antes.');
        bruto = cent(det.resumo.caucaoALiberar);
        if (bruto <= 0) throw new ErroHttp(409, 'Não há caução retida a liberar neste contrato.');
        ret = { caucao: 0, iss: 0, inss: 0, ir: 0, pcc: 0, liquido: bruto };
      }
      // Descontos da medição (adiantamento, alimentação, EPI...) também saem do que será pago.
      const descontos = medicaoId ? Number((await c.query('SELECT coalesce(sum(valor_centavos), 0) AS v FROM medicoes_descontos WHERE medicao_id = $1', [medicaoId])).rows[0].v) : 0;
      const liquido = ret.liquido - descontos;
      if (liquido <= 0) throw new ErroHttp(400, 'As retenções e os descontos não podem somar o valor todo.');
      const numero = await proximoNumero(c, 'autorizacoes_pagamento', empresaId);
      const hoje = hojeBrasil();
      const vencimento = d.vencimento ?? somarDias(hoje, Number(k.prazo_pagamento_dias ?? 15));
      const a = (
        await c.query(
          `INSERT INTO autorizacoes_pagamento (empresa_id, numero, tipo, contrato_id, medicao_id, data, vencimento, bruto_centavos, caucao_centavos, iss_centavos, inss_centavos,
                                               ir_centavos, pcc_centavos, descontos_centavos, liquido_centavos, documento, forma_pagamento, observacao, criado_por_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
          [empresaId, numero, d.tipo, k.id, medicaoId, hoje, vencimento, bruto, ret.caucao, ret.iss, ret.inss, ret.ir, ret.pcc, descontos, liquido, d.documento,
            d.formaPagamento ?? k.forma_pagamento, d.observacao, u.id],
        )
      ).rows[0];
      // Mesma regra dos pedidos: só a dispensa por valor aprova direto; o resto vai para a fila de aprovações.
      const regras = await lerRegras(c, empresaId);
      if (dispensaAprovacao(bruto, regras)) {
        await c.query("UPDATE autorizacoes_pagamento SET status = 'aprovada', aprovado_em = now(), aprovado_por_id = NULL, aprovacao_automatica = true WHERE id = $1", [a.id]);
      }
      await auditar(c, { empresaId, usuarioId: u.id, acao: 'criar', entidade: 'autorizacoes_pagamento', entidadeId: a.id, depois: { numero, tipo: d.tipo, bruto: bruto / 100, descontos: descontos / 100, liquido: liquido / 100 } });
      return a.id as string;
    });
  return detalharAutorizacao(banco, empresaId, id, u);
}

// ---------------------------------------------------------------- rotas

export function rotasContratos(banco: Banco) {
  return async function (app: FastifyInstance) {
    app.addHook('preHandler', exigir(banco, 'dono', 'gestor'));
    // Engenheiro de obra: só contratos e medições lançados no centro de custo das obras atribuídas a ele.
    app.addHook('preHandler', async (req) => {
      if (!ehEngenheiroDeObra(req.usuario)) return;
      const empresaId = empresaDo(req);
      const centros = await centrosPermitidos(banco, empresaId, req.usuario);
      const caminho = caminhoDaRota(req).replace(/^\/api\/sup/, '');
      const corpo = (req.body ?? {}) as { centroCustoId?: string | null; contratoId?: string };
      const centroDoContrato = async (id: string) =>
        (await banco.query('SELECT centro_custo_id FROM contratos WHERE id::text = $1 AND empresa_id = $2', [id, empresaId])).rows[0]?.centro_custo_id as string | null | undefined;
      const exigirCentro = (centro: string | null | undefined) => {
        if (!centro || !centros!.includes(centro)) throw new ErroHttp(403, 'Escolha o centro de custo de uma obra sob sua responsabilidade.');
      };
      let m: RegExpExecArray | null;
      if ((m = /^\/contratos\/([^/]+)/.exec(caminho))) {
        const centro = await centroDoContrato(m[1]);
        if (!centro || !centros!.includes(centro)) throw naoEncontrado('Contrato');
        if (req.method === 'PUT' && corpo.centroCustoId !== undefined) exigirCentro(corpo.centroCustoId);
      } else if ((m = /^\/medicoes\/([^/]+)/.exec(caminho))) {
        const r = await banco.query('SELECT k.centro_custo_id FROM medicoes m JOIN contratos k ON k.id = m.contrato_id WHERE m.id::text = $1 AND m.empresa_id = $2', [m[1], empresaId]);
        const centro = r.rows[0]?.centro_custo_id as string | null | undefined;
        if (!centro || !centros!.includes(centro)) throw naoEncontrado('Medição');
      } else if (caminho === '/contratos' && req.method === 'POST') {
        exigirCentro(corpo.centroCustoId);
      } else if (caminho === '/medicoes' && req.method === 'POST') {
        const centro = corpo.contratoId ? await centroDoContrato(corpo.contratoId) : null;
        if (!centro || !centros!.includes(centro)) throw naoEncontrado('Contrato');
      }
      // Listas (GET /contratos e /medicoes) são filtradas na rota.
    });

    // ----- Contratos
    app.get<{ Querystring: Record<string, string | undefined> }>('/contratos', async (req) => {
      const empresaId = empresaDo(req);
      const q = lerQuery({ status: opcaoQuery('status', ['rascunho', 'aguardando_aprovacao', 'reprovado', 'vigente', 'encerrado', 'cancelado'] as const), fornecedorId: idQuery('fornecedorId') }, req.query);
      const status = q.status ?? null;
      const centros = await centrosPermitidos(banco, empresaId, req.usuario);
      const ids = (
        await banco.query(
          `SELECT id FROM contratos WHERE empresa_id = $1 AND ($2::text IS NULL OR status = $2) AND ($2::text IS NOT NULL OR status IN ('rascunho', 'aguardando_aprovacao', 'reprovado', 'vigente'))
              AND ($3::uuid[] IS NULL OR centro_custo_id = ANY($3::uuid[])) AND ($4::uuid IS NULL OR fornecedor_id = $4)
            ORDER BY array_position(ARRAY['aguardando_aprovacao','reprovado','rascunho','vigente','encerrado','cancelado'], status), numero DESC LIMIT 300`,
          [empresaId, status, centros, q.fornecedorId ?? null],
        )
      ).rows;
      // Opções do filtro: prestadores com contrato nesta mesma situação, sem aplicar o filtro de prestador.
      const fornecedores = (
        await banco.query(
          `SELECT DISTINCT f.id, coalesce(f.nome_fantasia, f.razao_social) AS nome
             FROM contratos k JOIN fornecedores f ON f.id = k.fornecedor_id
            WHERE k.empresa_id = $1 AND ($2::text IS NULL OR k.status = $2) AND ($2::text IS NOT NULL OR k.status IN ('rascunho', 'aguardando_aprovacao', 'reprovado', 'vigente'))
              AND ($3::uuid[] IS NULL OR k.centro_custo_id = ANY($3::uuid[]))
            ORDER BY nome`,
          [empresaId, status, centros],
        )
      ).rows.map((x) => ({ id: x.id as string, nome: x.nome as string }));
      const contratos = [];
      for (const x of ids) {
        const k = await detalharContrato(banco, empresaId, x.id);
        contratos.push({
          id: k.id, numero: k.numero, status: k.status, fornecedor: k.fornecedor.nome, objeto: k.objeto, tipo: k.tipo, inicio: k.inicio, fim: k.fim, vencido: k.vencido,
          valor: k.resumo.valorContrato, medido: k.resumo.medido, saldo: k.resumo.saldo, percentualMedido: k.resumo.percentualMedido, pago: k.resumo.pago,
          medicoesPendentes: k.resumo.medicoesPendentes, medicoesSemAutorizacao: k.resumo.medicoesSemAutorizacao, caucaoALiberar: k.resumo.caucaoALiberar,
        });
      }
      return { contratos, fornecedores };
    });

    app.get<{ Params: { id: string } }>('/contratos/:id', async (req) => ({ contrato: await detalharContrato(banco, empresaDo(req), req.params.id, usuarioDe(req)) }));

    app.post('/contratos', { schema: { body: esquemaContrato } }, async (req, reply) => {
      const d = esquemaContrato.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      const id = await emTransacao(banco, async (c) => {
        await validarContrato(c, empresaId, d);
        const numero = await proximoNumero(c, 'contratos', empresaId);
        const k = (
          await c.query(
            `INSERT INTO contratos (empresa_id, numero, fornecedor_id, objeto, tipo, data_assinatura, inicio, fim, valor_global_centavos, plano_conta_id, centro_custo_id,
                                    prazo_pagamento_dias, forma_pagamento, caucao_pct, iss_pct, inss_pct, ir_pct, pcc_pct, observacao, criado_por_id,
                                    endereco_contratante, endereco_contratada, prazo_correcao_dias, garantia_meses, obra_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25) RETURNING id`,
            [empresaId, numero, d.fornecedorId, d.objeto, d.tipo, d.dataAssinatura, d.inicio, d.fim, d.tipo === 'global' ? cent(d.valorGlobal!) : null, d.planoContaId, d.centroCustoId,
              d.prazoPagamentoDias, d.formaPagamento, d.retencoes.caucao, d.retencoes.iss, d.retencoes.inss, d.retencoes.ir, d.retencoes.pcc, d.observacao, u.id,
              d.enderecoContratante, d.enderecoContratada, d.prazoCorrecaoDias, d.garantiaMeses, d.obraId],
          )
        ).rows[0];
        // No global a planilha é opcional: serve para medir por quantitativos.
        await gravarItensContrato(c, empresaId, k.id, d.itens);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'criar', entidade: 'contratos', entidadeId: k.id, depois: { numero, objeto: d.objeto } });
        return k.id as string;
      });
      reply.code(201);
      return { contrato: await detalharContrato(banco, empresaId, id, u) };
    });

    app.put<{ Params: { id: string } }>('/contratos/:id', { schema: { body: esquemaContrato } }, async (req) => {
      const d = esquemaContrato.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, req.params.id, true);
        if (!['rascunho', 'reprovado', 'vigente'].includes(k.status)) throw new ErroHttp(409, k.status === 'aguardando_aprovacao' ? 'Contrato aguardando aprovação não muda. Aguarde a decisão.' : 'Contrato encerrado ou cancelado não muda.');
        const temMedicao = (await c.query(`SELECT 1 FROM medicoes WHERE contrato_id = $1 AND status IN ${MEDICAO_CONTA}`, [k.id])).rowCount;
        // Contrato aprovado (vigente) não troca de prestador: a aprovação foi dada para aquele prestador.
        if (k.status === 'vigente' && d.fornecedorId !== k.fornecedor_id)
          throw new ErroHttp(409, 'Contrato aprovado não troca de prestador. Para contratar outro prestador, encerre ou cancele este contrato e faça um novo.');
        if (temMedicao && (d.tipo !== k.tipo || d.fornecedorId !== k.fornecedor_id)) throw new ErroHttp(409, 'Com medição lançada, o prestador e o tipo do contrato não mudam.');
        // Valor aprovado antes da alteração: o aditivo que aumentar o valor volta para aprovação.
        const valorAprovado = k.status === 'vigente' ? await valorDoContrato(c, k) : null;
        await validarContrato(c, empresaId, d);
        if (d.tipo === 'global' && temMedicao) {
          const medido = Number((await c.query(`SELECT coalesce(sum(valor_centavos), 0) AS v FROM medicoes WHERE contrato_id = $1 AND status IN ${MEDICAO_CONTA}`, [k.id])).rows[0].v);
          if (cent(d.valorGlobal!) < medido) throw new ErroHttp(409, 'O valor global não pode ficar abaixo do já medido.');
        }
        await c.query(
          `UPDATE contratos SET fornecedor_id = $2, objeto = $3, tipo = $4, data_assinatura = $5, inicio = $6, fim = $7, valor_global_centavos = $8, plano_conta_id = $9,
                  centro_custo_id = $10, prazo_pagamento_dias = $11, forma_pagamento = $12, caucao_pct = $13, iss_pct = $14, inss_pct = $15, ir_pct = $16, pcc_pct = $17,
                  observacao = $18, endereco_contratante = $19, endereco_contratada = $20, prazo_correcao_dias = $21, garantia_meses = $22,
                  obra_id = CASE WHEN $23 THEN $24 ELSE obra_id END, atualizado_em = now() WHERE id = $1`,
          [k.id, d.fornecedorId, d.objeto, d.tipo, d.dataAssinatura, d.inicio, d.fim, d.tipo === 'global' ? cent(d.valorGlobal!) : null, d.planoContaId, d.centroCustoId,
            d.prazoPagamentoDias, d.formaPagamento, d.retencoes.caucao, d.retencoes.iss, d.retencoes.inss, d.retencoes.ir, d.retencoes.pcc, d.observacao,
            d.enderecoContratante, d.enderecoContratada, d.prazoCorrecaoDias, d.garantiaMeses,
            Object.prototype.hasOwnProperty.call(req.body ?? {}, 'obraId'), d.obraId],
        );
        await gravarItensContrato(c, empresaId, k.id, d.itens);
        if (k.status === 'reprovado') await c.query("UPDATE contratos SET status = 'rascunho', motivo_reprovacao = NULL WHERE id = $1", [k.id]);
        // Aditivo com aumento de valor: o contrato volta para aprovação, com a alçada do novo valor (dispensa vale como no envio).
        // Redução de valor ou mudança sem efeito no valor seguem valendo sem nova aprovação.
        let novoValor: number | null = null;
        let voltouParaAprovacao = false;
        if (valorAprovado !== null) {
          novoValor = await valorDoContrato(c, await carregarContrato(c, empresaId, k.id));
          if (novoValor > valorAprovado && !dispensaAprovacao(novoValor, await lerRegras(c, empresaId))) {
            await c.query(
              "UPDATE contratos SET status = 'aguardando_aprovacao', enviado_aprovacao_em = now(), enviado_aprovacao_por_id = $2, motivo_reprovacao = NULL, atualizado_em = now() WHERE id = $1",
              [k.id, u.id],
            );
            voltouParaAprovacao = true;
          }
        }
        await auditar(c, {
          empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'contratos', entidadeId: k.id,
          antes: { status: k.status, objeto: k.objeto, ...(valorAprovado !== null ? { valor: valorAprovado / 100 } : {}) },
          depois: { objeto: d.objeto, aditivo: k.status === 'vigente', ...(novoValor !== null ? { valor: novoValor / 100 } : {}), ...(voltouParaAprovacao ? { status: 'aguardando_aprovacao' } : {}) },
        });
      });
      return { contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    // Prazos do termo jurídico, salvos direto da minuta (sem reabrir o formulário completo).
    const corpoPatchContratosPrazos = z
    .object({
      prazoCorrecaoDias: z.union([z.number().int().min(1).max(365), z.null()]),
      garantiaMeses: z.union([z.number().int().min(1).max(120), z.null()]),
    });
    app.patch<{ Params: { id: string } }>('/contratos/:id/prazos', { schema: { body: corpoPatchContratosPrazos } }, async (req) => {
      const d = corpoPatchContratosPrazos
        .parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, req.params.id, true);
        if (!['rascunho', 'reprovado', 'vigente'].includes(k.status)) throw new ErroHttp(409, 'Contrato neste status não muda os prazos.');
        await c.query('UPDATE contratos SET prazo_correcao_dias = $2, garantia_meses = $3, atualizado_em = now() WHERE id = $1', [k.id, d.prazoCorrecaoDias, d.garantiaMeses]);
        await auditar(c, {
          empresaId,
          usuarioId: u.id,
          acao: 'alterar',
          entidade: 'contratos',
          entidadeId: k.id,
          antes: { prazoCorrecaoDias: k.prazo_correcao_dias, garantiaMeses: k.garantia_meses },
          depois: { prazoCorrecaoDias: d.prazoCorrecaoDias, garantiaMeses: d.garantiaMeses },
        });
      });
      return { contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    const mudarStatusContrato =(rota: string, de: string[], para: string, msg: string, extra?: (c: Cliente, k: LinhaContrato) => Promise<void>) =>
      app.post<{ Params: { id: string } }>(`/contratos/:id/${rota}`, async (req) => {
        const empresaId = empresaDo(req);
        const u = usuarioDe(req);
        await emTransacao(banco, async (c) => {
          const k = await carregarContrato(c, empresaId, req.params.id, true);
          if (!de.includes(k.status)) throw new ErroHttp(409, msg);
          if (extra) await extra(c, k);
          await c.query(`UPDATE contratos SET status = $2, encerrado_em = CASE WHEN $2 = 'encerrado' THEN $3::date ELSE encerrado_em END, atualizado_em = now() WHERE id = $1`, [k.id, para, hojeBrasil()]);
                    await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'contratos', entidadeId: k.id, antes: { status: k.status }, depois: { status: para } });
        });
        return { contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
      });
    // ----- Aprovação do contrato (padrão: o dono aprova). Aprovado, fica vigente e recebe medições.

    // Recalcula as retenções das autorizações ainda sem pagamento pelas % atuais do contrato e regera as contas a pagar delas.
    // As com parcela paga ficam como estão. A nota anexada passa para o novo lançamento.
    app.post<{ Params: { id: string } }>('/contratos/:id/recalcular-retencoes', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      if (!['dono', 'gestor'].includes(u.perfil)) throw new ErroHttp(403, 'Só o dono e o gestor recalculam as retenções.');
      let n = 0;
      await emTransacao(banco, async (c) => {
        n = await recalcularAutorizacoes(c, empresaId, req.params.id, u.id);
      });
      return { recalculadas: n, contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    // Define as % de retenção do contrato (caução e impostos retidos) e já recalcula as autorizações ainda sem pagamento.
    const corpoPostContratosRetencoes = z.object({ retencoes: retencoesPct });
    app.post<{ Params: { id: string } }>('/contratos/:id/retencoes', { schema: { body: corpoPostContratosRetencoes } }, async (req) => {
      const d = corpoPostContratosRetencoes.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      if (!['dono', 'gestor'].includes(u.perfil)) throw new ErroHttp(403, 'Só o dono e o gestor mudam as retenções do contrato.');
      let n = 0;
      await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, req.params.id, true);
        if (!['rascunho', 'reprovado', 'vigente'].includes(k.status)) throw new ErroHttp(409, 'Contrato neste status não muda as retenções.');
        await c.query('UPDATE contratos SET caucao_pct = $2, iss_pct = $3, inss_pct = $4, ir_pct = $5, pcc_pct = $6, atualizado_em = now() WHERE id = $1', [k.id, d.retencoes.caucao, d.retencoes.iss, d.retencoes.inss, d.retencoes.ir, d.retencoes.pcc]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'contratos', entidadeId: k.id, antes: { retencoes: { caucao: pctNum(k.caucao_pct), iss: pctNum(k.iss_pct), inss: pctNum(k.inss_pct), ir: pctNum(k.ir_pct), pcc: pctNum(k.pcc_pct) } }, depois: { retencoes: d.retencoes } });
        n = await recalcularAutorizacoes(c, empresaId, k.id, u.id);
      });
      return { recalculadas: n, contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    // Aplica a categoria atual do contrato aos lançamentos gerados por ele que ainda têm parcela em aberto.
    // Lançamentos já quitados ficam como estão: o histórico pago não muda.
    app.post<{ Params: { id: string } }>('/contratos/:id/aplicar-categoria', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      let n = 0;
      await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, req.params.id, true);
        const ids = await lancamentosComOutraCategoria(c, empresaId, k.id, k.plano_conta_id);
        for (const id of ids) {
          await c.query('UPDATE apropriacoes SET plano_conta_id = $2 WHERE lancamento_id = $1 AND valor_centavos > 0', [id, k.plano_conta_id]);
          await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'lancamentos', entidadeId: id, depois: { acao: 'categoria do contrato aplicada', contrato: k.numero } });
        }
        n = ids.length;
      });
      return { aplicados: n, contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    app.post<{ Params: { id: string } }>('/contratos/:id/enviar-aprovacao', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, req.params.id, true);
        if (!['rascunho', 'reprovado'].includes(k.status)) throw new ErroHttp(409, 'Este contrato já foi enviado para aprovação.');
        const valor = await valorDoContrato(c, k);
        if (valor <= 0) throw new ErroHttp(400, 'O contrato não tem valor.');
        if (dispensaAprovacao(valor, await lerRegras(c, empresaId))) {
          await c.query("UPDATE contratos SET status = 'vigente', enviado_aprovacao_em = now(), aprovado_em = now(), aprovado_por_id = NULL, aprovacao_automatica = true, motivo_reprovacao = NULL, atualizado_em = now() WHERE id = $1", [k.id]);
        } else await c.query("UPDATE contratos SET status = 'aguardando_aprovacao', enviado_aprovacao_em = now(), enviado_aprovacao_por_id = $2, motivo_reprovacao = NULL, atualizado_em = now() WHERE id = $1", [k.id, u.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'contratos', entidadeId: k.id, depois: { acao: 'enviar para aprovação', valor: valor / 100 } });
      });
      return { contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    app.post<{ Params: { id: string } }>('/contratos/:id/aprovar', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, req.params.id, true);
        if (k.status !== 'aguardando_aprovacao') throw new ErroHttp(409, 'Este contrato não está aguardando aprovação.');
        const valor = await valorDoContrato(c, k);
        if (!podeAprovar(u, valor, await lerRegras(c, empresaId))) throw new ErroHttp(403, 'Você não tem alçada para aprovar este valor.');
        if (ehAutorDoDocumento(u, k)) throw new ErroHttp(403, MSG_AUTOR_NAO_APROVA);
        await c.query("UPDATE contratos SET status = 'vigente', aprovado_em = now(), aprovado_por_id = $2, aprovacao_automatica = false, atualizado_em = now() WHERE id = $1", [k.id, u.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'confirmar', entidade: 'contratos', entidadeId: k.id, depois: { acao: 'aprovar', valor: valor / 100 } });
      });
      return { contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    const corpoPostContratosReprovar = z.object({ motivo: z.string().trim().min(3, 'Escreva o motivo da reprovação.').max(500) });
    app.post<{ Params: { id: string } }>('/contratos/:id/reprovar', { schema: { body: corpoPostContratosReprovar } }, async (req) => {
      const d = corpoPostContratosReprovar.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, req.params.id, true);
        if (k.status !== 'aguardando_aprovacao') throw new ErroHttp(409, 'Este contrato não está aguardando aprovação.');
        if (!podeAprovar(u, await valorDoContrato(c, k), await lerRegras(c, empresaId))) throw new ErroHttp(403, 'Você não tem alçada para reprovar este valor.');
        await c.query("UPDATE contratos SET status = 'reprovado', motivo_reprovacao = $2, aprovado_por_id = $3, aprovado_em = now(), atualizado_em = now() WHERE id = $1", [k.id, d.motivo, u.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'contratos', entidadeId: k.id, depois: { acao: 'reprovar', motivo: d.motivo } });
      });
      return { contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    mudarStatusContrato('encerrar', ['vigente'], 'encerrado', 'Só contrato vigente é encerrado.', async (c, k) => {
      if ((await c.query("SELECT 1 FROM medicoes WHERE contrato_id = $1 AND status IN ('rascunho', 'aguardando_aprovacao')", [k.id])).rowCount)
        throw new ErroHttp(409, 'Há medição em rascunho ou aguardando aprovação. Conclua ou cancele antes de encerrar.');
    });
    mudarStatusContrato('reabrir', ['encerrado'], 'vigente', 'Só contrato encerrado é reaberto.');
    // Contrato cancelado volta a rascunho: pode ser editado e enviado para aprovação de novo.
    mudarStatusContrato('restaurar', ['cancelado'], 'rascunho', 'Só contrato cancelado volta a rascunho.');
    mudarStatusContrato('cancelar', ['rascunho', 'reprovado', 'aguardando_aprovacao', 'vigente'], 'cancelado', 'Este contrato já foi encerrado ou cancelado.', async (c, k) => {
      if ((await c.query(`SELECT 1 FROM medicoes WHERE contrato_id = $1 AND status IN ${MEDICAO_CONTA}`, [k.id])).rowCount)
        throw new ErroHttp(409, 'Contrato com medição não é cancelado: encerre-o.');
    });

    // ----- Medições
    app.get<{ Querystring: Record<string, string | undefined> }>('/medicoes', async (req) => {
      const empresaId = empresaDo(req);
      const st = lerQuery({ status: opcaoQuery('status', ['aprovacao', 'autorizar', 'aprovadas', 'canceladas'] as const) }, req.query).status ?? '';
      const r = await banco.query(
        `SELECT m.id, m.numero, m.sequencia, m.periodo_inicio, m.periodo_fim, m.data, m.valor_centavos, m.status, m.nota_id, k.numero AS contrato_numero, k.objeto,
                coalesce(f.nome_fantasia, f.razao_social) AS fornecedor,
                (SELECT json_build_object('id', a.id, 'numero', a.numero, 'status', a.status) FROM autorizacoes_pagamento a
                  WHERE a.medicao_id = m.id AND a.status IN ('aguardando_aprovacao', 'aprovada') LIMIT 1) AS autorizacao
           FROM medicoes m JOIN contratos k ON k.id = m.contrato_id JOIN fornecedores f ON f.id = k.fornecedor_id
          WHERE m.empresa_id = $1
            AND ($3::uuid[] IS NULL OR k.centro_custo_id = ANY($3::uuid[]))
            AND CASE $2
                  WHEN 'aprovacao' THEN m.status = 'aguardando_aprovacao'
                  WHEN 'autorizar' THEN m.status = 'aprovada' AND m.nota_id IS NULL AND NOT EXISTS (SELECT 1 FROM autorizacoes_pagamento a WHERE a.medicao_id = m.id AND a.status IN ('aguardando_aprovacao', 'aprovada'))
                  WHEN 'aprovadas' THEN m.status = 'aprovada'
                  WHEN 'canceladas' THEN m.status IN ('cancelada', 'reprovada')
                  ELSE m.status <> 'cancelada' AND (m.status <> 'aprovada' OR m.data > current_date - 180)
                END
          ORDER BY array_position(ARRAY['aguardando_aprovacao','reprovada','rascunho','aprovada','cancelada'], m.status), m.numero DESC LIMIT 500`,
        [empresaId, st, await centrosPermitidos(banco, empresaId, req.usuario)],
      );
      return {
        medicoes: r.rows.map((m) => ({
          id: m.id, numero: m.numero, sequencia: m.sequencia, periodoInicio: m.periodo_inicio, periodoFim: m.periodo_fim, data: m.data, valor: reais(m.valor_centavos),
          status: m.status, notaId: m.nota_id ?? null, contratoNumero: m.contrato_numero, objeto: m.objeto, fornecedor: m.fornecedor, autorizacao: m.autorizacao,
        })),
      };
    });

    app.get<{ Params: { id: string } }>('/medicoes/:id', async (req) => ({ medicao: await detalharMedicao(banco, empresaDo(req), req.params.id, usuarioDe(req)) }));

    const esquemaMaterial = z.object({ doPrestador: z.boolean() });
    app.put<{ Params: { id: string } }>('/contratos/:id/material', { schema: { body: esquemaMaterial } }, async (req) => {
      const d = esquemaMaterial.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      if (![u.perfil, u.perfilSecundario].some((p) => p === 'dono' || p === 'gestor')) throw new ErroHttp(403, 'Só o gestor ou o dono muda quem fornece o material.');
      await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, req.params.id, true);
        await c.query('UPDATE contratos SET material_do_prestador = $2, atualizado_em = now() WHERE id = $1', [k.id, d.doPrestador]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'contratos', entidadeId: k.id, depois: { materialDoPrestador: d.doPrestador } });
      });
      return { contrato: await detalharContrato(banco, empresaId, req.params.id, u) };
    });

    const liberaSemAfericao = (u: { perfil: string; perfilSecundario?: string | null }) => [u.perfil, u.perfilSecundario].some((p) => p === 'dono' || p === 'gestor');

    /** OS de campo do contrato com quantidade a medir. */
    app.get<{ Params: { id: string } }>('/contratos/:id/os-a-medir', async (req) => {
      const k = await carregarContrato(banco, empresaDo(req), req.params.id);
      return { os: await osAMedir(banco, k.id as string) };
    });

    app.post('/medicoes', { schema: { body: esquemaMedicao } }, async (req, reply) => {
      const d = esquemaMedicao.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      const id = await emTransacao(banco, async (c) => {
        const k = await carregarContrato(c, empresaId, d.contratoId, true);
        if (k.status !== 'vigente') throw new ErroHttp(409, 'Só contrato vigente (aprovado) recebe medição.');
        const numero = await proximoNumero(c, 'medicoes', empresaId);
        const m = (
          await c.query(
            'INSERT INTO medicoes (empresa_id, numero, contrato_id, periodo_inicio, periodo_fim, data, observacao, criado_por_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
            [empresaId, numero, k.id, d.periodoInicio, d.periodoFim, d.data ?? hojeBrasil(), d.observacao, u.id],
          )
        ).rows[0];
        const v = await gravarMedicao(c, empresaId, m.id, k, d);
        await conferirAferido(c, m.id, k.id as string, d.justificativaSemAfericao ?? null, liberaSemAfericao(u));
        if (d.osIds?.length) await ligarOsNaMedicao(c, k.id as string, m.id, d.osIds);
        await encaminharAoGestor(c, empresaId, u.id, m.id);
        await renumerarMedicoes(c, k.id as string);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'criar', entidade: 'medicoes', entidadeId: m.id, depois: { numero, contrato: k.numero, valor: v / 100 } });
        return m.id as string;
      });
      reply.code(201);
      return { medicao: await detalharMedicao(banco, empresaId, id, u) };
    });

    app.put<{ Params: { id: string } }>('/medicoes/:id', { schema: { body: esquemaMedicao } }, async (req) => {
      const d = esquemaMedicao.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const m = await medicaoPara(c, empresaId, req.params.id);
        if (!['rascunho', 'reprovada', 'aguardando_aprovacao'].includes(m.status)) throw new ErroHttp(409, 'Só medição em rascunho, reprovada ou aguardando aprovação é alterada.');
        if (d.contratoId !== m.contrato_id) throw new ErroHttp(400, 'A medição não muda de contrato.');
        const k = await carregarContrato(c, empresaId, m.contrato_id);
        await c.query("UPDATE medicoes SET periodo_inicio = $2, periodo_fim = $3, data = coalesce($4, data), observacao = $5, status = 'rascunho', motivo_reprovacao = NULL WHERE id = $1", [m.id, d.periodoInicio, d.periodoFim, d.data, d.observacao]);
        const v = await gravarMedicao(c, empresaId, m.id, k, d);
        await conferirAferido(c, m.id, k.id as string, d.justificativaSemAfericao ?? null, liberaSemAfericao(u));
        // As OS ligadas são repartidas de novo sobre as quantidades alteradas.
        const ligadas = d.osIds ?? (await c.query('SELECT os_id FROM medicoes_os WHERE medicao_id = $1', [m.id])).rows.map((x) => x.os_id as string);
        await ligarOsNaMedicao(c, k.id as string, m.id, ligadas);
        await encaminharAoGestor(c, empresaId, u.id, m.id);
        await renumerarMedicoes(c, k.id as string);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'medicoes', entidadeId: m.id, antes: { valor: Number(m.valor_centavos) / 100 }, depois: { valor: v / 100 } });
      });
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    // Categoria dos descontos: pode mudar mesmo com a medição aprovada, enquanto a conta a pagar não existir.
    const corpoPostDescontosCategorias = z.object({ descontos: z.array(z.object({ id: z.string().regex(UUID, 'Desconto inválido.'), planoContaId: uuidOpc })).min(1).max(50) });
    app.post<{ Params: { id: string } }>('/medicoes/:id/descontos-categorias', { schema: { body: corpoPostDescontosCategorias } }, async (req) => {
      const d = corpoPostDescontosCategorias.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const m = await medicaoPara(c, empresaId, req.params.id);
        if (m.status === 'cancelada') throw new ErroHttp(409, 'Medição cancelada não muda.');
        // Trava a autorização: o recebimento pelo financeiro não pode gerar a conta no meio da troca.
        await c.query('SELECT 1 FROM autorizacoes_pagamento WHERE medicao_id = $1 FOR UPDATE', [m.id]);
        if (await medicaoTemConta(c, m.id)) throw new ErroHttp(409, 'A conta a pagar desta medição já foi gerada. Ajuste as categorias no próprio lançamento.');
        await validarCategoriasDesconto(c, empresaId, d.descontos.map((x) => x.planoContaId));
        for (const x of d.descontos) {
          const r = await c.query('UPDATE medicoes_descontos SET plano_conta_id = $3 WHERE id = $1 AND medicao_id = $2', [x.id, m.id, x.planoContaId ?? null]);
          if (!r.rowCount) throw naoEncontrado('Desconto');
        }
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'medicoes', entidadeId: m.id, depois: { acao: 'categorias dos descontos', descontos: d.descontos } });
      });
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    app.post<{ Params: { id: string } }>('/medicoes/:id/enviar-aprovacao', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const m = await medicaoPara(c, empresaId, req.params.id);
        if (!['rascunho', 'reprovada'].includes(m.status)) throw new ErroHttp(409, 'Esta medição já foi enviada.');
        const regras = await lerRegras(c, empresaId);
        const v = Number(m.valor_centavos);
        if (dispensaAprovacao(v, regras))
          await c.query("UPDATE medicoes SET status = 'aprovada', enviado_aprovacao_em = now(), aprovado_em = now(), aprovado_por_id = NULL, aprovacao_automatica = true, motivo_reprovacao = NULL WHERE id = $1", [m.id]);
        else await c.query("UPDATE medicoes SET status = 'aguardando_aprovacao', enviado_aprovacao_em = now(), enviado_aprovacao_por_id = $2, motivo_reprovacao = NULL WHERE id = $1", [m.id, u.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'medicoes', entidadeId: m.id, depois: { acao: 'enviar para aprovação', valor: v / 100 } });
      });
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    app.post<{ Params: { id: string } }>('/medicoes/:id/aprovar', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const m = await medicaoPara(c, empresaId, req.params.id);
        if (m.status !== 'aguardando_aprovacao') throw new ErroHttp(409, 'Esta medição não está aguardando aprovação.');
        if (!podeAprovar(u, Number(m.valor_centavos), await lerRegras(c, empresaId))) throw new ErroHttp(403, 'Você não tem alçada para aprovar este valor.');
        if (ehAutorDoDocumento(u, m)) throw new ErroHttp(403, MSG_AUTOR_NAO_APROVA);
        await c.query("UPDATE medicoes SET status = 'aprovada', aprovado_em = now(), aprovado_por_id = $2, aprovacao_automatica = false WHERE id = $1", [m.id, u.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'confirmar', entidade: 'medicoes', entidadeId: m.id, depois: { acao: 'aprovar', valor: Number(m.valor_centavos) / 100 } });
      });
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    const corpoPostMedicoesReprovar = z.object({ motivo: z.string().trim().min(3, 'Escreva o motivo da reprovação.').max(500) });
    app.post<{ Params: { id: string } }>('/medicoes/:id/reprovar', { schema: { body: corpoPostMedicoesReprovar } }, async (req) => {
      const d = corpoPostMedicoesReprovar.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const m = await medicaoPara(c, empresaId, req.params.id);
        if (m.status !== 'aguardando_aprovacao') throw new ErroHttp(409, 'Esta medição não está aguardando aprovação.');
        if (!podeAprovar(u, Number(m.valor_centavos), await lerRegras(c, empresaId))) throw new ErroHttp(403, 'Você não tem alçada para reprovar este valor.');
        await c.query("UPDATE medicoes SET status = 'reprovada', motivo_reprovacao = $2, aprovado_por_id = $3, aprovado_em = now() WHERE id = $1", [m.id, d.motivo, u.id]);
        await renumerarMedicoes(c, m.contrato_id);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'medicoes', entidadeId: m.id, depois: { acao: 'reprovar', motivo: d.motivo } });
      });
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    app.post<{ Params: { id: string } }>('/medicoes/:id/cancelar', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const m = await medicaoPara(c, empresaId, req.params.id);
        if (m.status === 'cancelada') throw new ErroHttp(409, 'Esta medição já está cancelada.');
        if (m.nota_id) throw new ErroHttp(409, 'Esta medição veio de uma nota fiscal. Reabra ou cancele a nota.');
        if ((await c.query("SELECT 1 FROM autorizacoes_pagamento WHERE medicao_id = $1 AND status IN ('aguardando_aprovacao', 'aprovada')", [m.id])).rowCount)
          throw new ErroHttp(409, 'Há autorização de pagamento desta medição. Cancele a autorização antes.');
        await c.query("UPDATE medicoes SET status = 'cancelada', atualizado_em = now() WHERE id = $1", [m.id]);
        await renumerarMedicoes(c, m.contrato_id);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'medicoes', entidadeId: m.id, antes: { status: m.status }, depois: { status: 'cancelada' } });
      });
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    // ----- Fotos da medição (registro fotográfico do boletim)
    const corpoPostMedicoesFotos = z.object({ imagem: z.string().min(10), tipo: z.enum(['image/jpeg', 'image/png']), legenda: texto(200) });
    const corpoPutMedicoesFotos = z.object({ legenda: texto(200) });

    /** Trava a medição e confere se as fotos ainda podem mudar. */
    async function medicaoComFotosAbertas(c: Cliente, empresaId: string, id: string) {
      const m = await medicaoPara(c, empresaId, id);
      const aut = await c.query("SELECT 1 FROM autorizacoes_pagamento WHERE medicao_id = $1 AND status IN ('aguardando_aprovacao', 'aprovada')", [m.id]);
      if (!fotosAbertas(m, !!aut.rowCount)) throw new ErroHttp(409, `As fotos não mudam mais: a medição já está ${m.status === 'cancelada' ? 'cancelada' : 'aprovada'}.`);
      return m;
    }
    async function fotoDaMedicao(c: Cliente, medicaoId: string, fotoId: string) {
      const f = UUID.test(fotoId) ? (await c.query('SELECT id, legenda FROM medicoes_fotos WHERE id = $1 AND medicao_id = $2', [fotoId, medicaoId])).rows[0] : null;
      if (!f) throw naoEncontrado('Foto');
      return f as { id: string; legenda: string | null };
    }

    /** Anexa uma foto à medição (JPEG ou PNG em base64, até 2 MB). */
    app.post<{ Params: { id: string } }>('/medicoes/:id/fotos', { bodyLimit: 4 * 1024 * 1024, schema: { body: corpoPostMedicoesFotos } }, async (req, reply) => {
      const d = corpoPostMedicoesFotos.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      const bytes = Buffer.from(d.imagem, 'base64');
      if (!bytes.length || bytes.length > LIMITE_FOTO) throw new ErroHttp(400, 'Foto grande demais. Reduza a imagem (máximo 2 MB).');
      await emTransacao(banco, async (c) => {
        const m = await medicaoComFotosAbertas(c, empresaId, req.params.id);
        const total = Number((await c.query('SELECT count(*)::int AS n FROM medicoes_fotos WHERE medicao_id = $1', [m.id])).rows[0].n);
        if (total >= LIMITE_FOTOS_MEDICAO) throw new ErroHttp(409, `Limite de ${LIMITE_FOTOS_MEDICAO} fotos por medição.`);
        const nova = await c.query(
          `INSERT INTO medicoes_fotos (empresa_id, medicao_id, ordem, legenda, tipo, conteudo, enviado_por_id)
           VALUES ($1, $2, (SELECT coalesce(max(ordem), -1) + 1 FROM medicoes_fotos WHERE medicao_id = $2), $3, $4, $5, $6) RETURNING id`,
          [empresaId, m.id, d.legenda, d.tipo, bytes, u.id],
        );
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'criar', entidade: 'medicoes_fotos', entidadeId: nova.rows[0].id, depois: { medicao: m.id, numero: m.numero, legenda: d.legenda } });
      });
      reply.code(201);
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    app.get<{ Params: { id: string; fotoId: string } }>('/medicoes/:id/fotos/:fotoId', async (req, reply) => {
      if (!UUID.test(req.params.id) || !UUID.test(req.params.fotoId)) throw naoEncontrado('Foto');
      const f = (await banco.query('SELECT tipo, conteudo FROM medicoes_fotos WHERE id = $1 AND medicao_id = $2 AND empresa_id = $3', [req.params.fotoId, req.params.id, empresaDo(req)])).rows[0];
      if (!f) throw naoEncontrado('Foto');
      reply.header('Cache-Control', 'private, max-age=3600');
      return reply.type(f.tipo as string).send(f.conteudo as Buffer);
    });

    app.put<{ Params: { id: string; fotoId: string } }>('/medicoes/:id/fotos/:fotoId', { schema: { body: corpoPutMedicoesFotos } }, async (req) => {
      const { legenda } = corpoPutMedicoesFotos.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const m = await medicaoComFotosAbertas(c, empresaId, req.params.id);
        const f = await fotoDaMedicao(c, m.id, req.params.fotoId);
        if (f.legenda === legenda) return;
        await c.query('UPDATE medicoes_fotos SET legenda = $2 WHERE id = $1', [f.id, legenda]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'medicoes_fotos', entidadeId: f.id, antes: { legenda: f.legenda }, depois: { medicao: m.id, legenda } });
      });
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    app.delete<{ Params: { id: string; fotoId: string } }>('/medicoes/:id/fotos/:fotoId', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const m = await medicaoComFotosAbertas(c, empresaId, req.params.id);
        const f = await fotoDaMedicao(c, m.id, req.params.fotoId);
        await c.query('DELETE FROM medicoes_fotos WHERE id = $1', [f.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'excluir', entidade: 'medicoes_fotos', entidadeId: f.id, antes: { medicao: m.id, numero: m.numero, legenda: f.legenda } });
      });
      return { medicao: await detalharMedicao(banco, empresaId, req.params.id, u) };
    });

    // ----- Autorizações de pagamento
    app.get<{ Querystring: Record<string, string | undefined> }>('/autorizacoes', async (req) => {
      const empresaId = empresaDo(req);
      const st = lerQuery({ status: opcaoQuery('status', ['aprovacao', 'aprovadas', 'canceladas'] as const) }, req.query).status ?? '';
      const r = await banco.query(
        `SELECT a.id, a.numero, a.tipo, a.data, a.vencimento, a.bruto_centavos, a.liquido_centavos, a.status, k.numero AS contrato_numero, k.objeto,
                coalesce(f.nome_fantasia, f.razao_social) AS fornecedor, m.sequencia AS medicao_sequencia,
                coalesce((SELECT bool_and(p.status = 'paga') FROM parcelas p WHERE p.lancamento_id = a.lancamento_id), false) AS pago
           FROM autorizacoes_pagamento a JOIN contratos k ON k.id = a.contrato_id JOIN fornecedores f ON f.id = k.fornecedor_id LEFT JOIN medicoes m ON m.id = a.medicao_id
          WHERE a.empresa_id = $1
            AND CASE $2
                  WHEN 'aprovacao' THEN a.status = 'aguardando_aprovacao'
                  WHEN 'aprovadas' THEN a.status = 'aprovada'
                  WHEN 'canceladas' THEN a.status IN ('cancelada', 'reprovada')
                  ELSE a.status <> 'cancelada' AND (a.status <> 'aprovada' OR a.data > current_date - 180)
                END
          ORDER BY (a.status = 'aguardando_aprovacao') DESC, a.numero DESC LIMIT 500`,
        [empresaId, st],
      );
      return {
        autorizacoes: r.rows.map((a) => ({
          id: a.id, numero: a.numero, tipo: a.tipo, data: a.data, vencimento: a.vencimento, bruto: reais(a.bruto_centavos), liquido: reais(a.liquido_centavos), status: a.status,
          contratoNumero: a.contrato_numero, objeto: a.objeto, fornecedor: a.fornecedor, medicaoSequencia: a.medicao_sequencia, pago: a.pago,
        })),
      };
    });

    app.get<{ Params: { id: string } }>('/autorizacoes/:id', async (req) => ({ autorizacao: await detalharAutorizacao(banco, empresaDo(req), req.params.id, usuarioDe(req)) }));

    // Leitura da nota de serviço por IA (foto ou PDF): só sugere os campos; a autorização só nasce depois de conferida.
    app.get('/autorizacoes/leitura', async () => ({ ia: iaDisponivel() }));
    const corpoPostAutorizacoesLeitura = z.object({
      arquivo: z.string({ required_error: 'Envie a foto ou o PDF.' }).min(20, 'Arquivo vazio.'),
      tipo: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], { errorMap: () => ({ message: 'Envie um PDF ou uma foto (JPG, PNG ou WEBP).' }) }),
    });
    app.post('/autorizacoes/leitura', { config: LIMITE_IA, bodyLimit: 16 * 1024 * 1024, schema: { body: corpoPostAutorizacoesLeitura } }, async (req) => {
      const d = corpoPostAutorizacoesLeitura.parse(req.body);
      if (!iaDisponivel()) throw new ErroHttp(503, 'A leitura por IA não está configurada. Preencha os dados manualmente.');
      const bytes = Buffer.from(d.arquivo, 'base64');
      if (bytes.length > 10 * 1024 * 1024) throw new ErroHttp(400, 'Arquivo grande demais (máximo 10 MB).');
      let lido;
      try {
        lido = await lerNotaServicoComIa(bytes, d.tipo);
      } catch (e) {
        if (e instanceof ErroIa) throw new ErroHttp(502, e.message);
        throw e;
      }
      const dados: Record<string, string | number> = {};
      if (lido.documento) dados.documento = lido.documento;
      if (lido.vencimento) dados.vencimento = lido.vencimento;
      if (lido.formaPagamento) dados.formaPagamento = lido.formaPagamento;
      if (lido.observacao) dados.observacao = lido.observacao;
      for (const k of ['iss', 'inss', 'ir', 'pcc'] as const) if (lido[k] !== null) dados[k] = lido[k]!;
      if (lido.valorBruto !== null) dados.valorBruto = lido.valorBruto;
      return { dados, duvidas: lido.duvidas };
    });

    app.post('/autorizacoes', { schema: { body: corpoPostAutorizacoes } }, async (req, reply) => {
      const d = corpoPostAutorizacoes.parse(req.body);
      const autorizacao = await criarAutorizacaoPagamento(banco, empresaDo(req), usuarioDe(req), d);
      reply.code(201);
      return { autorizacao };
    });

    const autorizacaoPara = async (c: Cliente, empresaId: string, id: string) => {
      if (!UUID.test(id)) throw naoEncontrado('Autorização');
      const a = (await c.query('SELECT * FROM autorizacoes_pagamento WHERE id = $1 AND empresa_id = $2 FOR UPDATE', [id, empresaId])).rows[0];
      if (!a) throw naoEncontrado('Autorização');
      return a as Record<string, any>;
    };

    app.post<{ Params: { id: string } }>('/autorizacoes/:id/aprovar', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const a = await autorizacaoPara(c, empresaId, req.params.id);
        if (a.status !== 'aguardando_aprovacao') throw new ErroHttp(409, 'Esta autorização não está aguardando aprovação.');
        if (!podeAprovar(u, Number(a.bruto_centavos), await lerRegras(c, empresaId))) throw new ErroHttp(403, 'Você não tem alçada para aprovar este valor.');
        if (ehAutorDoDocumento(u, a)) throw new ErroHttp(403, MSG_AUTOR_NAO_APROVA);
        await c.query("UPDATE autorizacoes_pagamento SET status = 'aprovada', aprovado_em = now(), aprovado_por_id = $2, aprovacao_automatica = false, atualizado_em = now() WHERE id = $1", [a.id, u.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'confirmar', entidade: 'autorizacoes_pagamento', entidadeId: a.id, depois: { acao: 'aprovar', liquido: Number(a.liquido_centavos) / 100 } });
      });
      return { autorizacao: await detalharAutorizacao(banco, empresaId, req.params.id, u) };
    });

    const corpoPostAutorizacoesReprovar = z.object({ motivo: z.string().trim().min(3, 'Escreva o motivo da reprovação.').max(500) });
    app.post<{ Params: { id: string } }>('/autorizacoes/:id/reprovar', { schema: { body: corpoPostAutorizacoesReprovar } }, async (req) => {
      const d = corpoPostAutorizacoesReprovar.parse(req.body);
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const a = await autorizacaoPara(c, empresaId, req.params.id);
        if (a.status !== 'aguardando_aprovacao') throw new ErroHttp(409, 'Esta autorização não está aguardando aprovação.');
        if (!podeAprovar(u, Number(a.bruto_centavos), await lerRegras(c, empresaId))) throw new ErroHttp(403, 'Você não tem alçada para reprovar este valor.');
        await c.query("UPDATE autorizacoes_pagamento SET status = 'reprovada', motivo_reprovacao = $2, aprovado_por_id = $3, aprovado_em = now(), atualizado_em = now() WHERE id = $1", [a.id, d.motivo, u.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'autorizacoes_pagamento', entidadeId: a.id, depois: { acao: 'reprovar', motivo: d.motivo } });
      });
      return { autorizacao: await detalharAutorizacao(banco, empresaId, req.params.id, u) };
    });

    app.post<{ Params: { id: string } }>('/autorizacoes/:id/cancelar', async (req) => {
      const empresaId = empresaDo(req);
      const u = usuarioDe(req);
      await emTransacao(banco, async (c) => {
        const a = await autorizacaoPara(c, empresaId, req.params.id);
        if (['cancelada', 'reprovada'].includes(a.status)) throw new ErroHttp(409, 'Esta autorização já foi cancelada ou reprovada.');
        const nota = (await c.query("SELECT numero FROM notas_fiscais WHERE autorizacao_id = $1 AND status = 'confirmada' AND excluido_em IS NULL", [a.id])).rows[0];
        if (nota) throw new ErroHttp(409, `A nota ${nota.numero ?? 's/n'} está anexada a esta autorização. Reabra a nota antes de cancelar.`);
        await cancelarContasAPagar(c, a, u.id);
        await c.query("UPDATE autorizacoes_pagamento SET status = 'cancelada', atualizado_em = now() WHERE id = $1", [a.id]);
        await auditar(c, { empresaId, usuarioId: u.id, acao: 'alterar', entidade: 'autorizacoes_pagamento', entidadeId: a.id, antes: { status: a.status }, depois: { status: 'cancelada' } });
      });
      return { autorizacao: await detalharAutorizacao(banco, empresaId, req.params.id, u) };
    });

    // ----- Relatório de contratos
    app.get<{ Querystring: Record<string, string | undefined> }>('/relatorios/contratos', async (req) => {
      const empresaId = empresaDo(req);
      const MES = /^\d{4}-\d{2}$/;
      const hoje = hojeBrasil();
      const de = req.query.de && DATA.test(req.query.de) ? req.query.de : req.query.de && MES.test(req.query.de) ? `${req.query.de}-01` : somarDias(hoje, -90);
      const ate = req.query.ate && DATA.test(req.query.ate) ? req.query.ate : req.query.ate && MES.test(req.query.ate) ? somarDias(somarMeses(`${req.query.ate}-01`, 1), -1) : hoje;
      const ids = (await banco.query("SELECT id FROM contratos WHERE empresa_id = $1 AND status <> 'cancelado' AND (status IN ('rascunho', 'vigente') OR coalesce(encerrado_em, fim, inicio) >= $2::date) ORDER BY numero", [empresaId, de])).rows;
      const posicao = [];
      // Saldos: cada item contratado, com o quanto já foi medido e o que falta (quantidade e valor).
      const saldos = [];
      for (const x of ids) {
        const k = await detalharContrato(banco, empresaId, x.id);
        posicao.push({ id: k.id, numero: k.numero, fornecedor: k.fornecedor.nome, objeto: k.objeto, status: k.status, inicio: k.inicio, fim: k.fim, valor: k.resumo.valorContrato, medido: k.resumo.medido, percentual: k.resumo.percentualMedido, saldo: k.resumo.saldo, pago: k.resumo.pago, caucaoRetida: k.resumo.caucaoRetida - k.resumo.caucaoLiberada, impostos: k.resumo.impostosRetidos });
        for (const i of k.itens) {
          saldos.push({
            id: i.id, contratoId: k.id, contrato: k.numero, fornecedor: k.fornecedor.nome, status: k.status, codigo: i.codigo, descricao: i.descricao, unidade: i.unidade,
            precoUnitario: i.precoUnitario, quantidadeContratada: i.quantidade, quantidadeMedida: i.medido, quantidadeSaldo: i.saldo,
            valorContratado: i.total, valorMedido: i.valorMedido, valorSaldo: Math.round((i.total - i.valorMedido) * 100) / 100, percentual: i.quantidade ? i.medido / i.quantidade : 0,
          });
        }
      }
      const medicoes = (
        await banco.query(
          `SELECT m.id, m.numero, m.sequencia, m.periodo_inicio, m.periodo_fim, m.valor_centavos, m.status, k.numero AS contrato, coalesce(f.nome_fantasia, f.razao_social) AS fornecedor, ua.nome AS aprovado_por, uc.nome AS criado_por, m.enviado_aprovacao_em,
                  (SELECT count(*)::int FROM medicoes_fotos mf WHERE mf.medicao_id = m.id) AS fotos
             FROM medicoes m JOIN contratos k ON k.id = m.contrato_id JOIN fornecedores f ON f.id = k.fornecedor_id LEFT JOIN usuarios ua ON ua.id = m.aprovado_por_id LEFT JOIN usuarios uc ON uc.id = m.criado_por_id
            WHERE m.empresa_id = $1 AND m.periodo_fim BETWEEN $2 AND $3 AND m.status NOT IN ('cancelada') ORDER BY m.periodo_fim, m.numero`,
          [empresaId, de, ate],
        )
      ).rows.map((m) => ({ id: m.id, numero: m.numero, sequencia: m.sequencia, contrato: m.contrato, fornecedor: m.fornecedor, periodoInicio: m.periodo_inicio, periodoFim: m.periodo_fim, valor: reais(m.valor_centavos), status: m.status, medidoPor: m.criado_por, enviadoEm: m.enviado_aprovacao_em, aprovadoPor: m.aprovado_por, fotos: m.fotos }));
      const pagamentos = (
        await banco.query(
          `SELECT a.id, a.numero, a.tipo, a.data, a.vencimento, a.bruto_centavos, a.caucao_centavos, a.iss_centavos, a.inss_centavos, a.ir_centavos, a.pcc_centavos, a.liquido_centavos, a.status,
                  k.numero AS contrato, coalesce(f.nome_fantasia, f.razao_social) AS fornecedor, ua.nome AS aprovado_por,
                  coalesce((SELECT bool_and(p.status = 'paga') FROM parcelas p WHERE p.lancamento_id = a.lancamento_id), false) AS pago
             FROM autorizacoes_pagamento a JOIN contratos k ON k.id = a.contrato_id JOIN fornecedores f ON f.id = k.fornecedor_id LEFT JOIN usuarios ua ON ua.id = a.aprovado_por_id
            WHERE a.empresa_id = $1 AND a.data BETWEEN $2 AND $3 AND a.status IN ('aguardando_aprovacao', 'aprovada') ORDER BY a.data, a.numero`,
          [empresaId, de, ate],
        )
      ).rows.map((a) => ({
        id: a.id, numero: a.numero, tipo: a.tipo, data: a.data, vencimento: a.vencimento, contrato: a.contrato, fornecedor: a.fornecedor, status: a.status, aprovadoPor: a.aprovado_por, pago: a.pago,
        bruto: reais(a.bruto_centavos), caucao: reais(a.caucao_centavos), iss: reais(a.iss_centavos), inss: reais(a.inss_centavos), ir: reais(a.ir_centavos), pcc: reais(a.pcc_centavos), liquido: reais(a.liquido_centavos),
      }));
      return { de, ate, posicao, saldos, medicoes, pagamentos };
    });
  };
}
