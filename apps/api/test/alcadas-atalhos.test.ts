// Alçadas sem atalho: contrato aprovado, conta a pagar de documento aprovado, gestão de usuários e auto-aprovação.
// Cada teste mostra o atalho recusado e o caminho legítimo funcionando.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let plano = '';
let centro = '';
let prestador = '';
let outroPrestador = '';
const hoje = '2026-12-10';

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_alcadas_atalhos');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  plano = (await ctx.banco.query(`SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento ORDER BY codigo LIMIT 1`, [ctx.empresas.a])).rows[0].id;
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra das alçadas' } })).corpo.obra.id;
  centro = (await ctx.banco.query('SELECT centro_custo_id AS c FROM obras WHERE id = $1', [obra])).rows[0].c;
  prestador = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Prestador A' } })).corpo.fornecedor.id;
  outroPrestador = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Prestador B' } })).corpo.fornecedor.id;
  // Administradores aprovam até R$ 1.000; sem dispensa.
  assert.equal((await ctx.pedir('dono', 'PUT', '/api/ger/config', { corpo: { adminAte: 1000, dispensaAte: null } })).status, 200);
  // O comprador é administrador (só o dono dá essa marca).
  const r = await ctx.pedir('dono', 'PATCH', `/api/usuarios/${ctx.usuarios.a.comprador.id}`, { corpo: { administrador: true } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const corpoContrato = (fornecedorId: string, quantidade: number, precoUnitario: number, itemId?: string) => ({
  fornecedorId, objeto: 'Reboco interno', tipo: 'itens', inicio: hoje, planoContaId: plano, centroCustoId: centro,
  itens: [{ ...(itemId ? { id: itemId } : {}), descricao: 'Reboco', unidade: 'm2', quantidade, precoUnitario }],
});
type Perfil = 'dono' | 'gestor' | 'comprador';

/** Contrato criado e enviado por `quem`, aprovado por `aprovador`. Devolve o id e o item. */
async function contratoVigente(quem: Perfil, aprovador: Perfil, quantidade: number, preco: number) {
  const c = await ctx.pedir(quem, 'POST', '/api/sup/contratos', { corpo: corpoContrato(prestador, quantidade, preco) });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const id = c.corpo.contrato.id as string;
  assert.equal((await ctx.pedir(quem, 'POST', `/api/sup/contratos/${id}/enviar-aprovacao`)).status, 200);
  const ap = await ctx.pedir(aprovador, 'POST', `/api/sup/contratos/${id}/aprovar`);
  assert.equal(ap.status, 200, JSON.stringify(ap.corpo));
  assert.equal(ap.corpo.contrato.status, 'vigente');
  return { id, itemId: ap.corpo.contrato.itens[0].id as string };
}

const valorContrato = async (id: string) =>
  Number((await ctx.banco.query('SELECT coalesce(sum(round(quantidade * preco_unitario_centavos)), 0) AS v FROM contratos_itens WHERE contrato_id = $1', [id])).rows[0].v) / 100;

test('contrato aprovado não troca de prestador', { skip: semBanco }, async () => {
  const k = await contratoVigente('dono', 'gestor', 10, 50);
  const r = await ctx.pedir('dono', 'PUT', `/api/sup/contratos/${k.id}`, { corpo: corpoContrato(outroPrestador, 10, 50, k.itemId) });
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /não troca de prestador/);
  const depois = (await ctx.banco.query('SELECT fornecedor_id, status FROM contratos WHERE id = $1', [k.id])).rows[0];
  assert.equal(depois.fornecedor_id, prestador);
  assert.equal(depois.status, 'vigente');
});

test('aditivo que aumenta o valor volta para aprovação, com a alçada do novo valor', { skip: semBanco }, async () => {
  // R$ 500: cabe na alçada do comprador administrador, que aprova o contrato do dono.
  const k = await contratoVigente('dono', 'comprador', 10, 50);
  const r = await ctx.pedir('dono', 'PUT', `/api/sup/contratos/${k.id}`, { corpo: corpoContrato(prestador, 100, 50, k.itemId) });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.contrato.status, 'aguardando_aprovacao');
  assert.equal(await valorContrato(k.id), 5000);
  // Medição só em contrato vigente: enquanto o aditivo espera, não mede.
  const med = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itemId, quantidade: 1 }] } });
  assert.equal(med.status, 409);
  // R$ 5.000 passa da alçada do administrador: agora ele não aprova.
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/sup/contratos/${k.id}/aprovar`)).status, 403);
  const ap = await ctx.pedir('gestor', 'POST', `/api/sup/contratos/${k.id}/aprovar`);
  assert.equal(ap.status, 200, JSON.stringify(ap.corpo));
  assert.equal(ap.corpo.contrato.status, 'vigente');
});

test('aditivo que reduz o valor ou não mexe no valor segue vigente', { skip: semBanco }, async () => {
  const k = await contratoVigente('dono', 'gestor', 100, 50);
  const menor = await ctx.pedir('dono', 'PUT', `/api/sup/contratos/${k.id}`, { corpo: corpoContrato(prestador, 80, 50, k.itemId) });
  assert.equal(menor.status, 200, JSON.stringify(menor.corpo));
  assert.equal(menor.corpo.contrato.status, 'vigente');
  assert.equal(await valorContrato(k.id), 4000);
  const igual = await ctx.pedir('dono', 'PUT', `/api/sup/contratos/${k.id}`, { corpo: { ...corpoContrato(prestador, 80, 50, k.itemId), objeto: 'Reboco interno e externo' } });
  assert.equal(igual.status, 200, JSON.stringify(igual.corpo));
  assert.equal(igual.corpo.contrato.status, 'vigente');
});

test('quem lança ou envia não aprova o próprio documento; o dono pode', { skip: semBanco }, async () => {
  // Contrato do gestor: ele não aprova; o dono aprova.
  const c = await ctx.pedir('gestor', 'POST', '/api/sup/contratos', { corpo: corpoContrato(prestador, 100, 50) });
  const kid = c.corpo.contrato.id as string;
  assert.equal((await ctx.pedir('gestor', 'POST', `/api/sup/contratos/${kid}/enviar-aprovacao`)).status, 200);
  const det = await ctx.pedir('gestor', 'GET', `/api/sup/contratos/${kid}`);
  assert.equal(det.corpo.contrato.podeAprovar, false);
  assert.equal(det.corpo.contrato.autorNaoAprova, true);
  const proprio = await ctx.pedir('gestor', 'POST', `/api/sup/contratos/${kid}/aprovar`);
  assert.equal(proprio.status, 403);
  assert.match(proprio.corpo.erro, /não pode aprová-lo/);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/contratos/${kid}/aprovar`)).status, 200);

  // Aditivo do comprador: quem enviou o aumento não aprova, mesmo com alçada.
  const k2 = await contratoVigente('dono', 'gestor', 5, 50);
  const ad = await ctx.pedir('comprador', 'PUT', `/api/sup/contratos/${k2.id}`, { corpo: corpoContrato(prestador, 10, 50, k2.itemId) });
  assert.equal(ad.corpo.contrato.status, 'aguardando_aprovacao');
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/sup/contratos/${k2.id}/aprovar`)).status, 403);
  assert.equal((await ctx.pedir('gestor', 'POST', `/api/sup/contratos/${k2.id}/aprovar`)).status, 200);

  // Medição lançada pelo gestor (segue sozinha para aprovação): ele não aprova; o dono aprova.
  const m = await ctx.pedir('gestor', 'POST', '/api/sup/medicoes', { corpo: { contratoId: kid, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: c.corpo.contrato.itens[0].id, quantidade: 10 }] } });
  assert.equal(m.status, 201, JSON.stringify(m.corpo));
  const mid = m.corpo.medicao.id as string;
  assert.equal(m.corpo.medicao.status, 'aguardando_aprovacao');
  assert.equal((await ctx.pedir('gestor', 'POST', `/api/sup/medicoes/${mid}/aprovar`)).status, 403);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`)).status, 200);

  // Autorização de pagamento criada pelo gestor: ele não aprova; o dono aprova.
  const a = await ctx.pedir('gestor', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10' } });
  assert.equal(a.status, 201, JSON.stringify(a.corpo));
  const aid = a.corpo.autorizacao.id as string;
  assert.equal((await ctx.pedir('gestor', 'POST', `/api/sup/autorizacoes/${aid}/aprovar`)).status, 403);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${aid}/aprovar`)).status, 200);

  // Na fila de aprovações, o item do próprio gestor não aparece como aprovável para ele.
  const p = await pedido(800, ctx.usuarios.a.gestor.id);
  assert.equal((await ctx.pedir('gestor', 'POST', `/api/sup/pedidos/${p}/enviar-aprovacao`)).status, 200);
  const fila = (await ctx.pedir('gestor', 'GET', '/api/ger/aprovacoes')).corpo.itens as { id: string; podeAprovar: boolean }[];
  assert.equal(fila.find((i) => i.id === p)?.podeAprovar, false);
  assert.equal((await ctx.pedir('gestor', 'POST', `/api/sup/pedidos/${p}/aprovar`)).status, 403);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${p}/aprovar`)).status, 200);

  // O dono aprova o que ele mesmo lançou.
  const pd = await pedido(700, ctx.usuarios.a.dono.id);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${pd}/enviar-aprovacao`)).status, 200);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${pd}/aprovar`)).status, 200);
});

