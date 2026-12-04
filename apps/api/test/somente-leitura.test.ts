import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consultaPermitidaAoLeitor, exigir } from '../src/sessao.ts';

// Banco falso: devolve um gestor marcado como somente leitura (ou um dono, que nunca vira leitor).
const bancoDe = (perfil: string, somente_leitura: boolean) => ({
  async query() {
    return {
      rowCount: 1,
      rows: [{ id: 'u1', nome: 'Ana', email: 'ana@x.com', perfil, empresa_id: 'e1', ativo: true, administrador: false, somente_leitura, modulos: null, senha_provisoria: false, empresa_ativa: true, modulos_contratados: null }],
    };
  },
});
const pedido = (method: string, url: string) => ({ method, url, routeOptions: { url: url.split('?')[0] }, params: {}, sessao: { sub: 'u1' } }) as never;
const resposta = {} as never;
const passa = (banco: unknown, method: string, url: string) => exigir(banco as never)(pedido(method, url), resposta);

test('leitor: consulta passa e qualquer alteração responde 403 com o aviso', async () => {
  const leitor = bancoDe('gestor', true);
  await passa(leitor, 'GET', '/api/eng/obras');
  for (const [m, u] of [['POST', '/api/eng/obras'], ['PUT', '/api/sup/solicitacoes/1'], ['PATCH', '/api/usuarios/1'], ['DELETE', '/api/eng/obras/1']] as const) {
    await assert.rejects(passa(leitor, m, u), (e: { status?: number; dados?: unknown; message?: string }) => {
      assert.equal(e.status, 403, `${m} ${u}`);
      assert.deepEqual(e.dados, { somenteLeitura: true });
      assert.match(e.message ?? '', /somente leitura/);
      return true;
    });
  }
});

test('leitor: sair, trocar a própria senha e os cálculos que não gravam seguem liberados', async () => {
  const leitor = bancoDe('gestor', true);
  await passa(leitor, 'POST', '/api/auth/sair');
  await passa(leitor, 'PUT', '/api/auth/senha');
  await passa(leitor, 'POST', '/api/eng/ifc/geometria');
  assert.equal(consultaPermitidaAoLeitor('POST', '/api/eng/ifc/geometria/'), true);
  assert.equal(consultaPermitidaAoLeitor('POST', '/api/eng/ifc'), false);
  assert.equal(consultaPermitidaAoLeitor('POST', '/api/authx/outra'), false);
});

test('quem não é leitor segue gravando, e o dono nunca é tratado como leitor', async () => {
  await passa(bancoDe('gestor', false), 'POST', '/api/eng/obras');
  await passa(bancoDe('dono', true), 'POST', '/api/eng/obras');
});
