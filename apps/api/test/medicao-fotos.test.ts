// Fotos da medição: o fiscal anexa, o gestor vê na conferência, e elas travam depois da aprovação.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

// PNG de 1 × 1 px, só para o teste.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const hoje = '2026-12-08';
let ctx: ContextoTeste;
let obra = '';
let outraObra = '';
let contrato: { id: string; itens: { id: string }[] };
let deOutraObra: typeof contrato;

async function novoContrato(obraId: string, fornecedorId: string, planoContaId: string) {
  const centroCustoId = (await ctx.banco.query('SELECT centro_custo_id AS c FROM obras WHERE id = $1', [obraId])).rows[0].c;
  const k = (await ctx.pedir('dono', 'POST', '/api/sup/contratos', { corpo: { fornecedorId, objeto: 'Alvenaria', tipo: 'itens', inicio: hoje, planoContaId, centroCustoId, itens: [{ descricao: 'Alvenaria', unidade: 'm2', quantidade: 1000, precoUnitario: 50 }] } })).corpo.contrato;
  await ctx.banco.query("UPDATE contratos SET status = 'vigente' WHERE id = $1", [k.id]);
  return k;
}
async function medir(perfil: 'dono' | 'engenheiro_obra' = 'engenheiro_obra', k = contrato) {
  const r = await ctx.pedir(perfil, 'POST', '/api/sup/medicoes', { corpo: { contratoId: k.id, periodoInicio: hoje, periodoFim: hoje, itens: [{ contratoItemId: k.itens[0].id, quantidade: 10 }] } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo.medicao;
}
const anexar = (perfil: 'dono' | 'engenheiro_obra' | 'gestor', id: string, legenda: string | null = null) =>
  ctx.pedir(perfil, 'POST', `/api/sup/medicoes/${id}/fotos`, { corpo: { imagem: PNG, tipo: 'image/png', legenda } });

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_medicao_fotos');
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  const plano = (await ctx.banco.query("SELECT id FROM plano_contas WHERE empresa_id = $1 AND tipo = 'despesa' AND aceita_lancamento LIMIT 1", [ctx.empresas.a])).rows[0].id;
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Escola fictícia' } })).corpo.obra.id;
  outraObra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { nome: 'Outra obra' } })).corpo.obra.id;
  await ctx.banco.query('INSERT INTO obra_responsaveis (obra_id, usuario_id) VALUES ($1, $2)', [obra, ctx.usuarios.a.engenheiro_obra.id]);
  const fornecedor = (await ctx.pedir('dono', 'POST', '/api/adm/fornecedores', { corpo: { razaoSocial: 'Alvenaria Teste' } })).corpo.fornecedor.id;
  contrato = await novoContrato(obra, fornecedor, plano);
  deOutraObra = await novoContrato(outraObra, fornecedor, plano);
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('o fiscal anexa, o gestor vê a foto com quem enviou e a hora, e ela conta na fila de aprovações', { skip: semBanco }, async () => {
  const m = await medir();
  assert.deepEqual(m.fotos, []);
  assert.equal(m.fotosEditaveis, true);
  const r = await anexar('engenheiro_obra', m.id, 'Bloco B');
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  await anexar('engenheiro_obra', m.id);

  const vista = (await ctx.pedir('gestor', 'GET', `/api/sup/medicoes/${m.id}`)).corpo.medicao;
  assert.deepEqual(vista.fotos.map((f: { legenda: string | null; ordem: number; enviadoPor: string }) => [f.legenda, f.ordem, f.enviadoPor]), [['Bloco B', 0, 'engenheiro_obra A'], [null, 1, 'engenheiro_obra A']]);
  assert.ok(vista.fotos[0].enviadoEm);

  const imagem = await ctx.app.inject({ method: 'GET', url: `/api/sup/medicoes/${m.id}/fotos/${vista.fotos[0].id}`, headers: { authorization: `Bearer ${ctx.usuarios.a.gestor.token}` } });
  assert.equal(imagem.statusCode, 200);
  assert.equal(imagem.headers['content-type'], 'image/png');
  assert.deepEqual(imagem.rawPayload, Buffer.from(PNG, 'base64'));

  const fila = (await ctx.pedir('gestor', 'GET', '/api/ger/aprovacoes')).corpo.itens.find((i: { id: string }) => i.id === m.id);
  assert.equal(fila.fotos, 2);
  const rel = (await ctx.pedir('gestor', 'GET', `/api/sup/relatorios/contratos?de=${hoje}&ate=${hoje}`)).corpo.medicoes.find((x: { id: string }) => x.id === m.id);
  assert.equal(rel.fotos, 2);
  assert.equal(rel.medidoPor, 'engenheiro_obra A');
  assert.ok(rel.enviadoEm);
});

