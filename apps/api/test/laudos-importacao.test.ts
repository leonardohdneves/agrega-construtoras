// Laudo estrutural e importação de laudos: leitura de texto de Word, ODT e HTML (sem banco), limpeza da resposta da IA
// e o novo tipo no banco. Rode com `npm run test:banco -w apps/api` (os testes com banco).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { prepararAppTeste, semBanco, type ContextoTeste } from './apoio/app-teste.ts';
import { blocoDoArquivo } from '../src/lib/texto-documento.ts';
import { limparLeitura, ferramentaLaudo } from '../src/lib/laudos-importacao.ts';
import { z } from 'zod';

let ctx: ContextoTeste;
before(async () => {
  if (semBanco) return;
  ctx = await prepararAppTeste('teste_laudos_importacao');
});
after(async () => {
  if (ctx) await ctx.fechar();
});

/** Zip mínimo (um arquivo, compactado) como o que o Word gera. */
function zip(nome: string, conteudo: string, metodo: 0 | 8 = 8): Buffer {
  const bruto = Buffer.from(conteudo, 'utf8');
  const dados = metodo === 8 ? deflateRawSync(bruto) : bruto;
  const n = Buffer.from(nome);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(metodo, 8); local.writeUInt32LE(dados.length, 18); local.writeUInt32LE(bruto.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(metodo, 10); central.writeUInt32LE(dados.length, 20); central.writeUInt32LE(bruto.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(0, 42);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(1, 8); fim.writeUInt16LE(1, 10);
  const corpoLocal = Buffer.concat([local, n, dados]);
  fim.writeUInt32LE(46 + n.length, 12); fim.writeUInt32LE(corpoLocal.length, 16);
  return Buffer.concat([corpoLocal, central, n, fim]);
}
const textoDoBloco = (b: Record<string, unknown>) => String(b.text);

test('importação: lê o texto de um .docx (parágrafos, tabela e entidades)', () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>Vistoria da viga V3 &amp; do pilar P7</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Viga</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>0,40 mm</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>';
  for (const metodo of [8, 0] as const) {
    const t = textoDoBloco(blocoDoArquivo(zip('word/document.xml', xml, metodo), 'laudo.docx'));
    assert.match(t, /Vistoria da viga V3 & do pilar P7/);
    assert.match(t, /Viga\s+\|\s+0,40 mm/);
  }
});

test('importação: lê .odt, HTML e texto; recusa .doc antigo e formato desconhecido', () => {
  const odt = zip('content.xml', '<office:text><text:h>Laudo estrutural</text:h><text:p>Fissuras em vigas do térreo.</text:p></office:text>');
  assert.match(textoDoBloco(blocoDoArquivo(odt, 'laudo.odt')), /Fissuras em vigas do térreo\./);
  const html = Buffer.from('<html><head><style>p{}</style></head><body><h1>Laudo</h1><p>Pilar P1 &eacute; ok &#233;</p><script>x()</script></body></html>');
  const th = textoDoBloco(blocoDoArquivo(html, 'laudo.html'));
  assert.match(th, /Laudo\nPilar P1/);
  assert.doesNotMatch(th, /x\(\)|p\{\}/);
  assert.match(textoDoBloco(blocoDoArquivo(Buffer.from('Texto simples de um laudo estrutural.'), 'laudo.txt')), /Texto simples/);
  assert.throws(() => blocoDoArquivo(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(40)]), 'a.doc'), /\.doc/);
  assert.throws(() => blocoDoArquivo(Buffer.from('conteúdo qualquer sem formato conhecido'), 'a.xyz'), /Formato não reconhecido/);
  assert.equal(blocoDoArquivo(Buffer.from('%PDF-1.4 x'), 'a.pdf').type, 'document');
});

test('importação: a limpeza da resposta da IA descarta o inválido e mantém o preenchido', () => {
  const esquema = z.object({
    solicitanteNome: z.string().max(200), uf: z.string().max(2), dataVistoria: z.string(), situacao: z.string(), vistoriaTexto: z.string().max(12000),
  }) as never;
  const r = limparLeitura('estrutural', {
    solicitanteNome: '  Condomínio X ', uf: 'to', dataVistoria: '02/12/2026', situacao: 'seguro', vistoriaTexto: '', fck: null,
    manifestacoes: [{ elemento: 'Viga V3', descricao: 'Fissura', gravidade: 'critica' }, { elemento: '', descricao: '' }, { elemento: 'P7', gravidade: 'xx' }],
  }, esquema);
  assert.equal(r.solicitanteNome, 'Condomínio X');
  assert.equal(r.uf, 'TO');
  assert.equal('dataVistoria' in r, false);
  assert.equal('situacao' in r, false);
  assert.equal('vistoriaTexto' in r, false);
  const m = r.manifestacoes as { elemento: string; gravidade: string }[];
  assert.equal(m.length, 2);
  assert.equal(m[1].gravidade, '');
  const f = ferramentaLaudo('estrutural');
  assert.ok('manifestacoes' in (f.input_schema.properties as object));
});

test('laudo estrutural: cria, salva com manifestações e lista; sem IA a importação responde 503', { skip: semBanco }, async () => {
  const novo = await ctx.pedir('dono', 'POST', '/api/laudos', { corpo: { tipo: 'estrutural' } });
  assert.equal(novo.status, 201);
  const id = novo.corpo.id as string;
  const salvo = await ctx.pedir('dono', 'PUT', `/api/laudos/${id}`, {
    corpo: { titulo: '', dados: { solicitanteNome: 'Condomínio Exemplo', situacao: 'reparo', manifestacoes: [{ elemento: 'Viga V3', descricao: 'Fissura inclinada', abertura: '0,40 mm', gravidade: 'importante' }] } },
  });
  assert.equal(salvo.status, 200);
  const lido = await ctx.pedir('dono', 'GET', `/api/laudos/${id}`);
  assert.equal(lido.corpo.titulo, 'Condomínio Exemplo');
  assert.equal(lido.corpo.dados.situacao, 'reparo');
  assert.equal(lido.corpo.dados.manifestacoes[0].elemento, 'Viga V3');
  const lista = await ctx.pedir('dono', 'GET', '/api/laudos?tipo=estrutural');
  assert.equal(lista.corpo.length, 1);
  assert.equal(lista.corpo[0].proprietario, 'Condomínio Exemplo');
  const ruim = await ctx.pedir('dono', 'PUT', `/api/laudos/${id}`, { corpo: { titulo: '', dados: { situacao: 'seguro' } } });
  assert.equal(ruim.status >= 400, true);
  const antes = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const r = await ctx.pedir('dono', 'POST', '/api/laudos/importar', { corpo: { arquivo: Buffer.from('%PDF-1.4').toString('base64'), nome: 'a.pdf', tipo: 'estrutural' } });
    assert.equal(r.status, 503);
  } finally {
    if (antes !== undefined) process.env.ANTHROPIC_API_KEY = antes;
  }
});