let numeroPedido = 5000;
async function pedido(reais: number, criador: string) {
  const id = (
    await ctx.banco.query(
      `INSERT INTO pedidos_compra (empresa_id, numero, data, fornecedor_id, status, total_centavos, criado_por_id) VALUES ($1, $2, current_date, $3, 'rascunho', $4, $5) RETURNING id`,
      [ctx.empresas.a, ++numeroPedido, prestador, reais * 100, criador],
    )
  ).rows[0].id as string;
  await ctx.banco.query(`INSERT INTO pedidos_itens (empresa_id, pedido_id, descricao, unidade, quantidade, preco_unitario_centavos) VALUES ($1, $2, 'Item', 'un', 1, $3)`, [ctx.empresas.a, id, reais * 100]);
  return id;
}

test('o que o comprador aprova como administrador entra no teto mensal dele', { skip: semBanco }, async () => {
  const comprador = ctx.usuarios.a.comprador.id;
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/ger/compradores/${comprador}`, { corpo: { limite: 100, tetoMensal: 1000 } })).status, 200);
  // O pedido do próprio comprador acima do limite vai para a fila, e ele não o aprova como administrador.
  const proprio = await pedido(900, comprador);
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/sup/pedidos/${proprio}/enviar-aprovacao`)).corpo.pedido.status, 'aguardando_aprovacao');
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/sup/pedidos/${proprio}/aprovar`)).status, 403);
  // Pedido de outra pessoa, dentro da alçada de administrador e do teto: aprova e soma ao teto.
  const p1 = await pedido(950, ctx.usuarios.a.dono.id);
  await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${p1}/enviar-aprovacao`);
  const ok = await ctx.pedir('comprador', 'POST', `/api/sup/pedidos/${p1}/aprovar`);
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  const lista = (await ctx.pedir('dono', 'GET', '/api/ger/compradores')).corpo;
  assert.equal(lista.compradores.find((c: { id: string }) => c.id === comprador).usadoNoMes, 950);
  assert.ok(lista.aprovados.some((a: { id: string }) => a.id === p1));
  // O próximo passa do teto: recusado para ele, aprovado pelo dono.
  const p2 = await pedido(200, ctx.usuarios.a.dono.id);
  await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${p2}/enviar-aprovacao`);
  const teto = await ctx.pedir('comprador', 'POST', `/api/sup/pedidos/${p2}/aprovar`);
  assert.equal(teto.status, 403);
  assert.match(teto.corpo.erro, /teto mensal/);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${p2}/aprovar`)).status, 200);
  // E o limite próprio também enxerga o que ele aprovou como administrador: R$ 90 (dentro do limite de R$ 100) passaria do teto.
  const p3 = await pedido(90, comprador);
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/sup/pedidos/${p3}/enviar-aprovacao`)).corpo.pedido.status, 'aguardando_aprovacao');
  // Sem teto, nada muda: aprova como administrador.
  assert.equal((await ctx.pedir('dono', 'PUT', `/api/ger/compradores/${comprador}`, { corpo: { limite: null, tetoMensal: null } })).status, 200);
  const p4 = await pedido(500, ctx.usuarios.a.dono.id);
  await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${p4}/enviar-aprovacao`);
  assert.equal((await ctx.pedir('comprador', 'POST', `/api/sup/pedidos/${p4}/aprovar`)).status, 200);
});