test('legenda e exclusão ficam registradas; depois da aprovação as fotos travam', { skip: semBanco }, async () => {
  const m = await medir();
  await anexar('engenheiro_obra', m.id);
  const [f1, f2] = (await anexar('engenheiro_obra', m.id)).corpo.medicao.fotos;
  assert.equal((await ctx.pedir('engenheiro_obra', 'PUT', `/api/sup/medicoes/${m.id}/fotos/${f1.id}`, { corpo: { legenda: 'Fachada' } })).corpo.medicao.fotos[0].legenda, 'Fachada');
  assert.equal((await ctx.pedir('engenheiro_obra', 'DELETE', `/api/sup/medicoes/${m.id}/fotos/${f2.id}`)).corpo.medicao.fotos.length, 1);
  const registro = (await ctx.banco.query("SELECT acao, usuario_id FROM auditoria WHERE entidade = 'medicoes_fotos' AND entidade_id::text IN ($1, $2) ORDER BY id", [f1.id, f2.id])).rows;
  assert.deepEqual(registro.map((x) => x.acao).sort(), ['alterar', 'criar', 'criar', 'excluir']);
  assert.ok(registro.every((x) => x.usuario_id === ctx.usuarios.a.engenheiro_obra.id));

  assert.equal((await ctx.pedir('gestor', 'POST', `/api/sup/medicoes/${m.id}/aprovar`)).status, 200);
  assert.equal((await anexar('engenheiro_obra', m.id)).status, 409);
  assert.equal((await ctx.pedir('engenheiro_obra', 'PUT', `/api/sup/medicoes/${m.id}/fotos/${f1.id}`, { corpo: { legenda: 'x' } })).status, 409);
  assert.equal((await ctx.pedir('gestor', 'DELETE', `/api/sup/medicoes/${m.id}/fotos/${f1.id}`)).status, 409);
  const depois = (await ctx.pedir('gestor', 'GET', `/api/sup/medicoes/${m.id}`)).corpo.medicao;
  assert.equal(depois.fotosEditaveis, false);
  assert.equal(depois.fotos.length, 1);
});

test('aprovação automática: aceita as fotos até o pagamento ser pedido', { skip: semBanco }, async () => {
  const m = await medir();
  await ctx.banco.query("UPDATE medicoes SET status = 'aprovada', aprovacao_automatica = true, aprovado_em = now() WHERE id = $1", [m.id]);
  assert.equal((await anexar('engenheiro_obra', m.id)).status, 201);
  assert.equal((await ctx.pedir('dono', 'POST', '/api/sup/autorizacoes', { corpo: { medicaoId: m.id, vencimento: '2027-01-10' } })).status, 201);
  assert.equal((await anexar('engenheiro_obra', m.id)).status, 409);
});

test('barra arquivo inválido, outra obra, outra empresa e foto de outra medição', { skip: semBanco }, async () => {
  const m = await medir();
  const url = `/api/sup/medicoes/${m.id}/fotos`;
  assert.equal((await ctx.pedir('engenheiro_obra', 'POST', url, { corpo: { imagem: PNG, tipo: 'image/svg+xml' } })).status, 400);
  assert.equal((await ctx.pedir('engenheiro_obra', 'POST', url, { corpo: { imagem: Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64'), tipo: 'image/jpeg' } })).status, 400);
  const foto = (await anexar('engenheiro_obra', m.id)).corpo.medicao.fotos[0].id;
  assert.equal((await ctx.pedir('dono', 'GET', `${url}/${foto}`, { empresa: 'b' })).status, 404);
  assert.equal((await ctx.pedir('dono', 'POST', url, { empresa: 'b', corpo: { imagem: PNG, tipo: 'image/png' } })).status, 404);
  const outra = await medir('dono', deOutraObra);
  assert.equal((await ctx.pedir('dono', 'GET', `/api/sup/medicoes/${outra.id}/fotos/${foto}`)).status, 404);
  assert.ok([403, 404].includes((await anexar('engenheiro_obra', outra.id)).status));
  assert.equal((await ctx.pedir('dono', 'GET', `${url}/nao-e-id`)).status, 404);
});
