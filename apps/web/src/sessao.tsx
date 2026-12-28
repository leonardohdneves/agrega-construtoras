import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ErroApi, type Empresa, type Usuario } from './api';
import { entrarComChaveDeAcesso, marcarEntrouComSenha } from './componentes/chaveAcesso';
import { esquecerNovidadesVistas } from './novidades';
import { acompanharUso } from './atividade';

/** Motivos que a tela de entrada explica. Sair e entrar de novo no mesmo navegador não precisam de aviso. */
const MOTIVOS_COM_AVISO = ['sem_uso', 'derrubado', 'administrador', 'senha_nova', 'teste_desligado'];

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
  /** Dentro do ambiente de teste do Agrega. `podeSair`: é o administrador do sistema (o convidado não sai por ali). */
  ambienteTeste: { podeSair: boolean } | null;
  /** Por que o acesso foi encerrado, para a tela de entrada mostrar. */
  avisoEncerrado: string;
  /** `derrubar`: encerra o acesso aberto em outro aparelho (botão que aparece quando o login está em uso). */
  entrar: (email: string, senha: string, derrubar?: boolean) => Promise<void>;
  entrarComChave: (derrubar?: boolean) => Promise<void>;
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
  const [ambienteTeste, setAmbienteTeste] = useState<Sessao['ambienteTeste']>(null);
  const [avisoEncerrado, setAvisoEncerrado] = useState('');

  const recarregar = useCallback(async () => {
    try {
      const r = await api<{ usuario: Usuario; empresa: Empresa | null; cobranca?: Cobranca | null; termosPendente?: boolean; ambienteTeste?: Sessao['ambienteTeste'] }>('/auth/eu');
      setUsuario(r.usuario);
      setEmpresa(r.empresa);
      setCobranca(r.cobranca ?? null);
      setTermosPendente(!!r.termosPendente);
      setAmbienteTeste(r.ambienteTeste ?? null);
      setAvisoEncerrado('');
    } catch (e) {
      if (e instanceof ErroApi && e.dados.codigo === 'acesso_encerrado') setAvisoEncerrado(MOTIVOS_COM_AVISO.includes(e.dados.motivo) ? e.message : '');
      // Sem sessão (saiu ou expirou): o próximo acesso volta a mostrar as novidades.
      esquecerNovidadesVistas();
      setUsuario(null);
      setEmpresa(null);
      setCobranca(null);
      setTermosPendente(false);
      setAmbienteTeste(null);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  // O servidor encerrou este acesso: confere a sessão, que ou já é outra (novo login neste navegador) ou volta para a entrada.
  useEffect(() => {
    window.addEventListener('agrega:acesso-encerrado', recarregar);
    return () => window.removeEventListener('agrega:acesso-encerrado', recarregar);
  }, [recarregar]);

  const logado = !!usuario;
  useEffect(() => (logado ? acompanharUso() : undefined), [logado]);

  const entrar = useCallback(
    async (email: string, senha: string, derrubar = false) => {
      await api('/auth/entrar', { corpo: { email, senha, derrubar: derrubar || undefined } });
      marcarEntrouComSenha();
      esquecerNovidadesVistas();
      await recarregar();
    },
    [recarregar],
  );

  const entrarComChave = useCallback(async (derrubar = false) => {
    await entrarComChaveDeAcesso(derrubar);
    esquecerNovidadesVistas();
    await recarregar();
  }, [recarregar]);

  const sair = useCallback(async () => {
    await api('/auth/sair', { metodo: 'POST' }).catch(() => {});
    esquecerNovidadesVistas();
    setAvisoEncerrado('');
    setUsuario(null);
    setEmpresa(null);
  }, []);

  return <Contexto.Provider value={{ carregando, usuario, empresa, cobranca, termosPendente, ambienteTeste, avisoEncerrado, entrar, entrarComChave, sair, recarregar }}>{children}</Contexto.Provider>;
}

export function useSessao(): Sessao {
  const s = useContext(Contexto);
  if (!s) throw new Error('useSessao fora do ProvedorSessao');
  return s;
}