/** Corpo completo do PUT do lançamento, a partir do que está gravado, com mudanças. */
async function corpoLancamento(id: string, mudar: Record<string, unknown> = {}, vencimento = '2027-01-10') {
  const l = (await ctx.banco.query('SELECT * FROM lancamentos WHERE id = $1', [id])).rows[0];
  const valor = Number(l.valor_total_centavos) / 100;
  return {
    tipo: l.tipo, competencia: String(l.competencia instanceof Date ? l.competencia.toISOString() : l.competencia).slice(0, 10), descricao: l.descricao, documento: l.documento,
    clienteId: l.cliente_id, fornecedorId: l.fornecedor_id, observacoes: l.observacoes, valorTotal: valor,
    apropriacoes: [{ planoContaId: plano, centroCustoId: centro, veiculoId: null, valor }],
    parcelas: [{ vencimento, valor }],
    ...mudar,
  };
}

test('conta a pagar de autorização aprovada: valor e fornecedor travados, vencimento livre', { skip: semBanco }, async () => {
  const k = await contratoVigente('dono', 'gestor', 100, 10);
  const m = await ctx.pedir('dono', 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itemId, quantidade: 10 }] } });
  const mid = m.corpo.medicao.id as string;
  await ctx.pedir('dono', 'POST', `/api/sup/medicoes/${mid}/aprovar`);
  const a = (await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: mid, vencimento: '2027-01-10' } })).corpo.autorizacao;
  await ctx.pedir('dono', 'POST', `/api/sup/autorizacoes/${a.id}/aprovar`);
  const rec = await ctx.pedir('financeiro', 'POST', `/api/fin/medicoes-aprovadas/${mid}/receber-sem-nota`, { corpo: { motivo: 'Teste sem nota' } });
  assert.equal(rec.status, 200, JSON.stringify(rec.corpo));
  const lid = (await ctx.banco.query('SELECT lancamento_id AS l FROM autorizacoes_pagamento WHERE id = $1', [a.id])).rows[0].l as string;

  const maior = await ctx.pedir('financeiro', 'PUT', `/api/fin/lancamentos/${lid}`, { corpo: await corpoLancamento(lid, { valorTotal: 5000, apropriacoes: [{ planoContaId: plano, centroCustoId: centro, veiculoId: null, valor: 5000 }], parcelas: [{ vencimento: '2027-01-10', valor: 5000 }] }) });
  assert.equal(maior.status, 409);
  assert.match(maior.corpo.erro, /valor não muda/);
  const troca = await ctx.pedir('financeiro', 'PUT', `/api/fin/lancamentos/${lid}`, { corpo: await corpoLancamento(lid, { fornecedorId: outroPrestador }) });
  assert.equal(troca.status, 409);
  assert.match(troca.corpo.erro, /fornecedor não muda/);
  const l = (await ctx.banco.query('SELECT valor_total_centavos v, fornecedor_id f FROM lancamentos WHERE id = $1', [lid])).rows[0];
  assert.equal(Number(l.v), 10000);
  assert.equal(l.f, prestador);

  // Vencimento e observações seguem livres.
  const ok = await ctx.pedir('financeiro', 'PUT', `/api/fin/lancamentos/${lid}`, { corpo: await corpoLancamento(lid, { observacoes: 'Pagar junto com a outra medição' }, '2027-02-15') });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  const venc = (await ctx.banco.query("SELECT vencimento::text AS v FROM parcelas WHERE lancamento_id = $1 AND status = 'aberta'", [lid])).rows[0].v;
  assert.equal(venc, '2027-02-15');
});

