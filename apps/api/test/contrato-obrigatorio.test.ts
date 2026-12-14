// Contrato com o cliente obrigatório para obra, acompanhamento por visitas e laudo. Precisa de TEST_DATABASE_URL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

let ctx: ContextoTeste;
let clienteId = '';
const PDF = Buffer.from('%PDF-1.4\nteste').toString('base64');

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_contrato_obrigatorio');
  clienteId = (await ctx.banco.query(`INSERT INTO clientes (empresa_id, razao_social) VALUES ($1, 'Pedro Alberto') RETURNING id`, [ctx.empresas.a])).rows[0].id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const novoContrato = (corpo: Record<string, unknown>) =>
  ctx.pedir('dono', 'POST', '/api/contratos-servico', { corpo: { clienteId, titulo: 'Contrato', valor: 1500, ...corpo } });

test('empresa sem a regra: obra e laudo seguem sem contrato', { skip: semBanco }, async () => {
  const o = await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Obra livre' } });
  assert.equal(o.status, 201, JSON.stringify(o.corpo));
  assert.equal((await ctx.pedir('dono', 'POST', '/api/laudos', { corpo: { tipo: 'glp' } })).status, 201);
});

test('com a regra: obra, acompanhamento e laudo exigem contrato vigente do tipo certo', { skip: semBanco }, async () => {
  await ctx.banco.query(`UPDATE empresas SET contrato_obrigatorio = true, contrato_prazo_ate = current_date - 1 WHERE id = $1`, [ctx.empresas.a]);
  const sem = await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Sem contrato', tipo: 'acompanhamento' } });
  assert.equal(sem.status, 400, JSON.stringify(sem.corpo));
  assert.match(sem.corpo.erro ?? sem.corpo.message ?? JSON.stringify(sem.corpo), /contrato/i);
  // Obra ainda em orçamento: o contrato nasce na aceitação da proposta.
  assert.equal((await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Em orçamento', status: 'orcamento' } })).status, 201);

  const ct = await novoContrato({ tipo: 'acompanhamento', titulo: 'Acompanhamento Pedro' });
  assert.equal(ct.status, 201, JSON.stringify(ct.corpo));
  // Contrato de outro tipo não vale.
  const outro = await novoContrato({ tipo: 'laudo' });
  const errado = await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Errada', tipo: 'acompanhamento', contratoId: outro.corpo.id } });
  assert.equal(errado.status, 409);
  const obra = await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Pedro Alberto', tipo: 'acompanhamento', contratoId: ct.corpo.id } });
  assert.equal(obra.status, 201, JSON.stringify(obra.corpo));
  // O mesmo contrato não serve a duas obras.
  assert.equal((await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Outra', tipo: 'acompanhamento', contratoId: ct.corpo.id } })).status, 409);
  const v = await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra.corpo.obra.id}/visitas`, { corpo: {} });
  assert.equal(v.status, 201, JSON.stringify(v.corpo));

  assert.equal((await ctx.pedir('dono', 'POST', '/api/laudos', { corpo: { tipo: 'glp' } })).status, 400);
  const laudo = await ctx.pedir('dono', 'POST', '/api/laudos', { corpo: { tipo: 'glp', contratoId: outro.corpo.id } });
  assert.equal(laudo.status, 201, JSON.stringify(laudo.corpo));
});

test('obra antiga sem contrato: aparece na lista, bloqueia visita nova após o prazo e é regularizada', { skip: semBanco }, async () => {
  // Obra criada antes da regra existir: nasce sem contrato.
  await ctx.banco.query(`UPDATE empresas SET contrato_obrigatorio = false WHERE id = $1`, [ctx.empresas.a]);
  const obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Antiga', tipo: 'acompanhamento', status: 'em_andamento' } })).corpo.obra.id as string;
  await ctx.banco.query(`UPDATE empresas SET contrato_obrigatorio = true WHERE id = $1`, [ctx.empresas.a]);
  const lista = await ctx.pedir('dono', 'GET', '/api/contratos-servico/sem-contrato');
  assert.ok(lista.corpo.obras.some((o: { id: string }) => o.id === obra));
  const bloqueada = await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/visitas`, { corpo: {} });
  assert.equal(bloqueada.status, 409, JSON.stringify(bloqueada.corpo));
  // Dentro do prazo de transição, só avisa.
  await ctx.banco.query(`UPDATE empresas SET contrato_prazo_ate = current_date + 10 WHERE id = $1`, [ctx.empresas.a]);
  assert.equal((await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/visitas`, { corpo: {} })).status, 201);
  await ctx.banco.query(`UPDATE empresas SET contrato_prazo_ate = current_date - 1 WHERE id = $1`, [ctx.empresas.a]);

  const ct = await novoContrato({ tipo: 'acompanhamento', obraId: obra, titulo: 'Regularização' });
  assert.equal(ct.status, 201, JSON.stringify(ct.corpo));
  assert.equal((await ctx.pedir('dono', 'POST', `/api/eng/obras/${obra}/visitas`, { corpo: {} })).status, 201);
  const depois = await ctx.pedir('dono', 'GET', '/api/contratos-servico/sem-contrato');
  assert.ok(!depois.corpo.obras.some((o: { id: string }) => o.id === obra));
  const lst = await ctx.pedir('dono', 'GET', '/api/com/contratos-cliente');
  assert.equal(lst.corpo.contratos.find((c: { id: string }) => c.id === ct.corpo.id).origem, 'direto');
});

test('arquivo do contrato: guarda PDF, rejeita arquivo falso e só gestor altera', { skip: semBanco }, async () => {
  const ct = await novoContrato({ tipo: 'preco_global' });
  const ok = await ctx.pedir('dono', 'POST', `/api/contratos-servico/${ct.corpo.id}/anexos`, { corpo: { nome: 'contrato.pdf', tipo: 'application/pdf', arquivo: PDF } });
  assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
  const falso = await ctx.pedir('dono', 'POST', `/api/contratos-servico/${ct.corpo.id}/anexos`, { corpo: { nome: 'x.pdf', tipo: 'application/pdf', arquivo: Buffer.from('nao e pdf').toString('base64') } });
  assert.equal(falso.status, 400);
  const lista = await ctx.pedir('dono', 'GET', `/api/contratos-servico/${ct.corpo.id}/anexos`);
  assert.equal(lista.corpo.anexos.length, 1);
  assert.equal((await ctx.pedir('engenheiro_obra', 'POST', `/api/contratos-servico/${ct.corpo.id}/anexos`, { corpo: { nome: 'a.pdf', tipo: 'application/pdf', arquivo: PDF } })).status, 403);
  assert.equal((await ctx.pedir('dono', 'GET', `/api/contratos-servico/${ct.corpo.id}/anexos`, { empresa: 'b' })).corpo.anexos.length, 0);
  assert.equal((await ctx.pedir('dono', 'DELETE', `/api/contratos-servico/${ct.corpo.id}/anexos/${ok.corpo.id}`)).status, 200);
});
