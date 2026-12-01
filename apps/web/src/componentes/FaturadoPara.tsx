// "Faturado para": em nome de qual CNPJ do grupo a nota ou despesa saiu, e as perguntas quando não confere com a obra.
import { useEffect, useState } from 'react';
import { api, ErroApi, formatarCnpj } from '../api';

type Opcao = { documento: string; razaoSocial: string };

export function SelectFaturado({ id, valor, aoMudar, disabled }: { id: string; valor: string; aoMudar: (documento: string) => void; disabled?: boolean }) {
  const [opcoes, setOpcoes] = useState<Opcao[]>([]);
  useEffect(() => {
    Promise.all([
      api<{ empresa: { razaoSocial: string; cnpj: string | null } }>('/empresa'),
      api<{ empresas: { razaoSocial: string; cnpj: string; ativo: boolean }[] }>('/empresa/grupo'),
    ])
      .then(([p, g]) =>
        setOpcoes(
          [p.empresa, ...g.empresas.filter((e) => e.ativo)]
            .map((e) => ({ documento: (e.cnpj ?? '').replace(/\D/g, ''), razaoSocial: e.razaoSocial }))
            .filter((e) => e.documento),
        ),
      )
      .catch(() => setOpcoes([]));
  }, []);
  const doGrupo = opcoes.some((o) => o.documento === valor);
  return (
    <select id={id} value={valor} disabled={disabled} onChange={(e) => aoMudar(e.target.value)}>
      <option value="">Não informado</option>
      {valor && !doGrupo && <option value={valor}>{valor.length === 14 ? formatarCnpj(valor) : valor} (fora do grupo)</option>}
      {opcoes.map((o) => (
        <option key={o.documento} value={o.documento}>{o.razaoSocial} · {formatarCnpj(o.documento)}</option>
      ))}
    </select>
  );
}

type Resposta = { confirmarFaturamento?: boolean; faturamentoJustificativa?: string };

/** Envia; se o servidor pedir confirmação ou justificativa do faturamento, pergunta e envia de novo. */
export async function comFaturamento<T>(enviar: (extra: Resposta) => Promise<T>): Promise<T> {
  const extra: Resposta = {};
  for (;;) {
    try {
      return await enviar(extra);
    } catch (e) {
      const tipo = e instanceof ErroApi ? e.dados.faturamento : undefined;
      if (tipo === 'outra_empresa' && !extra.confirmarFaturamento && window.confirm((e as Error).message)) extra.confirmarFaturamento = true;
      else if (tipo === 'fora_do_grupo' && !extra.faturamentoJustificativa) {
        const texto = window.prompt(`${(e as Error).message}\n\nJustificativa (mínimo 5 letras):`)?.trim();
        if (!texto || texto.length < 5) throw e;
        extra.faturamentoJustificativa = texto.slice(0, 300);
      } else throw e;
    }
  }
}
