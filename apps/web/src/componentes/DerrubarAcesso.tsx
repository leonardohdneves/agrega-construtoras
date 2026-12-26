import { ErroApi } from '../api';

/** A entrada foi barrada porque o login está em uso em outro aparelho? */
export const loginEmUso = (e: unknown) => e instanceof ErroApi && e.dados.codigo === 'login_em_uso';

/** Aparece junto da mensagem de login em uso: refaz a entrada, com a mesma credencial, encerrando o outro acesso. */
export function BotaoDerrubar({ aoTocar, desabilitado }: { aoTocar: () => void; desabilitado: boolean }) {
  return (
    <button className="btn btn-secundario btn-bloco" type="button" onClick={aoTocar} disabled={desabilitado}>
      Derrubar o outro acesso e entrar
    </button>
  );
}