test('despesa lançada pelo pedido aprovado: valor e fornecedor travados', { skip: semBanco }, async () => {
  const p = await pedido(300, ctx.usuarios.a.dono.id);
  await ctx.pedir('dono', 'POST', `/api/sup/pedidos/${p}/enviar-aprovacao`);
  assert.equal((await ctx.pedir('gestor', 'POST', `/api/sup/pedidos/${p}/aprovar`)).status, 200);
  const c = await ctx.pedir('financeiro', 'POST', '/api/fin/lancamentos', {
    corpo: { tipo: 'despesa', competencia: hoje, descricao: 'Compra do pedido', fornecedorId: prestador, valorTotal: 300, pedidoId: p,
      apropriacoes: [{ planoContaId: plano, centroCustoId: centro }], parcelas: [{ vencimento: '2027-01-20', valor: 300 }] },
  });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const lid = c.corpo.lancamento.id as string;
  const maior = await ctx.pedir('financeiro', 'PUT', `/api/fin/lancamentos/${lid}`, { corpo: await corpoLancamento(lid, { valorTotal: 900, apropriacoes: [{ planoContaId: plano, centroCustoId: centro, veiculoId: null, valor: 900 }], parcelas: [{ vencimento: '2027-01-20', valor: 900 }] }) });
  assert.equal(maior.status, 409);
  assert.match(maior.corpo.erro, /pedido de compra/);
  assert.equal((await ctx.pedir('financeiro', 'PUT', `/api/fin/lancamentos/${lid}`, { corpo: await corpoLancamento(lid, { fornecedorId: outroPrestador }) })).status, 409);
  const ok = await ctx.pedir('financeiro', 'PUT', `/api/fin/lancamentos/${lid}`, { corpo: await corpoLancamento(lid, { descricao: 'Compra do pedido (cimento)' }, '2027-01-30') });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  // Lançamento avulso, sem documento aprovado por trás, continua livre.
  const avulso = await ctx.pedir('financeiro', 'POST', '/api/fin/lancamentos', {
    corpo: { tipo: 'despesa', competencia: hoje, descricao: 'Avulsa', fornecedorId: prestador, valorTotal: 100, apropriacoes: [{ planoContaId: plano, centroCustoId: centro }], parcelas: [{ vencimento: '2027-01-20', valor: 100 }] },
  });
  const aid = avulso.corpo.lancamento.id as string;
  const livre = await ctx.pedir('financeiro', 'PUT', `/api/fin/lancamentos/${aid}`, { corpo: await corpoLancamento(aid, { fornecedorId: outroPrestador, valorTotal: 150, apropriacoes: [{ planoContaId: plano, centroCustoId: centro, veiculoId: null, valor: 150 }], parcelas: [{ vencimento: '2027-01-20', valor: 150 }] }) });
  assert.equal(livre.status, 200, JSON.stringify(livre.corpo));
});

