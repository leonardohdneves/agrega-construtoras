// Importação de laudo por IA: o arquivo (PDF, foto, Word, ODT, HTML ou texto) é lido no servidor e os campos do tipo de
// laudo voltam preenchidos para conferência. Nada é gravado aqui: quem usa decide o que fazer com os dados.
import { useState } from 'react';
import { api } from '../api';
import { ARQUIVO_BASE64 } from './AnexosLaudo';

export type TipoLaudo = 'glp' | 'avaliacao' | 'patologia' | 'estrutural';
export type DadosLidos = Record<string, unknown>;

const FORMATOS = '.pdf,.jpg,.jpeg,.png,.webp,.docx,.odt,.html,.htm,.txt,application/pdf,image/jpeg,image/png,image/webp';
const LIMITE = 10 * 1024 * 1024;
export const TEXTO_FORMATOS = 'PDF, foto, Word (.docx), ODT, HTML ou texto, até 10 MB';

export async function lerArquivoLaudo(tipo: TipoLaudo, arquivo: File): Promise<DadosLidos> {
  if (arquivo.size > LIMITE) throw new Error('Arquivo grande demais (máximo 10 MB).');
  const base64 = await ARQUIVO_BASE64(arquivo);
  const r = await api<{ dados: DadosLidos }>('/laudos/importar', { metodo: 'POST', corpo: { arquivo: base64, nome: arquivo.name, tipo } });
  return r.dados;
}

/** Botão que escolhe o arquivo, lê pela IA e entrega os dados. Mostra o estado e o erro ao lado. */
export function BotaoImportarLaudo({ tipo, rotulo, primario, onLido }: { tipo: TipoLaudo; rotulo: string; primario?: boolean; onLido: (dados: DadosLidos, arquivo: File) => Promise<void> | void }) {
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState('');
  async function escolher(arquivo: File | undefined) {
    if (!arquivo) return;
    setLendo(true);
    setErro('');
    try {
      const dados = await lerArquivoLaudo(tipo, arquivo);
      await onLido(dados, arquivo);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setLendo(false);
    }
  }
  return (
    <>
      <label className={`btn ${primario ? 'btn-primario' : 'btn-secundario'}`} style={{ cursor: lendo ? 'progress' : 'pointer', alignSelf: 'flex-start' }}>
        {lendo ? 'Lendo o arquivo… pode levar um minuto' : rotulo}
        <input type="file" accept={FORMATOS} hidden disabled={lendo} onChange={(e) => { const a = e.target.files?.[0]; e.target.value = ''; escolher(a); }} />
      </label>
      {erro && <div className="alerta alerta-erro" role="alert" style={{ marginTop: 8 }}>{erro}</div>}
    </>
  );
}

/** Cartão dentro do laudo: lê um arquivo e preenche os campos do laudo aberto (o engenheiro confere antes de salvar). */
export function CartaoImportarLaudo({ tipo, onPreencher }: { tipo: TipoLaudo; onPreencher: (dados: DadosLidos) => void }) {
  const [aviso, setAviso] = useState('');
  return (
    <div className="card nao-imprimir">
      <h2>Importar de um laudo existente</h2>
      <p className="small muted">Envie um laudo pronto ({TEXTO_FORMATOS}). A IA preenche os campos deste laudo com o que encontrar; a impressão sai no padrão da proposta. Os campos lidos substituem os atuais, e nada é salvo até você conferir e clicar em Salvar.</p>
      <BotaoImportarLaudo
        tipo={tipo}
        rotulo="Escolher arquivo"
        onLido={(dados) => {
          onPreencher(dados);
          const n = Object.keys(dados).length;
          setAviso(`${n} ${n === 1 ? 'campo preenchido' : 'campos preenchidos'}. Confira antes de salvar.`);
        }}
      />
      {aviso && <div className="alerta alerta-ok" role="status" style={{ marginTop: 8 }}>{aviso}</div>}
    </div>
  );
}
