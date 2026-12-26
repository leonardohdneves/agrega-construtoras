import { useRef, useState } from 'react';
import { api, formatarDataHora } from '../api';
import { comprimirImagem } from '../lib/comprimirFoto';
import type { Medicao } from './Suprimentos';

/** Foto já reduzida, esperando a medição ser salva para ser enviada. */
export type FotoNova = { imagem: string; tipo: 'image/jpeg'; legenda: string };

/** "Tirar foto" abre a câmera (só em celular e tablet); "Escolher fotos" aceita qualquer imagem do aparelho. */
export function BotoesFoto({ ocupado, aoEscolher }: { ocupado: boolean; aoEscolher: (fotos: FotoNova[]) => void | Promise<void> }) {
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState('');
  const parado = ocupado || lendo;

  async function ler(entrada: HTMLInputElement) {
    const arquivos = Array.from(entrada.files ?? []).slice(0, 30);
    entrada.value = '';
    if (!arquivos.length) return;
    setErro('');
    setLendo(true);
    const prontas: FotoNova[] = [];
    const ruins: string[] = [];
    // Reduz já na escolha: o arquivo da câmera pode não estar mais disponível na hora de salvar.
    for (const a of arquivos) {
      try {
        prontas.push({ ...(await comprimirImagem(a)), legenda: '' });
      } catch {
        ruins.push(a.name);
      }
    }
    if (ruins.length) setErro(`Não foi possível abrir ${ruins.join(', ')}. Use uma imagem JPEG ou PNG.`);
    if (prontas.length) await aoEscolher(prontas);
    setLendo(false);
  }

  return (
    <>
      {erro && <div className="alerta alerta-erro nao-imprimir" role="alert">{erro}</div>}
      <div className="acoes nao-imprimir">
        <label className={`btn btn-secundario botao-foto so-toque${parado ? ' parado' : ''}`}>
          Tirar foto
          <input type="file" accept="image/*" capture="environment" className="entrada-foto" disabled={parado} onChange={(e) => ler(e.target)} />
        </label>
        <label className={`btn btn-secundario botao-foto${parado ? ' parado' : ''}`}>
          {lendo ? 'Preparando fotos…' : 'Escolher fotos'}
          <input type="file" accept="image/*" multiple className="entrada-foto" disabled={parado} onChange={(e) => ler(e.target)} />
        </label>
      </div>
    </>
  );
}

/** Fotos escolhidas no formulário, antes de salvar a medição. */
export function FotosAEnviar({ fotos, aoMudar }: { fotos: FotoNova[]; aoMudar: (fotos: FotoNova[]) => void }) {
  if (!fotos.length) return null;
  return (
    <div className="rdo-grade">
      {fotos.map((f, i) => (
        <figure key={i} className="rdo-foto">
          <img src={`data:${f.tipo};base64,${f.imagem}`} alt={f.legenda || `Foto ${i + 1} a enviar`} />
          <input aria-label={`Legenda da foto ${i + 1}`} maxLength={200} value={f.legenda} placeholder="Legenda (ex.: alvenaria do bloco B)" onChange={(e) => aoMudar(fotos.map((x, n) => (n === i ? { ...x, legenda: e.target.value } : x)))} />
          <button type="button" className="btn btn-link" onClick={() => aoMudar(fotos.filter((_, n) => n !== i))}>Remover foto</button>
        </figure>
      ))}
    </div>
  );
}

/** Envia uma a uma. Devolve a medição atualizada e, se alguma falhou, o aviso para a tela. */
export async function enviarFotosMedicao(medicaoId: string, fotos: FotoNova[]): Promise<{ medicao: Medicao | null; erro: string }> {
  let medicao: Medicao | null = null;
  let falhas = 0;
  let motivo = '';
  for (const f of fotos) {
    try {
      medicao = (await api<{ medicao: Medicao }>(`/sup/medicoes/${medicaoId}/fotos`, { corpo: { imagem: f.imagem, tipo: f.tipo, legenda: f.legenda.trim() || null } })).medicao;
    } catch (e) {
      falhas++;
      motivo = (e as Error).message;
    }
  }
  return { medicao, erro: falhas ? `${falhas === 1 ? '1 foto não foi enviada' : `${falhas} fotos não foram enviadas`}. Anexe de novo em Registro fotográfico. ${motivo}` : '' };
}

