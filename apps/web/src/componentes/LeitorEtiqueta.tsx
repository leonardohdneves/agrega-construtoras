// Leitura do QR code das etiquetas do Agrega (estoque e patrimônio): câmera do celular, foto da etiqueta
// ou o código digitado/lido pelo leitor USB. É diferente do leitor da chave de acesso da nota fiscal.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import jsQR from 'jsqr';

type Detector = { detect: (img: CanvasImageSource) => Promise<{ rawValue: string }[]> };
let detectorQr: Detector | null | undefined;

/** BarcodeDetector do navegador, quando lê QR code (Android e alguns navegadores de computador). */
async function detectorNativoQr(): Promise<Detector | null> {
  if (detectorQr !== undefined) return detectorQr;
  detectorQr = null;
  const BD = (globalThis as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (!BD) return null;
  try {
    const formatos = (await BD.getSupportedFormats?.()) ?? [];
    if (formatos.includes('qr_code')) detectorQr = new BD({ formats: ['qr_code'] });
  } catch {
    detectorQr = null;
  }
  return detectorQr;
}

/** Lê o texto do QR code numa imagem (quadro da câmera ou foto). */
async function qrDaImagem(fonte: CanvasImageSource, largura: number, altura: number, tela: HTMLCanvasElement): Promise<string | null> {
  const det = await detectorNativoQr();
  if (det) {
    try {
      const r = await det.detect(fonte);
      if (r[0]?.rawValue) return r[0].rawValue;
    } catch {
      /* segue com o decodificador próprio */
    }
  }
  const escala = Math.min(1, 1280 / Math.max(largura, altura));
  const w = Math.max(1, Math.round(largura * escala));
  const h = Math.max(1, Math.round(altura * escala));
  tela.width = w;
  tela.height = h;
  const ctx = tela.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(fonte, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  return jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

export function LeitorEtiqueta({ titulo, aoLer, aoFechar, ocupado }: { titulo: string; aoLer: (texto: string) => void; aoFechar: () => void; ocupado?: boolean }) {
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const [camera, setCamera] = useState(true);
  const [situacao, setSituacao] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const tela = useRef<HTMLCanvasElement>(null);
  const foto = useRef<HTMLInputElement>(null);
  const lido = useRef(false);

  function usar(t: string) {
    if (lido.current) return;
    lido.current = true;
    setCamera(false);
    aoLer(t.trim());
    setTimeout(() => {
      lido.current = false;
    }, 1500);
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    if (!texto.trim()) return setErro('Leia a etiqueta ou digite o código impresso nela.');
    usar(texto);
  }

  // Câmera: lê quadros até achar um QR code.
  useEffect(() => {
    if (!camera) return;
    let parar = false;
    let fluxo: MediaStream | null = null;
    (async () => {
      setErro('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setErro('Este navegador não dá acesso à câmera. Use o leitor USB, digite o código ou envie uma foto da etiqueta.');
        setCamera(false);
        return;
      }
      try {
        fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch {
        setErro('Não consegui abrir a câmera. Confira a permissão do navegador para usar a câmera.');
        setCamera(false);
        return;
      }
      const v = video.current;
      if (!v || parar || !tela.current) return;
      v.srcObject = fluxo;
      await v.play().catch(() => {});
      setSituacao('Aponte para o QR code da etiqueta, ocupando boa parte da tela.');
      while (!parar) {
        if (v.videoWidth && tela.current) {
          const t = await qrDaImagem(v, v.videoWidth, v.videoHeight, tela.current);
          if (t && !parar) {
            usar(t);
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    })();
    return () => {
      parar = true;
      fluxo?.getTracks().forEach((t) => t.stop());
    };
  }, [camera]);

  async function lerFoto(arquivo: File | undefined) {
    if (!arquivo || !tela.current) return;
    setErro('');
    setSituacao('Procurando o QR code na foto…');
    let t: string | null = null;
    try {
      const bmp = await createImageBitmap(arquivo);
      t = await qrDaImagem(bmp, bmp.width, bmp.height, tela.current);
      bmp.close();
    } catch {
      t = null;
    }
    setSituacao('');
    if (foto.current) foto.current.value = '';
    if (t) usar(t);
    else setErro('Não achei o QR code na foto. Tire outra mais de perto, com a etiqueta reta e bem iluminada, ou digite o código.');
  }

  return (
    <div className="card leitor-codigo">
      <div className="cabecalho" style={{ marginBottom: 8 }}>
        <h2>{titulo}</h2>
        <button className="btn btn-link" type="button" onClick={aoFechar}>Fechar</button>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>
        Aponte a câmera para o QR code da etiqueta do Agrega, envie uma foto dela ou passe o leitor USB no campo abaixo.
      </p>
      <form className="form" onSubmit={enviar}>
        <div className="campo">
          <label htmlFor="le-codigo">Código da etiqueta</label>
          <input id="le-codigo" className="mono" autoComplete="off" placeholder="Passe o leitor USB ou digite o código" value={texto} onChange={(e) => setTexto(e.target.value)} />
        </div>
        {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
        <div className="acoes">
          <button className="btn btn-primario" type="submit" disabled={ocupado || !texto.trim()}>Usar este código</button>
          <button className="btn btn-secundario" type="button" onClick={() => setCamera(!camera)}>{camera ? 'Parar a câmera' : 'Usar a câmera'}</button>
          <input ref={foto} type="file" accept="image/*" capture="environment" hidden onChange={(e) => lerFoto(e.target.files?.[0])} />
          <button className="btn btn-secundario" type="button" onClick={() => foto.current?.click()}>Ler de uma foto</button>
        </div>
      </form>
      {camera && (
        <div className="camera-codigo">
          <video ref={video} playsInline muted aria-label="Imagem da câmera" />
          <span className="mira" aria-hidden="true" />
        </div>
      )}
      <canvas ref={tela} hidden />
      {situacao && (camera || situacao.startsWith('Procurando')) && <p className="small muted" role="status">{situacao}</p>}
    </div>
  );
}
