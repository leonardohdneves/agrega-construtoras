import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Empresa, type Usuario } from './api';
import { entrarComChaveDeAcesso, marcarEntrouComSenha } from './componentes/chaveAcesso';
import { esquecerNovidadesVistas } from './novidades';

export type Cobranca = {
  situacao: string;
  diasAtraso?: number;
  diasParaBloqueio?: number | null;
  linkPlanos?: string;
  regras: { podeEditar: boolean; faixa: 'amarela' | 'vermelha' | null; popupNoLogin: boolean; motivo?: string; diasRestantesTeste?: number | null };
  fatura?: { valorCentavos: number; vencimento: string; link: string } | null;
};

type Sessao = {
  carregando: boolean;
  usuario: Usuario | null;
  empresa: Empresa | null;
  cobranca: Cobranca | null;
  termosPendente: boolean;
  entrar: (email: string, senha: string) => Promise<void>;
  entrarComChave: () => Promise<void>;
  sair: () => Promise<void>;
  recarregar: () => Promise<void>;
};

const Contexto = createContext<Sessao | null>(null);

export function ProvedorSessao({ children }: { children: ReactNode }) {
  const [carregando, setCarregando] = useState(true);
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [empresa, setEmpresa] = useState<Empresa | null>(null);
  const [cobranca, setCobranca] = useState<Cobranca | null>(null);
  const [termosPendente, setTermosPendente] = useState(false);

  const recarregar = useCallback(async () => {
    try {
      const r = await api<{ usuario: Usuario; empresa: Empresa | null; cobranca?: Cobranca | null; termosPendente?: boolean }>('/auth/eu');
      setUsuario(r.usuario);
      setEmpresa(r.empresa);
      setCobranca(r.cobranca ?? null);
      setTermosPendente(!!r.termosPendente);
    } catch {
      // Sem sessão (saiu ou expirou): o próximo acesso volta a mostrar as novidades.
      esquecerNovidadesVistas();
      setUsuario(null);
      setEmpresa(null);
      setCobranca(null);
      setTermosPendente(false);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  const entrar = useCallback(
    async (email: string, senha: string) => {
      await api('/auth/entrar', { corpo: { email, senha } });
      marcarEntrouComSenha();
      esquecerNovidadesVistas();
      await recarregar();
    },
    [recarregar],
  );

  const entrarComChave = useCallback(async () => {
    await entrarComChaveDeAcesso();
    esquecerNovidadesVistas();
    await recarregar();
  }, [recarregar]);

  const sair = useCallback(async () => {
    await api('/auth/sair', { metodo: 'POST' }).catch(() => {});
    esquecerNovidadesVistas();
    setUsuario(null);
    setEmpresa(null);
  }, []);

  return <Contexto.Provider value={{ carregando, usuario, empresa, cobranca, termosPendente, entrar, entrarComChave, sair, recarregar }}>{children}</Contexto.Provider>;
}

export function useSessao(): Sessao {
  const s = useContext(Contexto);
  if (!s) throw new Error('useSessao fora do ProvedorSessao');
  return s;
}
