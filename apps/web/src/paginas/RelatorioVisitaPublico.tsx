import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import { imprimirPagina } from '../componentes/Documento';
import { RelatorioVisitaArtigo, type EmpresaRelatorio } from './EngVisitas';

// Página pública: o cliente abre o link recebido por e-mail e vê o relatório da visita, com a opção de salvar em PDF.
type Dados = {
  empresa: EmpresaRelatorio;
  obra: { cliente?: string | null; codigo: string; nome: string; endereco: string | null; cidade: string | null; uf: string | null; responsavel: string | null; id?: string };
  visita: {
    numero: number; data: string; responsavel: string | null; observacoes: string | null;
    fotos: { id: string; legenda: string | null; ordem?: number }[];
    assinaturas: { papel: 'responsavel' | 'dono_obra'; nome: string; imagem: string; codigo: string; assinado_em: string }[];
  };
};

export function RelatorioVisitaPublico() {
  const { token } = useParams();
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    api<Dados>(`/relatorio-visita/${token}`).then(setDados).catch((e: Error) => setErro(e.message));
  }, [token]);

  if (erro) return <main className="pagina-publica"><div className="alerta alerta-erro" role="alert">{erro}</div></main>;
  if (!dados) return <main className="pagina-publica"><p className="muted">Carregando…</p></main>;
  return (
    <main className="pagina-publica" style={{ maxWidth: 900 }}>
      <div className="acoes nao-imprimir" style={{ justifyContent: 'flex-end', marginBottom: 12 }}>
        <button className="btn btn-primario" type="button" onClick={() => imprimirPagina({ orientacao: 'retrato', papel: 'A4' })}>Salvar em PDF / imprimir</button>
      </div>
      <RelatorioVisitaArtigo
        empresa={dados.empresa}
        visita={{ id: '', numero: dados.visita.numero, data: dados.visita.data, responsavel: dados.visita.responsavel, observacoes: dados.visita.observacoes, fotos: dados.visita.fotos.map((f, i) => ({ id: f.id, legenda: f.legenda, ordem: f.ordem ?? i })), assinaturas: dados.visita.assinaturas }}
        obra={{ cliente: dados.obra.cliente, id: '', codigo: dados.obra.codigo, nome: dados.obra.nome, endereco: dados.obra.endereco, cidade: dados.obra.cidade, uf: dados.obra.uf, responsavel: dados.obra.responsavel }}
        urlFoto={(fotoId) => `/api/relatorio-visita/${token}/fotos/${fotoId}`}
        urlLogo={`/api/relatorio-visita/${token}/logo`}
      />
    </main>
  );
}
