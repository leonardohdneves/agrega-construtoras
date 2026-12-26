import { api } from './api';

/** Sinais de que há alguém usando a tela. Consultas automáticas e a tela só aberta não contam. */
const SINAIS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
const INTERVALO = 60_000;

/** Avisa o servidor que o acesso está em uso: ao toque, à tecla, ao clique e à rolagem, no máximo uma vez por minuto. Devolve como parar. */
export function acompanharUso(): () => void {
  let ultimo = 0;
  const avisar = () => {
    if (Date.now() - ultimo < INTERVALO) return;
    ultimo = Date.now();
    api('/auth/atividade', { metodo: 'POST' }).catch(() => {});
  };
  for (const s of SINAIS) window.addEventListener(s, avisar, { capture: true, passive: true });
  return () => {
    for (const s of SINAIS) window.removeEventListener(s, avisar, { capture: true });
  };
}
