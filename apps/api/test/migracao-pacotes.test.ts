// Migração 0132: os pacotes antigos (Obra e Obra + Gestão) viram Essencial, Completo ou Personalizado sem tirar módulo.
// Rode com `npm run test:banco -w apps/api`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';

const SQL = path.join(path.dirname(fileURLToPath(import.meta.url)), '../migrations/0132_pacotes_essencial_completo.sql');
let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_migracao_pacotes');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

test('migração 0132: nome do pacote segue os módulos e nenhum módulo é tirado', { skip: semBanco }, async () => {
  const b = ctx.banco;
  // Volta a regra antiga para gravar empresas como estavam antes da migração.
  await b.query('ALTER TABLE empresas DROP CONSTRAINT empresas_contrato_pacote_check');
  await b.query(`ALTER TABLE empresas ADD CONSTRAINT empresas_contrato_pacote_check CHECK (contrato_pacote IN ('obra', 'obra_gestao', 'completo', 'personalizado'))`);
  const criar = async (cnpj: string, pacote: string, modulos: string[]) =>
    (await b.query(`INSERT INTO empresas (razao_social, cnpj, contrato_pacote, modulos_contratados, limite_obras, limite_usuarios) VALUES ($1, $2, $3, $4, 3, 5) RETURNING id`, [`Empresa ${cnpj}`, cnpj, pacote, modulos])).rows[0].id as string;
  const obra = await criar('11111111000191', 'obra', ['engenharia', 'suprimentos', 'configuracoes']);
  const obraComFin = await criar('22222222000191', 'obra', ['engenharia', 'financeiro', 'suprimentos', 'configuracoes']);
  const gestao = await criar('33333333000191', 'obra_gestao', ['engenharia', 'suprimentos', 'financeiro', 'gerencial', 'administrativo', 'configuracoes']);
  const completo = await criar('44444444000191', 'completo', ['engenharia', 'comercial', 'suprimentos', 'financeiro', 'gerencial', 'administrativo', 'configuracoes']);
  const completoLaudos = await criar('55555555000191', 'completo', ['engenharia', 'comercial', 'laudos', 'suprimentos', 'financeiro', 'gerencial', 'administrativo', 'configuracoes']);

  await b.query(await readFile(SQL, 'utf8'));

  const ler = async (id: string) => (await b.query('SELECT contrato_pacote, modulos_contratados, limite_obras, limite_usuarios FROM empresas WHERE id = $1', [id])).rows[0];
  assert.equal((await ler(obra)).contrato_pacote, 'personalizado');
  assert.deepEqual((await ler(obra)).modulos_contratados, ['engenharia', 'suprimentos', 'configuracoes'], 'os módulos ficam como estavam');
  assert.equal((await ler(obraComFin)).contrato_pacote, 'essencial');
  assert.equal((await ler(gestao)).contrato_pacote, 'personalizado');
  assert.equal((await ler(gestao)).modulos_contratados.length, 6);
  assert.equal((await ler(completo)).contrato_pacote, 'completo');
  assert.equal((await ler(completoLaudos)).contrato_pacote, 'personalizado');
  assert.equal((await ler(completoLaudos)).modulos_contratados.length, 8);
  assert.equal((await ler(gestao)).limite_usuarios, 5, 'os limites ficam como estavam');
  // A regra nova recusa os nomes antigos.
  await assert.rejects(b.query(`UPDATE empresas SET contrato_pacote = 'obra' WHERE id = $1`, [obra]));
});
