// Regra única para escolher o nó da EAP numa apropriação: aparecem os nós do nível de apropriação da obra, com o
// caminho completo. Obra por etapa: etapas. Por subetapa: etapa › subetapa. Por tarefa: etapa › subetapa › tarefa.
export type NoEapOpcao = { id: string; codigo: string; descricao: string; nivel?: string; paiId?: string | null };

export function opcoesEap(nos: NoEapOpcao[], nivelApropriacao: string | null | undefined): { id: string; rotulo: string }[] {
  const porId = new Map(nos.map((n) => [n.id, n]));
  const caminho = (n: NoEapOpcao) => {
    const partes: string[] = [];
    for (let atual: NoEapOpcao | undefined = n; atual && partes.length < 6; atual = atual.paiId ? porId.get(atual.paiId) : undefined) {
      partes.unshift(`${atual.codigo} ${atual.descricao}`);
    }
    return partes.join(' › ');
  };
  // Obra que apropria no nível da obra (ou sem nó no nível): mostra todos, para não deixar o campo sem opção.
  const doNivel = nos.filter((n) => n.nivel === nivelApropriacao);
  return (doNivel.length ? doNivel : nos).map((n) => ({ id: n.id, rotulo: caminho(n) }));
}
