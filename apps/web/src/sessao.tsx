import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Empresa, type Usuario } from './api';
import { criarCredencial, obterAssercao } from './lib/webauthn';

export type EstadoAparelho = { cadastrado: boolean; bloqueado: boolean };

type Sessao = {
  carregando: boolean;
  usuario: Usuario | null;
  empresa: Empresa | null;
  aparelho: EstadoAparelho;
  entrar: (email: string, senha: string) => Promise<EstadoAparelho | null>;
  sair: () => Promise<void>;
  recarregar: () => Promise<EstadoAparelho | null>;
  desbloquear: () => Promise<void>;
  ativarAparelho: (nome?: string) => Promise<void>;
  desativarAparelho: () => Promise<void>;
};

const Contexto = createContext<Sessao | null>(null);
const SEM_APARELHO: EstadoAparelho = { cadastrado: false, bloqueado: false };

export function ProvedorSessao({ children }: { children: ReactNode }) {
  const [carregando, setCarregando] = useState(true);
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [empresa, setEmpresa] = useState<Empresa | null>(null);
  const [aparelho, setAparelho] = useState<EstadoAparelho>(SEM_APARELHO);

  const recarregar = useCallback(async (): Promise<EstadoAparelho | null> => {
    try {
      const r = await api<{ usuario: Usuario; empresa: Empresa | null; aparelho?: EstadoAparelho }>('/auth/eu');
      setUsuario(r.usuario);
      setEmpresa(r.empresa);
      const estado = r.aparelho ?? SEM_APARELHO;
      setAparelho(estado);
      return estado;
    } catch {
      setUsuario(null);
      setEmpresa(null);
      setAparelho(SEM_APARELHO);
      return null;
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  // Qualquer chamada recusada por aparelho bloqueado faz a tela de bloqueio aparecer.
  useEffect(() => {
    const aoBloquear = () => void recarregar();
    window.addEventListener('agrega:aparelho-bloqueado', aoBloquear);
    return () => window.removeEventListener('agrega:aparelho-bloqueado', aoBloquear);
  }, [recarregar]);

  const entrar = useCallback(
    async (email: string, senha: string) => {
      await api('/auth/entrar', { corpo: { email, senha } });
      return recarregar();
    },
    [recarregar],
  );

  const sair = useCallback(async () => {
    await api('/auth/sair', { metodo: 'POST' }).catch(() => {});
    setUsuario(null);
    setEmpresa(null);
    setAparelho(SEM_APARELHO);
  }, []);

  const desbloquear = useCallback(async () => {
    const opcoes = await api<Parameters<typeof obterAssercao>[0]>('/auth/aparelho/desbloqueio/opcoes', { metodo: 'POST' });
    const assercao = await obterAssercao(opcoes);
    await api('/auth/aparelho/desbloqueio', { corpo: assercao });
    await recarregar();
  }, [recarregar]);

  const ativarAparelho = useCallback(
    async (nome?: string) => {
      const opcoes = await api<Parameters<typeof criarCredencial>[0]>('/auth/aparelho/cadastro/opcoes', { metodo: 'POST' });
      const registro = await criarCredencial(opcoes);
      await api('/auth/aparelho/cadastro', { corpo: { nome: nome || undefined, resposta: registro.resposta } });
      await recarregar();
    },
    [recarregar],
  );

  const desativarAparelho = useCallback(async () => {
    await api('/auth/aparelho', { metodo: 'DELETE' });
    await recarregar();
  }, [recarregar]);

  return (
    <Contexto.Provider
      value={{ carregando, usuario, empresa, aparelho, entrar, sair, recarregar, desbloquear, ativarAparelho, desativarAparelho }}
    >
      {children}
    </Contexto.Provider>
  );
}

export function useSessao(): Sessao {
  const s = useContext(Contexto);
  if (!s) throw new Error('useSessao fora do ProvedorSessao');
  return s;
}