/** Registro fotográfico do boletim: o fiscal anexa, o gestor confere, e as fotos saem na impressão. */
export function RegistroFotografico({ medicao: m, aoMudar }: { medicao: Medicao; aoMudar: (m: Medicao) => void }) {
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const fila = useRef<Promise<void>>(Promise.resolve());
  if (!m.fotos.length && !m.fotosEditaveis) return null;

  async function anexar(novas: FotoNova[]) {
    setErro('');
    setEnviando(true);
    const r = await enviarFotosMedicao(m.id, novas);
    if (r.medicao) aoMudar(r.medicao);
    setErro(r.erro);
    setEnviando(false);
  }
  // Uma gravação por vez, para uma resposta antiga não desfazer a mais nova na tela.
  function gravar(fotoId: string, opcoes: { metodo: string; corpo?: unknown }) {
    fila.current = fila.current.then(async () => {
      setErro('');
      try {
        aoMudar((await api<{ medicao: Medicao }>(`/sup/medicoes/${m.id}/fotos/${fotoId}`, opcoes)).medicao);
      } catch (e) {
        setErro((e as Error).message);
      }
    });
  }

  return (
    <div className={`card registro-fotografico${m.fotos.length ? '' : ' nao-imprimir'}`}>
      <h2>Registro fotográfico <span className="small muted" style={{ fontWeight: 400 }}>· {m.fotos.length} {m.fotos.length === 1 ? 'foto' : 'fotos'}</span></h2>
      {erro && <div className="alerta alerta-erro nao-imprimir" role="alert">{erro}</div>}
      {m.fotosEditaveis && (
        <>
          <p className="small muted nao-imprimir">As fotos são reduzidas no aparelho antes do envio e ficam travadas depois da aprovação.</p>
          <BotoesFoto ocupado={enviando} aoEscolher={anexar} />
        </>
      )}
      {m.fotos.length > 0 && (
        <div className="rdo-grade">
          {m.fotos.map((f, i) => {
            const url = `/api/sup/medicoes/${m.id}/fotos/${f.id}`;
            return (
              <figure key={f.id} className="rdo-foto">
                <a href={url} target="_blank" rel="noreferrer" title="Abrir a foto inteira"><img src={url} alt={f.legenda || `Foto ${i + 1}`} /></a>
                {m.fotosEditaveis && (
                  <input className="nao-imprimir" aria-label={`Legenda da foto ${i + 1}`} maxLength={200} defaultValue={f.legenda ?? ''} placeholder="Legenda (ex.: alvenaria do bloco B)"
                    onBlur={(e) => { const legenda = e.target.value.trim() || null; if (legenda !== f.legenda) gravar(f.id, { metodo: 'PUT', corpo: { legenda } }); }} />
                )}
                <figcaption>
                  <span className={m.fotosEditaveis ? 'so-imprimir' : undefined}><b>Foto {i + 1}{f.legenda ? ` – ${f.legenda}` : ''}</b> · </span>
                  {f.enviadoPor ? `${f.enviadoPor}, ` : ''}{formatarDataHora(f.enviadoEm)}
                </figcaption>
                {m.fotosEditaveis && (
                  <button type="button" className="btn btn-link nao-imprimir" onClick={() => { if (window.confirm('Excluir esta foto?')) gravar(f.id, { metodo: 'DELETE' }); }}>Excluir foto</button>
                )}
              </figure>
            );
          })}
        </div>
      )}
    </div>
  );
}
