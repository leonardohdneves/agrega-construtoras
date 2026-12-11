import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Empresa, type Usuario } from './api';
import { desbloquearComChaveDeAcesso, entrarComChaveDeAcesso } from './componentes/chaveAcesso';

export type EstadoAparelho = { cadastrado: boolean; bloqueado: boolean };
const SEM_APARELHO: EstadoAparelho = { cadastrado: false, bloqueado: false };

type Sessao = {
  carregando: boolean;
  usuario: Usuario | null;
  empresa: Empresa | null;
  entrar: (email: string, senha: string) => Promise<void>;
  entrarComChave: () => Promise<void>;
  sair: () => Promise<void>;
  recarregar: () => Promise<void>;
  aparelho: EstadoAparelho;
  desbloquear: () => Promise<void>;
};

const Contexto = createContext<Sessao | null>(null);

export function ProvedorSessao({ children }: { children: ReactNode }) {
  const [carregando, setCarregando] = useState(true);
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [empresa, setEmpresa] = useState<Empresa | null>(null);
  const [aparelho, setAparelho] = useState<EstadoAparelho>(SEM_APARELHO);

  const recarregar = useCallback(async () => {
    try {
      const r = await api<{ usuario: Usuario; empresa: Empresa | null; aparelho?: EstadoAparelho }>('/auth/eu');
      setUsuario(r.usuario);
      setEmpresa(r.empresa);
      setAparelho(r.aparelho ?? SEM_APARELHO);
    } catch {
      setUsuario(null);
      setEmpresa(null);
      setAparelho(SEM_APARELHO);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  // Qualquer chamada recusada pelo aparelho bloqueado faz a tela de desbloqueio aparecer.
  useEffect(() => {
    const aoBloquear = () => void recarregar();
    window.addEventListener('agrega:aparelho-bloqueado', aoBloquear);
    return () => window.removeEventListener('agrega:aparelho-bloqueado', aoBloquear);
  }, [recarregar]);

  const desbloquear = useCallback(async () => {
    await desbloquearComChaveDeAcesso();
    await recarregar();
  }, [recarregar]);

  const entrar = useCallback(
    async (email: string, senha: string) => {
      await api('/auth/entrar', { corpo: { email, senha } });
      await recarregar();
    },
    [recarregar],
  );

  const entrarComChave = useCallback(async () => {
    await entrarComChaveDeAcesso();
    await recarregar();
  }, [recarregar]);

  const sair = useCallback(async () => {
    await api('/auth/sair', { metodo: 'POST' }).catch(() => {});
    setUsuario(null);
    setEmpresa(null);
    setAparelho(SEM_APARELHO);
  }, []);

  return (
    <Contexto.Provider value={{ carregando, usuario, empresa, entrar, entrarComChave, sair, recarregar, aparelho, desbloquear }}>{children}</Contexto.Provider>
  );
}

export function useSessao(): Sessao {
  const s = useContext(Contexto);
  if (!s) throw new Error('useSessao fora do ProvedorSessao');
  return s;
}