test('administrador que não é dono não cria nem promove gestor, não mexe em administrador e não dá a marca', { skip: semBanco }, async () => {
  const u = ctx.usuarios.a;
  // Atalhos recusados (o comprador é administrador).
  const novoGestor = await ctx.pedir('comprador', 'POST', '/api/usuarios', { corpo: { nome: 'Gestor novo', email: 'gn@a.teste', perfil: 'gestor' } });
  assert.equal(novoGestor.status, 403);
  assert.match(novoGestor.corpo.erro, /Só o dono cria ou promove um gestor/);
  assert.equal((await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.vendedor.id}`, { corpo: { perfil: 'gestor' } })).status, 403);
  assert.equal((await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.gestor.id}`, { corpo: { senha: 'SenhaNova#2026x' } })).status, 403);
  assert.equal((await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.gestor.id}`, { corpo: { nome: 'Outro nome' } })).status, 403);
  assert.equal((await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.dono.id}`, { corpo: { senha: 'SenhaNova#2026x' } })).status, 403);
  const marca = await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.vendedor.id}`, { corpo: { administrador: true } });
  assert.equal(marca.status, 403);
  assert.match(marca.corpo.erro, /Só o dono dá ou tira a marca de administrador/);
  assert.equal((await ctx.pedir('comprador', 'POST', '/api/usuarios', { corpo: { nome: 'Adm novo', email: 'an@a.teste', perfil: 'orcamentista', administrador: true } })).status, 403);
  // Outro administrador: nem senha nem dados.
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/usuarios/${u.financeiro.id}`, { corpo: { administrador: true } })).status, 200);
  assert.equal((await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.financeiro.id}`, { corpo: { senha: 'SenhaNova#2026x' } })).status, 403);
  assert.equal((await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.financeiro.id}`, { corpo: { administrador: false } })).status, 403);
  // O gestor também não mexe em outro gestor.
  const g2 = await ctx.pedir('dono', 'POST', '/api/usuarios', { corpo: { nome: 'Segundo gestor', email: 'g2@a.teste', perfil: 'gestor' } });
  assert.equal(g2.status, 201, JSON.stringify(g2.corpo));
  assert.equal((await ctx.pedir('gestor', 'PATCH', `/api/usuarios/${g2.corpo.usuario.id}`, { corpo: { senha: 'SenhaNova#2026x' } })).status, 403);

  // Caminho legítimo: o administrador cuida de quem não é dono, gestor nem administrador; o dono cuida de todos.
  const orc = await ctx.pedir('comprador', 'POST', '/api/usuarios', { corpo: { nome: 'Orçamentista novo', email: 'on@a.teste', perfil: 'orcamentista' } });
  assert.equal(orc.status, 201, JSON.stringify(orc.corpo));
  assert.equal((await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.vendedor.id}`, { corpo: { senha: 'SenhaNova#2026x' } })).status, 200);
  assert.equal((await ctx.pedir('comprador', 'PATCH', `/api/usuarios/${u.comprador.id}`, { corpo: { nome: 'Comprador A (eu)' } })).status, 200);
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/usuarios/${u.vendedor.id}`, { corpo: { administrador: true } })).status, 200);
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/usuarios/${u.vendedor.id}`, { corpo: { administrador: false } })).status, 200);
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/usuarios/${u.gestor.id}`, { corpo: { senha: 'SenhaNova#2026x' } })).status, 200);
  assert.equal((await ctx.pedir('dono', 'PATCH', `/api/usuarios/${u.financeiro.id}`, { corpo: { administrador: false } })).status, 200);
});
