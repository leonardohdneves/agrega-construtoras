// Reabrir solicitação de serviço já atendida: volta para aberta, cancela a cotação e os contratos gerados, e recusa contrato em uso.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let obra: string;
let fornecedor: string;
let planoConta: string;
let numero = 9000;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_reabrir_servico');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  planoConta = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra para reabrir' } })).corpo.obra.id as string;
  fornecedor = (await ctx.banco.query(`INSERT INTO fornecedores (empresa_id, razao_social, categoria) VALUES ($1, 'Prestador X', 'fornecedor') RETURNING id`, [ctx.empresas.a])).rows[0].id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

/** Solicitação de serviço atendida, com cotação concluída e um contrato gerado por ela. */
async function atendida(statusContrato = 'aguardando_aprovacao') {
  const sol = (await ctx.banco.query(
    `INSERT INTO solicitacoes_compra (empresa_id, numero, data, necessidade, obra_id, solicitante_id, tipo, plano_conta_id, escopo_servico, status)
     VALUES ($1, $2, current_date, current_date, $3, $4, 'servico', $5, 'mo', 'atendida') RETURNING id`,
    [ctx.empresas.a, ++numero, obra, ctx.usuarios.a.comprador.id, planoConta],
  )).rows[0].id as string;
  const ct = (await ctx.banco.query(
    `INSERT INTO cotacoes (empresa_id, numero, data, prazo_resposta, solicitacao_id, status, criado_por_id) VALUES ($1, $2, current_date, current_date, $3, 'concluida', $4) RETURNING id`,
    [ctx.empresas.a, numero, sol, ctx.usuarios.a.comprador.id],
  )).rows[0].id as string;
  const k = (await ctx.banco.query(
    `INSERT INTO contratos (empresa_id, numero, fornecedor_id, objeto, tipo, inicio, plano_conta_id, status, criado_por_id, obra_id, solicitacao_id, cotacao_id)
     VALUES ($1, $2, $3, 'Mão de obra', 'global', current_date, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [ctx.empresas.a, numero, fornecedor, planoConta, statusContrato, ctx.usuarios.a.comprador.id, obra, sol, ct],
  )).rows[0].id as string;
  return { sol, ct, k };
}

test('reabrir solicitação de serviço atendida: só dono ou gestor', { skip: semBanco }, async () => {
  const { sol } = await atendida();
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/sup/solicitacoes/${sol}/reabrir-atendida`)).status, 403);
});

test('reabrir solicitação de serviço atendida: volta para aberta e cancela cotação e contrato', { skip: semBanco }, async () => {
  const { sol, ct, k } = await atendida();
  const r = await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${sol}/reabrir-atendida`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.solicitacao.status, 'aberta');
  assert.equal((await ctx.banco.query('SELECT status FROM cotacoes WHERE id = $1', [ct])).rows[0].status, 'cancelada');
  assert.equal((await ctx.banco.query('SELECT status FROM contratos WHERE id = $1', [k])).rows[0].status, 'cancelado');
  // Volta a ser editável e pode ser cotada de novo depois.
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/solicitacoes/${sol}/reabrir-atendida`)).status, 409, 'já está aberta');
});

test('reabrir solicitação de serviço atendida: contrato aprovado pelo dono (vigente) pode ser reaberto', { skip: semBanco }, async () => {
  const { sol, k } = await atendida('vigente');
  const r = await ctx.pedir('gestor', 'POST', `/api/sup/solicitacoes/${sol}/reabrir-atendida`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.solicitacao.status, 'aberta');
  assert.equal((await ctx.banco.query('SELECT status FROM contratos WHERE id = $1', [k])).rows[0].status, 'cancelado');
});

test('reabrir solicitação de serviço atendida: recusa contrato com medição aprovada', { skip: semBanco }, async () => {
  const { sol, k } = await atendida('vigente');
  await ctx.banco.query(
    `INSERT INTO medicoes (empresa_id, numero, contrato_id, sequencia, periodo_inicio, periodo_fim, data, valor_centavos, status, criado_por_id)
     VALUES ($1, $2, $3, 1, current_date, current_date, current_date, 100000, 'aprovada', $4)`,
    [ctx.empresas.a, ++numero, k, ctx.usuarios.a.comprador.id],
  );
  const r = await ctx.pedir('gestor', 'POST', `/api/sup/solicitacoes/${sol}/reabrir-atendida`);
  assert.equal(r.status, 409);
  assert.equal((await ctx.banco.query('SELECT status FROM contratos WHERE id = $1', [k])).rows[0].status, 'vigente', 'nada foi cancelado');
});
