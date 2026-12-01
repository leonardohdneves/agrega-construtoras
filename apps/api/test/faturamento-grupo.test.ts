// Faturamento: empresa da obra segue; outra do grupo pede confirmação; fora do grupo exige justificativa.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';
import { conferirFaturamento } from '../src/lib/faturamento.ts';

let ctx: ContextoTeste;
let obra: string;
const PRINCIPAL = '11222333000181';
const OUTRA = '99888777000166';

before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_faturamento');
  await ctx.banco.query('UPDATE empresas SET cnpj = $2 WHERE id = $1', [ctx.empresas.a, PRINCIPAL]);
  await ctx.banco.query(`INSERT INTO empresas_grupo (empresa_id, razao_social, cnpj, regime_tributario) VALUES ($1, 'Outra Ltda', $2, 'presumido')`, [ctx.empresas.a, OUTRA]);
  obra = (await ctx.pedir('dono', 'POST', '/api/eng/obras', { corpo: { codigo: 'OB-FT', nome: 'Obra' } })).corpo.obra.id;
});
after(async () => {
  if (ctx) await ctx.fechar();
});

const conferir = (documento: string, extra: { confirmar?: boolean; justificativa?: string } = {}) =>
  conferirFaturamento(ctx.banco as never, { empresaId: ctx.empresas.a, documento, obraIds: [obra], ...extra });

test('confere o CNPJ de faturamento com a empresa da obra', { skip: semBanco }, async () => {
  await conferir(PRINCIPAL);
  await assert.rejects(conferir(OUTRA), /outra empresa do grupo/);
  await conferir(OUTRA, { confirmar: true });
  await assert.rejects(conferir('12345678000199', { confirmar: true }), /justificativa/);
  await conferir('12345678000199', { justificativa: 'Compra feita pelo sócio' });
});

test('despesa em nome de CNPJ de fora só entra com justificativa, que fica gravada', { skip: semBanco }, async () => {
  await ctx.pedir('dono', 'POST', '/api/fin/plano-contas/padrao');
  const plano = (await ctx.pedir('dono', 'GET', '/api/fin/plano-contas')).corpo.contas.find((x: { tipo: string; aceitaLancamento: boolean }) => x.tipo === 'despesa' && x.aceitaLancamento);
  const corpo = {
    tipo: 'despesa', competencia: '2026-11-10', descricao: 'Areia', valorTotal: 100, faturadoDocumento: '12345678000199',
    apropriacoes: [{ planoContaId: plano.id }], parcelas: [{ vencimento: '2026-12-10', valor: 100 }],
  };
  const recusada = await ctx.pedir('dono', 'POST', '/api/fin/lancamentos', { corpo });
  assert.equal(recusada.status, 409, JSON.stringify(recusada.corpo));
  assert.equal(recusada.corpo.faturamento, 'fora_do_grupo');
  const aceita = await ctx.pedir('dono', 'POST', '/api/fin/lancamentos', { corpo: { ...corpo, faturamentoJustificativa: 'Compra do sócio' } });
  assert.equal(aceita.status, 201, JSON.stringify(aceita.corpo));
  assert.equal(aceita.corpo.lancamento.faturadoDocumento, '12345678000199');
});
