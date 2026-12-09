// Anexos do laudo: ART (PDF ou foto), fotos da obra e outros documentos, e a leitura de arquivo em base64.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

export const ARQUIVO_BASE64 = (arquivo: File) =>
  new Promise<string>((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).split(',')[1] ?? '');
    leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    leitor.readAsDataURL(arquivo);
  });

// ----- Anexos do laudo: ART (PDF ou foto), fotos da obra e outros documentos. Enviar e remover só na tela;
// na impressão, os PDFs são citados e as fotos saem no registro fotográfico.
export type Anexo = { id: string; nome: string; tipo: string; categoria: 'art' | 'foto' | 'outro'; legenda: string; tamanho: number; criadoEm: string };
const ROTULO_CATEGORIA: Record<Anexo['categoria'], string> = { art: 'ART', foto: 'Foto', outro: 'Documento' };
const TIPOS_ANEXO = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const LIMITE_ANEXO = 10 * 1024 * 1024;
const tamanhoAnexo = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Lista de anexos do laudo, recarregada depois de enviar ou remover um arquivo. */
export function useAnexosLaudo(laudoId: string) {
  const [anexos, setAnexos] = useState<Anexo[] | null>(null);
  const [erroCarga, setErroCarga] = useState('');
  const recarregar = useCallback(() => {
    api<{ anexos: Anexo[] }>(`/laudos/${laudoId}/anexos`)
      .then((r) => {
        setAnexos(r.anexos);
        setErroCarga('');
      })
      .catch((e) => setErroCarga((e as Error).message));
  }, [laudoId]);
  useEffect(() => {
    recarregar();
  }, [recarregar]);
  return { anexos, recarregar, erroCarga };
}

/** Envio e remoção de anexos, na tela do laudo. Não aparece na impressão. */
export function AnexosLaudo({ laudoId, anexos, recarregar, erroCarga }: { laudoId: string; anexos: Anexo[] | null; recarregar: () => void; erroCarga: string }) {
  const [categoria, setCategoria] = useState<Anexo['categoria']>('art');
  const [legenda, setLegenda] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const caminho = (anexoId: string) => `/api/laudos/${laudoId}/anexos/${anexoId}`;

  async function enviar(arquivos: File[]) {
    if (!arquivos.length) return;
    setEnviando(true);
    setErro('');
    const falhas: string[] = [];
    for (const arquivo of arquivos) {
      if (!TIPOS_ANEXO.includes(arquivo.type)) {
        falhas.push(`${arquivo.name}: envie um PDF ou uma foto (JPG, PNG ou WEBP).`);
        continue;
      }
      if (arquivo.size > LIMITE_ANEXO) {
        falhas.push(`${arquivo.name}: arquivo grande demais (máximo 10 MB).`);
        continue;
      }
      try {
        const base64 = await ARQUIVO_BASE64(arquivo);
        await api(`/laudos/${laudoId}/anexos`, { metodo: 'POST', corpo: { nome: arquivo.name, tipo: arquivo.type, categoria, legenda, arquivo: base64 } });
      } catch (e) {
        falhas.push(`${arquivo.name}: ${(e as Error).message}`);
      }
    }
    setEnviando(false);
    if (falhas.length) setErro(falhas.join(' '));
    recarregar();
  }

  async function remover(a: Anexo) {
    if (!window.confirm(`Remover o anexo "${a.nome}"?`)) return;
    setErro('');
    try {
      await api(`/laudos/${laudoId}/anexos/${a.id}`, { metodo: 'DELETE' });
      recarregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div className="card nao-imprimir">
      <h2>Anexos</h2>
      <p className="small muted">ART em PDF ou foto, fotos da obra e outros documentos. Ficam guardados com o laudo. Na impressão, os PDFs são citados e as fotos saem em registro fotográfico, depois da assinatura.</p>
      {(erro || erroCarga) && <div className="alerta alerta-erro" role="alert">{erro || erroCarga}</div>}
      <div className="campos">
        <div className="campo">
          <label htmlFor="an-cat">Tipo do anexo</label>
          <select id="an-cat" value={categoria} onChange={(e) => setCategoria(e.target.value as Anexo['categoria'])}>
            <option value="art">ART</option>
            <option value="foto">Foto</option>
            <option value="outro">Outro documento</option>
          </select>
        </div>
        <div className="campo">
          <label htmlFor="an-leg">Legenda (opcional)</label>
          <input id="an-leg" value={legenda} onChange={(e) => setLegenda(e.target.value)} placeholder="Ex.: Central de GLP, vista frontal" />
        </div>
      </div>
      <label className="btn btn-secundario" style={{ cursor: enviando ? 'progress' : 'pointer', alignSelf: 'flex-start' }}>
        {enviando ? 'Enviando…' : 'Escolher arquivos'}
        <input
          type="file"
          accept={TIPOS_ANEXO.join(',')}
          multiple
          hidden
          disabled={enviando}
          onChange={(e) => {
            const lista = Array.from(e.target.files ?? []);
            e.target.value = '';
            enviar(lista);
          }}
        />
      </label>
      {anexos === null ? (
        <p className="small muted">Carregando anexos…</p>
      ) : anexos.length === 0 ? (
        <p className="small muted">Nenhum anexo neste laudo.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'grid', gap: 10 }}>
          {anexos.map((a) => (
            <li key={a.id} style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              {a.tipo.startsWith('image/') && <img src={caminho(a.id)} alt="" width={56} height={56} style={{ objectFit: 'cover', borderRadius: 6, flexShrink: 0 }} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                <a href={caminho(a.id)} target="_blank" rel="noreferrer">{a.nome}</a>
                <div className="small muted">{ROTULO_CATEGORIA[a.categoria]}{a.legenda ? ` · ${a.legenda}` : ''} · {tamanhoAnexo(a.tamanho)}</div>
              </div>
              <button type="button" className="btn btn-link" disabled={enviando} onClick={() => remover(a)}>Remover</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Anexos na impressão: os PDFs são citados (o arquivo fica no laudo digital); as imagens saem no registro fotográfico. */
export function AnexosImpressao({ laudoId, anexos, numero }: { laudoId: string; anexos: Anexo[] | null; numero?: string }) {
  if (!anexos?.length) return null;
  const pdfs = anexos.filter((a) => a.tipo === 'application/pdf');
  const imagens = anexos.filter((a) => a.tipo !== 'application/pdf');
  return (
    <section className="card laudo-anexos">
      <h2>{numero ? `${numero}. ` : ''}Anexos</h2>
      {pdfs.map((a) => (
        <p key={a.id}>{ROTULO_CATEGORIA[a.categoria]}: {a.legenda || a.nome} (PDF anexado ao arquivo digital do laudo)</p>
      ))}
      {imagens.length > 0 && (
        <div className="laudo-fotos">
          {imagens.map((a, i) => (
            <figure key={a.id} className="laudo-foto">
              <img src={`/api/laudos/${laudoId}/anexos/${a.id}`} alt={a.legenda || a.nome} />
              <figcaption>Figura {i + 1} – {a.legenda || ROTULO_CATEGORIA[a.categoria]}</figcaption>
            </figure>
          ))}
        </div>
      )}
    </section>
  );
}
