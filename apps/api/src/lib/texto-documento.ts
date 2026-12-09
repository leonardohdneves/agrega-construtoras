// Prepara um arquivo enviado (PDF, foto, Word .docx, OpenDocument .odt, HTML ou texto) para a leitura por IA.
// PDF e foto seguem como documento; os demais formatos viram texto, extraído aqui sem biblioteca externa
// (.docx e .odt são zip com XML dentro). O Word antigo (.doc) não é lido.
import { inflateRawSync } from 'node:zlib';
import { ErroHttp } from './erros.ts';
import { blocoDocumento, type BlocoDocumento } from './ia-documento.ts';

const MAX_TEXTO = 150_000;
const MAX_DESCOMPACTADO = 30 * 1024 * 1024;

/** Lê uma entrada de um zip pelo diretório central. Devolve null se o arquivo não existir no zip. */
export function lerEntradaZip(zip: Buffer, nome: string): Buffer | null {
  let fim = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new ErroHttp(400, 'O arquivo está corrompido ou não é um documento válido.');
  const total = zip.readUInt16LE(fim + 10);
  let p = zip.readUInt32LE(fim + 16);
  for (let n = 0; n < total && p + 46 <= zip.length; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = zip.readUInt16LE(p + 10);
    const tamComprimido = zip.readUInt32LE(p + 20);
    const nomeLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const comentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const entrada = zip.subarray(p + 46, p + 46 + nomeLen).toString('utf8');
    if (entrada === nome) {
      if (zip.readUInt32LE(local) !== 0x04034b50) throw new ErroHttp(400, 'O arquivo está corrompido.');
      const ini = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const dados = zip.subarray(ini, ini + tamComprimido);
      if (metodo === 0) return dados;
      if (metodo === 8) {
        try {
          return inflateRawSync(dados, { maxOutputLength: MAX_DESCOMPACTADO });
        } catch {
          throw new ErroHttp(400, 'Não consegui abrir o documento (arquivo corrompido ou grande demais).');
        }
      }
      throw new ErroHttp(400, 'Formato de compactação do documento não suportado.');
    }
    p += 46 + nomeLen + extraLen + comentLen;
  }
  return null;
}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodificar(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cod = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cod) && cod > 0 && cod < 0x110000 ? String.fromCodePoint(cod) : '';
    }
    return ENTIDADES[e.toLowerCase()] ?? m;
  });
}

function limpar(t: string): string {
  return decodificar(t)
    .replace(/\r/g, '')
    .replace(/[ \t]*\|[ \t]*\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function textoDeDocx(xml: string): string {
  return limpar(
    xml
      // Dentro da célula, os parágrafos ficam na mesma linha da linha da tabela.
      .replace(/<w:tc[ >][\s\S]*?<\/w:tc>/g, (c) => c.replace(/<\/w:p>/g, ' ') + ' | ')
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<w:(br|cr)\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  );
}

export function textoDeOdt(xml: string): string {
  return limpar(
    xml
      .replace(/<table:table-cell[ >][\s\S]*?<\/table:table-cell>/g, (c) => c.replace(/<\/text:(p|h)>/g, ' ') + ' | ')
      .replace(/<text:tab\/>/g, '\t')
      .replace(/<text:line-break\/>/g, '\n')
      .replace(/<\/text:(p|h)>/g, '\n')
      .replace(/<\/table:table-row>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  );
}

export function textoDeHtml(html: string): string {
  return limpar(
    html
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<(td|th)[ >][\s\S]*?<\/\1>/gi, (c) => c.replace(/<\/(p|div|li)>/gi, ' ') + ' | ')
      .replace(/<\/(p|div|h[1-6]|li|tr|section|article|table)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
}

const ext = (nome: string) => nome.toLowerCase().split('.').pop() ?? '';

/** Monta o bloco para a IA a partir do arquivo. Erros viram 400 com mensagem para o usuário. */
export function blocoDoArquivo(bytes: Buffer, nome: string): BlocoDocumento {
  if (!bytes.length) throw new ErroHttp(400, 'Arquivo vazio.');
  const cabeca = bytes.subarray(0, 8);
  if (cabeca.subarray(0, 5).toString('latin1') === '%PDF-') return blocoDocumento(bytes, 'application/pdf');
  if (cabeca[0] === 0xff && cabeca[1] === 0xd8 && cabeca[2] === 0xff) return blocoDocumento(bytes, 'image/jpeg');
  if (cabeca.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return blocoDocumento(bytes, 'image/png');
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return blocoDocumento(bytes, 'image/webp');
  if (cabeca.equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    throw new ErroHttp(400, 'Este é um documento do Word antigo (.doc). Abra no Word e salve como .docx ou PDF, e envie de novo.');
  }
  let texto: string;
  if (cabeca[0] === 0x50 && cabeca[1] === 0x4b) {
    const docx = lerEntradaZip(bytes, 'word/document.xml');
    if (docx) texto = textoDeDocx(docx.toString('utf8'));
    else {
      const odt = lerEntradaZip(bytes, 'content.xml');
      if (!odt) throw new ErroHttp(400, 'Formato não reconhecido. Envie PDF, foto, Word (.docx), ODT, HTML ou texto.');
      texto = textoDeOdt(odt.toString('utf8'));
    }
  } else if (['html', 'htm', 'xhtml'].includes(ext(nome)) || /^\s*(<!doctype html|<html)/i.test(bytes.subarray(0, 300).toString('utf8'))) {
    texto = textoDeHtml(bytes.toString('utf8'));
  } else if (['txt', 'md', 'text', 'csv'].includes(ext(nome))) {
    texto = limpar(bytes.toString('utf8'));
  } else {
    throw new ErroHttp(400, 'Formato não reconhecido. Envie PDF, foto, Word (.docx), ODT, HTML ou texto.');
  }
  if (texto.length < 20) throw new ErroHttp(400, 'Não encontrei texto neste arquivo.');
  const cortado = texto.length > MAX_TEXTO;
  return { type: 'text', text: `Conteúdo do arquivo "${nome}":\n\n${cortado ? texto.slice(0, MAX_TEXTO) : texto}` };
}
