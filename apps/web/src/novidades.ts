// Tela de novidades após o login: notícias cadastradas no Agrega Hub, intercaladas com os produtos Agrega e o blog.
// O script é uma cópia servida daqui (public/novidades.js), porque a política de conteúdo só aceita script próprio.
// Os dados e as imagens vêm do Hub (liberado em connect-src e img-src).
const HUB = (import.meta.env.VITE_HUB_URL as string | undefined) ?? 'https://hub.agregaerp.com.br';

type Opcoes = { org?: string; admin?: boolean; nome?: string; usuario?: string; pular?: boolean };
type Api = {
  iniciar: (o: Record<string, unknown>) => Promise<boolean>;
  abrir: (o: Record<string, unknown>) => Promise<boolean>;
  ajuda: (el: HTMLAnchorElement, o: Record<string, unknown>) => Promise<string>;
};
declare global {
  interface Window {
    AgregaNovidades?: Api;
  }
}

let carregando: Promise<Api | null> | null = null;
function carregar(): Promise<Api | null> {
  if (window.AgregaNovidades) return Promise.resolve(window.AgregaNovidades);
  carregando ??= new Promise((ok) => {
    const s = document.createElement('script');
    s.src = '/novidades.js';
    s.async = true;
    s.onload = () => ok(window.AgregaNovidades ?? null);
    s.onerror = () => {
      carregando = null;
      ok(null);
    };
    document.head.appendChild(s);
  });
  return carregando;
}

/** Mostra a tela, uma vez por acesso, se houver notícia que o usuário ainda não dispensou. */
export async function iniciarNovidades(o: Opcoes) {
  const a = await carregar();
  await a?.iniciar({ app: 'erp', base: HUB, ...o }).catch(() => false);
}

/** Reabre a tela (botão Novidades). */
export async function abrirNovidades(o: Opcoes) {
  const a = await carregar();
  await a?.abrir({ app: 'erp', base: HUB, ...o }).catch(() => false);
}

/** Botão "Ajuda em vídeo": o link da playlist vem do cadastro no Agrega Conta (via Hub); sem link, o botão fica escondido. */
export async function iniciarAjuda(el: HTMLAnchorElement | null) {
  if (!el) return;
  const a = await carregar();
  await a?.ajuda(el, { app: 'erp', base: HUB }).catch(() => '');
}
