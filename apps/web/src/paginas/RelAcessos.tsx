import { useEffect, useState } from 'react';
import { api, formatarDataHora } from '../api';
import type { Periodo } from '../componentes/Periodo';
import { TabelaRelatorio } from '../componentes/Relatorio';

type Motivo = 'saiu' | 'sem_uso' | 'novo_login' | 'administrador' | 'senha_nova' | 'desativado' | 'derrubado' | 'teste_desligado';
type ComoEntrou = 'senha' | 'biometria' | 'convite' | 'agrega_conta' | 'suporte';
type Resp = {
  acessos: { id: string; usuario: string; aparelho: string | null; comoEntrou: ComoEntrou; abertoEm: string; ultimoUso: string; encerradoEm: string | null; motivo: Motivo | null; encerradoPor: string | null }[];
  barrados: { id: string; usuario: string; aparelho: string | null; aparelhoEmUso: string | null; comoEntrou: ComoEntrou; dataHora: string }[];
  usuarios: { id: string; nome: string }[];
};

const COMO: Record<ComoEntrou, string> = { senha: 'Senha', biometria: 'Biometria', convite: 'Convite', agrega_conta: 'Agrega Conta', suporte: 'Suporte Agrega' };
const FIM: Record<Motivo, string> = {
  saiu: 'Saiu',
  teste_desligado: 'Ambiente de teste desligado',
  sem_uso: 'Sem uso: o login entrou em outro aparelho',
  novo_login: 'Novo login no mesmo navegador',
  administrador: 'Encerrado pelo administrador',
  senha_nova: 'Senha trocada',
  desativado: 'Usuário desativado',
  derrubado: 'Derrubado ao entrar em outro aparelho',
};
const NAO_IDENTIFICADO = 'Não identificado';

/** Relatório "Acessos": quem entrou, de qual aparelho, quando e como terminou, e as tentativas barradas por login em uso. */
export function RelAcessos({ periodo }: { periodo: Periodo }) {
  const [usuario, setUsuario] = useState('');
  const [r, setR] = useState<Resp | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    setErro('');
    api<Resp>(`/rel/configuracoes/acessos?de=${periodo.de}&ate=${periodo.ate}${usuario ? `&usuario=${usuario}` : ''}`)
      .then((d) => vivo && setR(d))
      .catch((e) => vivo && setErro((e as Error).message));
    return () => {
      vivo = false;
    };
  }, [periodo.de, periodo.ate, usuario]);

  if (erro) return <div className="alerta alerta-erro" role="alert">{erro}</div>;
  if (!r) return <p className="muted">Carregando…</p>;
  const sufixo = `${periodo.de}_${periodo.ate}`;
  return (
    <>
      <div className="campo nao-imprimir" style={{ maxWidth: 320 }}>
        <label htmlFor="ra-usuario">Usuário</label>
        <select id="ra-usuario" value={usuario} onChange={(e) => setUsuario(e.target.value)}>
          <option value="">Todos</option>
          {r.usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </select>
      </div>
      <TabelaRelatorio
        titulo="Acessos"
        descricao="Cada login tem um acesso aberto por vez. Os 1.000 mais recentes do período."
        arquivo={`acessos_${sufixo}`}
        limite={60}
        linhas={r.acessos}
        colunas={[
          { titulo: 'Usuário', valor: (x) => x.usuario },
          { titulo: 'Aparelho', valor: (x) => x.aparelho ?? NAO_IDENTIFICADO },
          { titulo: 'Entrada', valor: (x) => formatarDataHora(x.abertoEm) },
          { titulo: 'Como entrou', valor: (x) => COMO[x.comoEntrou] },
          { titulo: 'Último uso', valor: (x) => formatarDataHora(x.ultimoUso) },
          { titulo: 'Saída', valor: (x) => (x.encerradoEm ? formatarDataHora(x.encerradoEm) : null) },
          { titulo: 'Como terminou', valor: (x) => (x.motivo ? FIM[x.motivo] : 'Ainda aberto'), destaque: (x) => (x.motivo ? undefined : 'ok') },
          { titulo: 'Quem encerrou', valor: (x) => x.encerradoPor },
        ]}
      />
      <TabelaRelatorio
        titulo="Tentativas barradas"
        descricao="Entradas com a senha ou a biometria certa, recusadas porque o login estava em uso em outro aparelho."
        arquivo={`tentativas-barradas_${sufixo}`}
        vazio="Nenhuma tentativa barrada no período."
        limite={60}
        linhas={r.barrados}
        colunas={[
          { titulo: 'Data e hora', valor: (x) => formatarDataHora(x.dataHora) },
          { titulo: 'Usuário', valor: (x) => x.usuario },
          { titulo: 'Aparelho barrado', valor: (x) => x.aparelho ?? NAO_IDENTIFICADO },
          { titulo: 'Como tentou entrar', valor: (x) => COMO[x.comoEntrou] },
          { titulo: 'Aparelho em uso', valor: (x) => x.aparelhoEmUso ?? NAO_IDENTIFICADO },
        ]}
      />
    </>
  );
}
