# API do Agrega ERP

> Gerado do código por `npm run docs -w apps/api`. Não edite à mão: mude a rota e gere de novo.
> A versão completa, com tipos e limites de cada campo, está em [`openapi.json`](./openapi.json).

## Como usar

- **Autenticação:** `POST /api/auth/entrar` com `{ email, senha }` devolve o cookie `agrega_sessao`, válido por 12 horas. Envie o cookie em todas as chamadas.
- **Erros:** sempre `{ "erro": "mensagem" }`. Validação (400) traz também `campos: [{ campo, mensagem }]`. Sem login: 401. Sem permissão: 403. Conflito de estado: 409.
- **Respostas:** JSON em envelope nomeado (`{ obras: [...] }`). Os formatos de resposta ainda não estão descritos neste documento.
- **Valores:** dinheiro em reais (número), datas `AAAA-MM-DD`, identificadores UUID.
- **Servidor MCP:** rotas que só o servidor MCP chama, identificando-se com o segredo compartilhado no cabeçalho `X-MCP-Secret` (`MCP_API_SECRET`).
- **Acesso:** a coluna mostra os perfis que passam pelo guarda no padrão de cada perfil. Engenheiro e mestre de obra só alcançam as obras atribuídas a eles.
- **O que faz:** vem do comentário acima da rota no código. Rota sem comentário fica em branco.
- **Corpo e consulta:** campos de primeiro nível; `*` marca os obrigatórios. Os parâmetros de consulta são lidos do código e saem todos como texto.

Total: 529 rotas, 20 públicas, 4 do legado da concreteira.

## Engenharia

167 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/eng/engenheiros` |  | Dono, Gestor, Orçamentista |  |  |
| `GET /api/eng/tabelas` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/tabelas` |  | Dono, Gestor, Orçamentista |  | `fonte`*, `nome`*, `uf`, `mesReferencia`, `desonerado`, `csv` |
| `POST /api/eng/tabelas/mapear-ia` |  | Dono, Gestor, Orçamentista |  | `amostra`*, `uf`, `desonerado` |
| `POST /api/eng/tabelas/converter` |  | Dono, Gestor, Orçamentista |  | `texto`*, `tipoUnico`*, `valoresTipo`*, `tabelaId` |
| `POST /api/eng/tabelas/{id}/importar` |  | Dono, Gestor, Orçamentista |  | `csv`* |
| `GET /api/eng/tabelas/{id}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/tabelas/{id}` |  | Dono, Gestor, Orçamentista |  | `nome`* |
| `GET /api/eng/tabelas/{id}/itens` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `tipo`, `busca` |  |
| `POST /api/eng/tabelas/{id}/itens` | Itens de tabela própria são editáveis; SINAPI é imutável (nova versão = nova importação). | Dono, Gestor, Orçamentista |  | `tipo`*, `codigo`, `descricao`*, `unidade`*, `grupo`, `preco`, `precoOrigem`, `unidadesCompra`, `componentes` |
| `GET /api/eng/tabelas/{id}/itens/{itemId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/tabelas/{id}/itens/{itemId}` |  | Dono, Gestor, Orçamentista |  | `descricao`, `unidade`, `grupo`, `preco`, `precoOrigem`, `unidadesCompra`, `componentes` |
| `DELETE /api/eng/tabelas/{id}/itens/{itemId}` |  | Dono, Gestor, Orçamentista |  |  |
| `POST /api/eng/tabelas/{id}/composicoes-leitura` |  | Dono, Gestor, Orçamentista |  | `obraId`, `arquivo`*, `nome` |
| `POST /api/eng/tabelas/{id}/itens/lote` |  | Dono, Gestor, Orçamentista |  | `itens`* |
| `POST /api/eng/tabelas/{id}/itens/{itemId}/preco-ultima-compra` |  | Dono, Gestor, Orçamentista |  |  |
| `GET /api/eng/obras` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra, Financeiro, Almoxarife |  |  |
| `POST /api/eng/obras` |  | Dono, Gestor, Orçamentista |  | `codigo`, `nome`, `endereco`, `cidade`, `uf`, `responsavel`, `contatoObraNome`, `contatoObraTelefone`, `referenciaEntrega`, `status`, `tipo`, `tipoCanteiro`, `formaExecucao`, `exigeMaterialInicio`, `materialMinimoPct`, `exigeAfericao`, `medeSoAferido`, `eapPadrao`, `dataInicio`, `dataPrevisao`, `nivelApropriacao`, `bdiModo`, `bdiPercentual`, `horasDia`, `empresaGrupoId`, `responsaveis`, `bdiParametros`, `contratoId` |
| `GET /api/eng/panorama` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/insumo-grupos` |  | Dono, Gestor, Orçamentista |  |  |
| `POST /api/eng/insumo-grupos` |  | Dono, Gestor, Orçamentista |  | `nome`*, `ordem` |
| `POST /api/eng/insumo-grupos/sugeridos` |  | Dono, Gestor, Orçamentista |  |  |
| `PUT /api/eng/insumo-grupos/{id}` |  | Dono, Gestor, Orçamentista |  | `nome`, `ordem` |
| `DELETE /api/eng/insumo-grupos/{id}` | Excluir o grupo não apaga insumos: eles ficam sem grupo ("Sem grupo"). | Dono, Gestor, Orçamentista |  |  |
| `PUT /api/eng/obras/{id}/insumos/grupo` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `itemIds`*, `grupoId`* |
| `GET /api/eng/servico-grupos` |  | Dono, Gestor, Orçamentista |  |  |
| `POST /api/eng/servico-grupos` |  | Dono, Gestor, Orçamentista |  | `nome`*, `ordem` |
| `POST /api/eng/servico-grupos/sugeridos` |  | Dono, Gestor, Orçamentista |  |  |
| `PUT /api/eng/servico-grupos/{id}` |  | Dono, Gestor, Orçamentista |  | `nome`, `ordem` |
| `DELETE /api/eng/servico-grupos/{id}` | Excluir o grupo não apaga serviços: eles ficam sem grupo ("Sem grupo"). | Dono, Gestor, Orçamentista |  |  |
| `PUT /api/eng/obras/{id}/servicos/grupo` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `itemIds`*, `grupoId`* |
| `POST /api/eng/obras/{id}/adotar-datas-planejamento` | Adota as datas do planejamento: início = primeira atividade; previsão = fim da última atividade. | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{id}` |  | Dono, Gestor, Orçamentista |  | `nome`, `endereco`, `cidade`, `uf`, `responsavel`, `contatoObraNome`, `contatoObraTelefone`, `referenciaEntrega`, `status`, `tipoCanteiro`, `formaExecucao`, `exigeMaterialInicio`, `materialMinimoPct`, `exigeAfericao`, `medeSoAferido`, `dataInicio`, `dataPrevisao`, `nivelApropriacao`, `bdiModo`, `bdiPercentual`, `horasDia`, `empresaGrupoId`, `responsaveis`, `bdiParametros` |
| `GET /api/eng/obras/{id}/itens` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra, Financeiro, Almoxarife | `tipo`, `busca` |  |
| `GET /api/eng/obras/{id}/itens/{itemId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PATCH /api/eng/obras/{id}/itens/{itemId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `descricao`, `unidade`, `preco`, `unidadesCompra`, `grupoInsumoId` |
| `DELETE /api/eng/obras/{id}/itens/{itemId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `POST /api/eng/obras/{id}/orcamento-importacao/previa` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `tabelaId`*, `linhas`* |
| `POST /api/eng/obras/{id}/importar` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `tabelaId`*, `composicaoIds`, `insumoIds`, `grupoInsumoId` |
| `PUT /api/eng/obras/{id}/itens/{itemId}/composicao` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `componentes`* |
| `POST /api/eng/obras/{id}/servicos/salvar` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `modo`*, `itemId`*, `tabelaId`*, `codigo`, `descricao`*, `unidade`*, `componentes`* |
| `GET /api/eng/obras/{id}/eap` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra, Financeiro, Almoxarife |  |  |
| `GET /api/eng/obras/{id}/canteiro/vertical/pavimentos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/canteiro/vertical/pavimentos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `nome`*, `ordem` |
| `DELETE /api/eng/obras/{id}/canteiro/vertical/pavimentos/{pid}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `PUT /api/eng/obras/{id}/canteiro/vertical/pavimentos/{pid}/ciclo` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `etapas`* |
| `GET /api/eng/obras/{id}/canteiro/vertical/agenda` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `inicio`, `fim` |  |
| `POST /api/eng/obras/{id}/canteiro/vertical/agenda` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `pavimentoId`*, `equipamento`*, `data`*, `inicio`*, `fim`*, `descricao` |
| `DELETE /api/eng/obras/{id}/canteiro/vertical/agenda/{aid}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/canteiro/vertical/concretagens` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `pavimentoId` |  |
| `POST /api/eng/obras/{id}/canteiro/vertical/concretagens` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `pavimentoId`*, `data`*, `volumeM3`*, `fck`, `nota` |
| `DELETE /api/eng/obras/{id}/canteiro/vertical/concretagens/{cid}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/canteiro/centrais/{tipo}/kanban` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PATCH /api/eng/obras/{id}/canteiro/centrais/{tipo}/frentes/{fid}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `prioridade`, `ordem` |
| `PUT /api/eng/obras/{id}/canteiro/centrais/{tipo}/kanban/ordem` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `frentes`* |
| `POST /api/eng/obras/{id}/canteiro/centrais/{tipo}/frentes/{fid}/os` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `equipe`, `quantidade`, `unidade`, `prazo`, `justificativa`, `contratoItemId` |
| `PATCH /api/eng/obras/{id}/canteiro/centrais/{tipo}/os/{oid}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `status`, `confirmarPredecessoras`, `equipe`, `quantidade`, `unidade`, `prazo`, `justificativa` |
| `GET /api/eng/obras/{id}/canteiro/os-eap` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/obras/{id}/canteiro/centrais/{tipo}/frentes/{fid}/contratos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{id}/canteiro/destinos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `destinos`* |
| `POST /api/eng/obras/{id}/canteiro/destinos/sugerir-ia` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/canteiro/relatorio-os` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/campo/os` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/campo/os/{oid}/iniciar` |  | Dono, Gestor, Engenheiro de obra, Mestre de obra |  | `confirmarPredecessoras` |
| `POST /api/eng/obras/{id}/campo/os/{oid}/aferir` |  | Dono, Gestor, Engenheiro de obra, Mestre de obra |  | `quantidade`, `concluir` |
| `POST /api/eng/obras/{id}/campo/os/{oid}/devolver` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  | `motivo`* |
| `POST /api/eng/obras/{id}/campo/os/{oid}/liberar-material` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `justificativa`* |
| `GET /api/eng/canteiro/panorama` |  | Dono, Gestor, Orçamentista |  |  |
| `GET /api/eng/obras/{id}/canteiro/analise` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/canteiro/analise/ia` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/canteiro` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/obras/{id}/canteiro/centrais/{tipo}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{id}/canteiro/centrais/{tipo}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `periodicidadeDias`, `servicos` |
| `POST /api/eng/obras/{id}/canteiro/centrais/{tipo}/boletins` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `inicio`, `fim` |
| `GET /api/eng/obras/{id}/canteiro/boletins/{bId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `DELETE /api/eng/obras/{id}/canteiro/boletins/{bId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/planejamento` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/planejamento` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `descricao`*, `eapNoId`, `inicio`*, `duracaoDias`*, `predecessoraId` |
| `PUT /api/eng/obras/{id}/planejamento/{atId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `descricao`, `eapNoId`, `inicio`, `duracaoDias`, `predecessoraId` |
| `DELETE /api/eng/obras/{id}/planejamento/{atId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `POST /api/eng/obras/{id}/planejamento/gerar-da-eap` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/relatorios-planejamento/gantt` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `granularidade` |  |
| `GET /api/eng/obras/{id}/relatorios-planejamento/equipes` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `granularidade` |  |
| `GET /api/eng/obras/{id}/relatorios-planejamento/calendario` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `granularidade` |  |
| `GET /api/eng/obras/{id}/relatorios-planejamento/compras` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `classe` |  |
| `GET /api/eng/obras/{id}/acompanhamento/planilha` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/acompanhamento/medicoes` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `data`*, `descricao`, `itens`*, `substituir` |
| `GET /api/eng/obras/{id}/acompanhamento/medicoes/{medId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `DELETE /api/eng/obras/{id}/acompanhamento/medicoes/{medId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/relatorios-gerenciais/curva-s` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/obras/{id}/acompanhamento/relatorio` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/obras/{id}/relatorios-gerenciais/previsto-realizado` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `data` |  |
| `GET /api/eng/obras/{id}/producao-equipe` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `mes` |  |
| `GET /api/eng/obras/{id}/equipes-servicos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{id}/equipes-servicos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `eapNoId`*, `colaboradorId`*, `precoUnitario`* |
| `DELETE /api/eng/obras/{id}/equipes-servicos/{noId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/necessidades` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/necessidades` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `itemId`*, `eapNoId`, `quantidade`*, `dataNecessaria`, `observacao` |
| `PUT /api/eng/obras/{id}/necessidades/{necId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `eapNoId`, `quantidade`, `dataNecessaria`, `observacao`, `status` |
| `DELETE /api/eng/obras/{id}/necessidades/{necId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/relatorio-custos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/obras/{id}/orcamento` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/obras/{id}/planilha` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/planilha` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `nivel`*, `paiId`, `descricao`, `itemId`, `quantidade` |
| `POST /api/eng/obras/{id}/leitura-html` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `arquivo`*, `nome` |
| `POST /api/eng/obras/{id}/leitura-ifc` | 60 MB de IFC (modelo de estrutura com ligações passa de 40 MB); o corpo vai em base64, um terço maior. | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `arquivo`*, `nome` |
| `POST /api/eng/ifc/geometria` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  | `arquivo`* |
| `GET /api/eng/obras/{id}/modelo-3d` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{id}/modelo-3d` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `arquivo`*, `nome`* |
| `DELETE /api/eng/obras/{id}/modelo-3d` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/modelo-3d/arquivo` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/leitura-projeto` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `arquivo`*, `nome` |
| `PUT /api/eng/obras/{id}/planilha/{noId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `descricao`, `nivel`, `paiId`, `itemId`, `quantidade` |
| `DELETE /api/eng/obras/{id}/planilha/{noId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `POST /api/eng/obras/{id}/planilha/{noId}/mover` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `direcao`* |
| `POST /api/eng/obras/{id}/planilha/colar` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `ids`*, `antesDeId`* |
| `POST /api/eng/obras/{id}/planilha/excluir-lote` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `ids`* |
| `GET /api/eng/obras/{id}/planilha-indireta` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/planilha-indireta` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `nivel`*, `paiId`, `descricao`, `itemId`, `quantidade` |
| `GET /api/eng/obras/{id}/relatorio-indireto` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{id}/planilha-indireta/{noId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `descricao`, `nivel`, `paiId`, `itemId`, `quantidade` |
| `DELETE /api/eng/obras/{id}/planilha-indireta/{noId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `POST /api/eng/obras/{id}/planilha-indireta/{noId}/mover` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `direcao`* |
| `POST /api/eng/obras/{id}/planilha-indireta/colar` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `ids`*, `antesDeId`* |
| `POST /api/eng/obras/{id}/planilha-indireta/excluir-lote` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `ids`* |
| `GET /api/eng/obras/{id}/composicao` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{id}/composicao` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `administracao`*, `imprevistos`*, `cdi`*, `lucro`*, `impostos`* |
| `GET /api/eng/obras/{id}/relatorio-abc` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `tipo` |  |
| `GET /api/eng/obras/{id}/relatorio-orcamento` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `tipo` |  |
| `GET /api/eng/obras/{id}/versoes` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{id}/versoes` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `nome`*, `observacao` |
| `DELETE /api/eng/obras/{id}/versoes/{versaoId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/comparacao` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra | `a`, `b` |  |
| `GET /api/eng/obras/{obraId}/rdos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{obraId}/rdos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `data`* |
| `GET /api/eng/obras/{obraId}/rdos/{id}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{obraId}/rdos/{id}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `data`*, `climaManha`*, `climaTarde`*, `climaNoite`*, `responsavel`*, `observacoes`*, `maoDeObra`*, `equipamentos`*, `atividades`*, `ocorrencias`* |
| `DELETE /api/eng/obras/{obraId}/rdos/{id}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `POST /api/eng/obras/{obraId}/rdos/{id}/fotos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `imagem`*, `tipo`*, `legenda` |
| `GET /api/eng/obras/{obraId}/rdos/{id}/fotos/{fotoId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{obraId}/rdos/{id}/fotos/{fotoId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `legenda` |
| `DELETE /api/eng/obras/{obraId}/rdos/{id}/fotos/{fotoId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/unidades` |  | Administrador do sistema, Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `POST /api/eng/unidades` |  | Dono, Gestor, Orçamentista |  | `sigla`*, `nome`, `apelidos`, `ativo` |
| `PUT /api/eng/unidades/{id}` |  | Dono, Gestor, Orçamentista |  | `sigla`*, `nome`, `apelidos`, `ativo` |
| `DELETE /api/eng/unidades/{id}` |  | Dono, Gestor, Orçamentista |  |  |
| `GET /api/eng/meu-resumo` |  | Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/acompanhamento/obras` | Obras de acompanhamento que o usuário enxerga (engenheiro de obra: só as atribuídas a ele). | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `GET /api/eng/obras/{obraId}/visitas` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{obraId}/visitas` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `data`, `responsavel`, `observacoes` |
| `GET /api/eng/obras/{obraId}/visitas/{id}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{obraId}/visitas/{id}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `data`*, `responsavel`*, `observacoes`* |
| `DELETE /api/eng/obras/{obraId}/visitas/{id}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `POST /api/eng/obras/{obraId}/visitas/{id}/assinaturas` | Assinatura do responsável pela visita, desenhada na tela do celular (quem está logado). | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `nome`*, `imagem`* |
| `POST /api/eng/obras/{obraId}/visitas/{id}/link-assinatura` | Gera o link para o dono da obra assinar a visita, sem login. Vale 30 dias; um link novo substitui o anterior. | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `PUT /api/eng/obras/{obraId}/contato-cliente` | Contato do cliente (dono) na obra: vem marcado por padrão na janela de envio do relatório. | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `nome`, `email` |
| `GET /api/eng/obras/{obraId}/visitas/{id}/envio` | Dados da janela "Enviar ao cliente": contato da obra, destinatários usados antes, histórico e estado da IA. | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `POST /api/eng/obras/{obraId}/visitas/{id}/mensagem-ia` | A IA sugere assunto e mensagem a partir das anotações. Nada é enviado: o engenheiro revisa na tela. | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `tom`, `destinatario`, `destinatarioEmpresa` |
| `POST /api/eng/obras/{obraId}/visitas/{id}/enviar` | Envia o relatório por e-mail: link público do relatório (90 dias), registro no histórico e, se pedido, cópia ao engenheiro. | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `para`*, `copiaParaMim`, `assunto`*, `mensagem` |
| `POST /api/eng/obras/{obraId}/visitas/{id}/fotos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `imagem`*, `tipo`*, `legenda` |
| `GET /api/eng/obras/{obraId}/visitas/{id}/fotos/{fotoId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Mestre de obra |  |  |
| `PUT /api/eng/obras/{obraId}/visitas/{id}/fotos/{fotoId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  | `legenda` |
| `DELETE /api/eng/obras/{obraId}/visitas/{id}/fotos/{fotoId}` |  | Dono, Gestor, Orçamentista, Engenheiro de obra |  |  |
| `GET /api/eng/obras/{id}/chave-acompanhamento` |  | Dono, Gestor |  |  |
| `POST /api/eng/obras/{id}/chave-acompanhamento` | Gera uma chave nova (revoga a anterior). A chave completa só aparece nesta resposta. | Dono, Gestor |  |  |
| `DELETE /api/eng/obras/{id}/chave-acompanhamento` |  | Dono, Gestor |  |  |

## Comercial

35 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/com/opcoes` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/clientes` |  | Dono, Gestor, Orçamentista, Comercial |  | `razaoSocial`*, `cnpjCpf`, `telefone`, `cidade`, `uf` |
| `GET /api/com/vendas` |  | Dono, Gestor, Orçamentista, Comercial | `vendedorId`, `status`, `de`, `ate` |  |
| `POST /api/com/vendas` |  | Dono, Gestor, Orçamentista, Comercial |  | `vendedorId`, `clienteId`*, `obra`, `endereco`, `contato`, `tracoId`*, `volume`*, `dataEntrega`*, `horaEntrega`, `bombeamento`, `precoM3`*, `taxaBomba`, `condicaoPagamento`, `formaPagamento`, `prazosDias`, `observacoes`, `enviar` |
| `GET /api/com/vendas/{id}` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `PUT /api/com/vendas/{id}` |  | Dono, Gestor, Orçamentista, Comercial |  | `vendedorId`, `clienteId`*, `obra`, `endereco`, `contato`, `tracoId`*, `volume`*, `dataEntrega`*, `horaEntrega`, `bombeamento`, `precoM3`*, `taxaBomba`, `condicaoPagamento`, `formaPagamento`, `prazosDias`, `observacoes`, `enviar` |
| `POST /api/com/vendas/{id}/enviar` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/vendas/{id}/aprovar` |  | Dono, Gestor |  |  |
| `POST /api/com/vendas/{id}/reprovar` |  | Dono, Gestor |  | `motivo`* |
| `POST /api/com/vendas/{id}/cancelar` |  | Dono, Gestor, Orçamentista, Comercial |  | `motivo`* |
| `POST /api/com/vendas/{id}/finalizar-entrega` |  | Dono, Gestor, Orçamentista, Comercial |  | `adicionais`, `formaPagamento`, `prazosDias`, `observacao` |
| `GET /api/com/relatorios` | Vendas por vendedor e por cliente (pela data de entrega). Vendido = aprovadas e concluídas; entregue = cargas da venda. | Dono, Gestor, Orçamentista, Comercial |  |  |
| `GET /api/com/propostas` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/propostas` |  | Dono, Gestor, Orçamentista, Comercial |  | `clienteId`*, `tracoId`*, `obra`, `endereco`, `volume`*, `precoM3`*, `condicoes`, `validadeDias`, `texto` |
| `GET /api/com/propostas/referencia` | Preço de referência para o formulário: o último preço do cliente neste traço. | Dono, Gestor, Orçamentista, Comercial | `clienteId`, `tracoId` |  |
| `GET /api/com/propostas/{id}` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `PUT /api/com/propostas/{id}` |  | Dono, Gestor, Orçamentista, Comercial |  | `clienteId`*, `tracoId`*, `obra`, `endereco`, `volume`*, `precoM3`*, `condicoes`, `validadeDias`, `texto` |
| `POST /api/com/propostas/{id}/redigir` | A IA redige o texto com os dados da proposta e o histórico de preço do cliente. Sem IA, usa o texto-modelo. | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/propostas/{id}/status` |  | Dono, Gestor, Orçamentista, Comercial |  | `status`* |
| `POST /api/com/propostas/{id}/vincular` |  | Dono, Gestor, Orçamentista, Comercial |  | `vendaId`* |
| `GET /api/com/obra-propostas/opcoes` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `GET /api/com/obra-propostas/servicos` |  | Dono, Gestor, Orçamentista, Comercial | `obraId` |  |
| `GET /api/com/obra-propostas` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/obra-propostas` |  | Dono, Gestor, Orçamentista, Comercial |  | `tipo`*, `clienteId`*, `obraId`, `titulo`*, `objeto`, `endereco`, `prazoDias`, `validadeDias`, `origemPreco`*, `parametros`*, `itens`, `condicoes` |
| `GET /api/com/contratos-cliente/relatorio` | Relatório de contratos com clientes no período (data de criação do contrato). | Dono, Gestor, Orçamentista, Comercial | `de`, `ate` |  |
| `GET /api/com/contratos-cliente/{id}` | Contratos com clientes, gerados pela aceitação de propostas de obra. | Dono, Gestor, Orçamentista, Comercial |  |  |
| `GET /api/com/contratos-cliente` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/obra-propostas/calcular` |  | Dono, Gestor, Orçamentista, Comercial |  | `tipo`*, `obraId`, `origemPreco`*, `parametros`*, `itens` |
| `GET /api/com/obra-propostas/{id}` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `PUT /api/com/obra-propostas/{id}` |  | Dono, Gestor, Orçamentista, Comercial |  | `tipo`*, `clienteId`*, `obraId`, `titulo`*, `objeto`, `endereco`, `prazoDias`, `validadeDias`, `origemPreco`*, `parametros`*, `itens`, `condicoes` |
| `POST /api/com/obra-propostas/{id}/revisar-ia` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/obra-propostas/{id}/enviar` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/obra-propostas/{id}/recusar` |  | Dono, Gestor |  |  |
| `POST /api/com/obra-propostas/{id}/cancelar` |  | Dono, Gestor, Orçamentista, Comercial |  |  |
| `POST /api/com/obra-propostas/{id}/aceitar` |  | Dono, Gestor |  |  |

## Laudos

10 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/laudos` |  | Dono, Gestor | `tipo` |  |
| `POST /api/laudos` |  | Dono, Gestor |  | `tipo`*, `contratoId` |
| `GET /api/laudos/{id}` |  | Dono, Gestor |  |  |
| `PUT /api/laudos/{id}` |  | Dono, Gestor |  | `titulo`, `dados` |
| `DELETE /api/laudos/{id}` |  | Dono, Gestor |  |  |
| `GET /api/laudos/{id}/anexos` |  | Dono, Gestor |  |  |
| `POST /api/laudos/{id}/anexos` |  | Dono, Gestor |  | `nome`*, `tipo`*, `categoria`, `legenda`, `arquivo`* |
| `GET /api/laudos/{id}/anexos/{anexoId}` |  | Dono, Gestor |  |  |
| `DELETE /api/laudos/{id}/anexos/{anexoId}` |  | Dono, Gestor |  |  |
| `POST /api/laudos/importar` |  | Dono, Gestor |  | `arquivo`*, `nome`, `tipo`* |

## Suprimentos

104 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/sup/estoque` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `POST /api/sup/estoque/transferencias` |  | Dono, Gestor, Comprador, Administrativo, Almoxarife |  | `obraId`*, `obraItemId`*, `eapNoId`*, `origemId`*, `destinoId`*, `data`*, `quantidade`*, `observacao` |
| `GET /api/sup/obras/{obraId}/estoques` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `POST /api/sup/obras/{obraId}/estoques` |  | Dono, Gestor, Comprador, Administrativo, Almoxarife |  | `nome`* |
| `PUT /api/sup/estoques/{id}` |  | Dono, Gestor, Comprador, Administrativo, Almoxarife |  | `nome`, `ativo` |
| `GET /api/sup/estoques` |  | Dono, Gestor, Engenheiro de obra, Comprador, Financeiro, Administrativo, Almoxarife |  |  |
| `POST /api/sup/estoques` |  | Dono, Gestor, Comprador, Administrativo, Almoxarife |  | `nome`*, `obraId` |
| `GET /api/sup/etiquetas` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `GET /api/sup/etiquetas/{id}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `GET /api/sup/colaboradores` | Colaboradores: o mesmo cadastro do Administrativo (motoristas), só os ativos. Quem pega material na saída. | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `GET /api/sup/obras/{id}/os-abertas` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife | `eapNoId` |  |
| `GET /api/sup/saidas-material` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `POST /api/sup/saidas-material` |  | Dono, Gestor, Comprador, Administrativo, Almoxarife |  | `obraId`*, `eapNoId`*, `osId`, `colaboradorId`*, `data`*, `observacao`, `itens`* |
| `GET /api/sup/panorama` |  | Dono, Gestor |  |  |
| `GET /api/sup/solicitacoes` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/solicitacoes` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `obraId`*, `data`, `necessidade`, `observacao`, `itens`* **ou** `tipo`, `obraId`*, `data`, `necessidade`, `observacao`, `planoContaId`*, `escopo`*, `modalidade`, `itens`* |
| `GET /api/sup/solicitacoes/{id}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `PUT /api/sup/solicitacoes/{id}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `obraId`*, `data`, `necessidade`, `observacao`, `itens`* **ou** `tipo`, `obraId`*, `data`, `necessidade`, `observacao`, `planoContaId`*, `escopo`*, `modalidade`, `itens`* |
| `POST /api/sup/solicitacoes/{id}/finalizar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/solicitacoes/{id}/reabrir` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/solicitacoes/{id}/reabrir-atendida` |  | Dono, Gestor |  |  |
| `POST /api/sup/solicitacoes/{id}/cancelar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `GET /api/sup/conferencia-unidades` | Linhas de nota ligadas a um item de pedido cuja unidade do insumo é diferente da unidade do pedido. | Dono, Gestor, Comprador, Administrativo |  |  |
| `PATCH /api/sup/conferencia-unidades/{id}` |  | Dono, Gestor, Comprador, Administrativo |  | `fatorEstoque`* |
| `GET /api/sup/cotacoes` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/cotacoes` |  | Dono, Gestor, Comprador, Administrativo |  | `solicitacaoId`*, `data`, `prazoResposta`, `observacao`, `fornecedorIds` |
| `GET /api/sup/cotacoes/{id}` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `PUT /api/sup/cotacoes/{id}/fornecedores` |  | Dono, Gestor, Comprador, Administrativo |  | `fornecedorIds`* |
| `PUT /api/sup/cotacoes/{id}/respostas/{cf}` |  | Dono, Gestor, Comprador, Administrativo |  | `prazoEntregaDias`, `condicaoPagamento`, `frete`, `desconto`, `validade`, `observacao`, `precos`* |
| `GET /api/sup/servicos/{obraItemId}/saldo` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo | `obraId` |  |
| `GET /api/sup/referencia-orcamentaria` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo | `obraId`, `obraItemId`, `eapNoId`, `indiretoNoId`, `solicitacaoId` |  |
| `GET /api/sup/cotacoes/leitura-ia` | Só sugere preços e condições: nada é gravado aqui. O usuário confere na tela e salva pela resposta do fornecedor. | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/cotacoes/{id}/leitura-ia` |  | Dono, Gestor, Comprador, Administrativo |  | `arquivo`*, `tipo`* |
| `PUT /api/sup/cotacoes/{id}/vencedores` |  | Dono, Gestor, Comprador, Administrativo |  | `menorPreco`, `fornecedorIds`, `fornecedorId`, `itens`, `justificativa` |
| `POST /api/sup/cotacoes/{id}/concluir` | Conclui o mapa: um pedido (rascunho) para cada fornecedor vencedor. | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/cotacoes/{id}/reabrir` |  | Dono, Gestor |  |  |
| `POST /api/sup/cotacoes/{id}/cancelar` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `GET /api/sup/pedidos` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `GET /api/sup/pedidos/{id}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `PUT /api/sup/pedidos/{id}` | Pedidos nascem da cotação concluída (um por fornecedor vencedor). Aqui só o cabeçalho é editado; os itens são os da cotação. | Dono, Gestor, Comprador, Administrativo |  | `fornecedorId`*, `data`*, `previsaoEntrega`*, `condicaoPagamento`*, `localEntrega`*, `frete`*, `freteTipo`*, `transportadoraId`*, `centroCustoId`*, `observacao`* |
| `POST /api/sup/pedidos/{id}/enviar-aprovacao` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/pedidos/{id}/aprovar` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/pedidos/{id}/reprovar` |  | Dono, Gestor, Comprador, Administrativo |  | `motivo`* |
| `POST /api/sup/pedidos/{id}/enviado` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/pedidos/{id}/cancelar` |  | Dono, Gestor, Comprador, Administrativo |  | `motivo` |
| `POST /api/sup/pedidos/{id}/reabrir` | Reabre um pedido cancelado: volta para rascunho. Só vale se nenhuma nota estiver ligada a ele e se os mesmos itens não tiverem sido comprados em outro pedido ativo. | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/pedidos/{id}/encerrar` |  | Dono, Gestor, Comprador, Administrativo |  | `motivo`* |
| `GET /api/sup/pedidos/{id}/notas-candidatas` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `PUT /api/sup/pedidos/{id}/recebimento` |  | Dono, Gestor, Comprador, Administrativo |  | `notaId`*, `itens`* |
| `DELETE /api/sup/pedidos/{id}/recebimento/{nota}` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `GET /api/sup/relatorios` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `GET /api/sup/contratos` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/contratos` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `obraId`, `fornecedorId`*, `objeto`*, `tipo`*, `dataAssinatura`, `inicio`*, `fim`, `valorGlobal`, `planoContaId`*, `centroCustoId`, `prazoPagamentoDias`, `formaPagamento`, `enderecoContratante`, `enderecoContratada`, `prazoCorrecaoDias`, `garantiaMeses`, `retencoes`, `observacao`, `itens` |
| `GET /api/sup/contratos/{id}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `PUT /api/sup/contratos/{id}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `obraId`, `fornecedorId`*, `objeto`*, `tipo`*, `dataAssinatura`, `inicio`*, `fim`, `valorGlobal`, `planoContaId`*, `centroCustoId`, `prazoPagamentoDias`, `formaPagamento`, `enderecoContratante`, `enderecoContratada`, `prazoCorrecaoDias`, `garantiaMeses`, `retencoes`, `observacao`, `itens` |
| `PATCH /api/sup/contratos/{id}/prazos` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `prazoCorrecaoDias`*, `garantiaMeses`* |
| `POST /api/sup/contratos/{id}/recalcular-retencoes` | Recalcula as retenções das autorizações ainda sem pagamento pelas % atuais do contrato e regera as contas a pagar delas. As com parcela paga ficam como estão. A nota anexada passa para o novo lançamento. | Dono, Gestor, Engenheiro de obra |  |  |
| `POST /api/sup/contratos/{id}/retencoes` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `retencoes`* |
| `POST /api/sup/contratos/{id}/aplicar-categoria` | Aplica a categoria atual do contrato aos lançamentos gerados por ele que ainda têm parcela em aberto. Lançamentos já quitados ficam como estão: o histórico pago não muda. | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/contratos/{id}/enviar-aprovacao` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/contratos/{id}/aprovar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/contratos/{id}/reprovar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `motivo`* |
| `POST /api/sup/contratos/{id}/encerrar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/contratos/{id}/reabrir` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/contratos/{id}/restaurar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/contratos/{id}/cancelar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `GET /api/sup/medicoes` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/medicoes` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `contratoId`*, `osIds`, `justificativaSemAfericao`, `periodoInicio`*, `periodoFim`*, `data`, `observacao`, `itens`, `valor`, `percentual`, `descontos` |
| `GET /api/sup/medicoes/{id}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `PUT /api/sup/medicoes/{id}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `contratoId`*, `osIds`, `justificativaSemAfericao`, `periodoInicio`*, `periodoFim`*, `data`, `observacao`, `itens`, `valor`, `percentual`, `descontos` |
| `PUT /api/sup/contratos/{id}/material` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `doPrestador`* |
| `GET /api/sup/contratos/{id}/os-a-medir` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/medicoes/{id}/descontos-categorias` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `descontos`* |
| `POST /api/sup/medicoes/{id}/enviar-aprovacao` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/medicoes/{id}/aprovar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/medicoes/{id}/reprovar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `motivo`* |
| `POST /api/sup/medicoes/{id}/cancelar` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `POST /api/sup/medicoes/{id}/fotos` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `imagem`*, `tipo`*, `legenda` |
| `GET /api/sup/medicoes/{id}/fotos/{fotoId}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `PUT /api/sup/medicoes/{id}/fotos/{fotoId}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  | `legenda` |
| `DELETE /api/sup/medicoes/{id}/fotos/{fotoId}` |  | Dono, Gestor, Engenheiro de obra, Comprador, Administrativo |  |  |
| `GET /api/sup/autorizacoes` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/autorizacoes` |  | Dono, Gestor, Comprador, Administrativo |  | `medicaoId`, `contratoId`, `tipo`, `vencimento`, `documento`, `formaPagamento`, `observacao`, `retencoes` |
| `GET /api/sup/autorizacoes/{id}` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `GET /api/sup/autorizacoes/leitura` | Leitura da nota de serviço por IA (foto ou PDF): só sugere os campos; a autorização só nasce depois de conferida. | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/autorizacoes/leitura` |  | Dono, Gestor, Comprador, Administrativo |  | `arquivo`*, `tipo`* |
| `POST /api/sup/autorizacoes/{id}/aprovar` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/autorizacoes/{id}/reprovar` |  | Dono, Gestor, Comprador, Administrativo |  | `motivo`* |
| `POST /api/sup/autorizacoes/{id}/cancelar` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `GET /api/sup/relatorios/contratos` |  | Dono, Gestor, Comprador, Administrativo | `de`, `ate` |  |
| `GET /api/sup/patrimonio` |  | Administrador do sistema, Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `POST /api/sup/patrimonio` |  | Dono, Gestor |  | `nome`*, `marca`, `serie`, `dataAquisicao`*, `valorAquisicao`*, `valorResidual`, `vidaUtilMeses`* |
| `GET /api/sup/patrimonio/{id}` |  | Administrador do sistema, Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  |  |
| `PUT /api/sup/patrimonio/{id}` |  | Dono, Gestor |  | `nome`*, `marca`, `serie`, `dataAquisicao`*, `valorAquisicao`*, `valorResidual`, `vidaUtilMeses`* |
| `POST /api/sup/patrimonio/{id}/situacao` |  | Dono, Gestor |  | `status`* |
| `POST /api/sup/patrimonio/{id}/retirar` |  | Administrador do sistema, Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  | `obraId`*, `responsavel`*, `observacao` |
| `POST /api/sup/patrimonio/{id}/devolver` |  | Administrador do sistema, Dono, Gestor, Engenheiro de obra, Comprador, Administrativo, Almoxarife |  | `estado`, `observacao` |
| `GET /api/sup/permutas` |  | Dono, Gestor, Comprador, Administrativo | `obraId` |  |
| `POST /api/sup/permutas` |  | Dono, Gestor, Comprador, Administrativo |  | `obraId`*, `fornecedorId`*, `data`*, `observacao`, `materiais`*, `servicos`* |
| `GET /api/sup/permutas/{id}` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `PUT /api/sup/permutas/{id}` |  | Dono, Gestor, Comprador, Administrativo |  | `obraId`*, `fornecedorId`*, `data`*, `observacao`, `materiais`*, `servicos`* |
| `POST /api/sup/permutas/{id}/compensar` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/permutas/{id}/cancelar` |  | Dono, Gestor, Comprador, Administrativo |  |  |
| `POST /api/sup/permutas/{id}/nota-emitida` |  | Dono, Gestor, Comprador, Administrativo |  | `emitida`* |

## Financeiro

77 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/fin/contas` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `POST /api/fin/contas` |  | Dono, Gestor, Financeiro |  | `nome`*, `tipo`, `banco`, `agencia`, `conta`, `saldoInicial`, `dataSaldoInicial`, `ativo` |
| `PATCH /api/fin/contas/{id}` |  | Dono, Gestor, Financeiro |  | `nome`, `tipo`, `banco`, `agencia`, `conta`, `saldoInicial`, `dataSaldoInicial`, `ativo` |
| `GET /api/fin/contas/{id}/extrato` | Extrato de uma conta: pagamentos, recebimentos e transferências com saldo acumulado. | Dono, Gestor, Financeiro | `de`, `ate` |  |
| `GET /api/fin/transferencias` |  | Dono, Gestor, Financeiro | `de`, `ate` |  |
| `POST /api/fin/transferencias` |  | Dono, Gestor, Financeiro |  | `origemId`*, `destinoId`*, `data`*, `valor`*, `descricao` |
| `DELETE /api/fin/transferencias/{id}` |  | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/plano-contas` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `POST /api/fin/plano-contas` |  | Dono, Gestor, Financeiro |  | `codigo`*, `nome`*, `tipo`*, `linhaDre`*, `aceitaLancamento` |
| `PATCH /api/fin/plano-contas/{id}` |  | Dono, Gestor, Financeiro |  | `nome`, `linhaDre`, `tipo`, `ativo` |
| `POST /api/fin/plano-contas/padrao` | Aplica o plano padrão de construtora e os centros de custo padrão (só cria o que falta). | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/centros-custo` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `POST /api/fin/centros-custo` |  | Dono, Gestor, Financeiro |  | `nome`*, `ativo` |
| `PATCH /api/fin/centros-custo/{id}` |  | Dono, Gestor, Financeiro |  | `nome`, `ativo` |
| `GET /api/fin/lancamentos` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/lancamentos` |  | Dono, Gestor, Financeiro |  | `tipo`*, `competencia`*, `descricao`*, `documento`, `clienteId`, `fornecedorId`, `observacoes`, `valorTotal`*, `apropriacoes`*, `parcelas`*, `faturadoDocumento`, `confirmarFaturamento`, `faturamentoJustificativa`, `baixa`, `recorrencia`, `repeticoes`, `estoque`, `pedidoId` |
| `GET /api/fin/lancamentos/leitura` | Pedidos de compra aprovados (ou já em andamento) que ainda não viraram despesa: para preencher o lançamento. A IA só sugere os campos; o lançamento só é salvo depois de conferido no formulário. | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/lancamentos/leitura` |  | Dono, Gestor, Financeiro |  | `arquivo`*, `tipo`*, `tipoLancamento`* |
| `GET /api/fin/lancamentos/pedidos-disponiveis` |  | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/lancamentos/pedidos-disponiveis/{id}/estoque` | Itens de estoque sugeridos pelo pedido: obra, insumo da obra e etapa vêm da solicitação de compra que originou o pedido; quantidade, unidade e valor são os comprados (do pedido). | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/lancamentos/{id}` |  | Dono, Gestor, Financeiro |  |  |
| `PUT /api/fin/lancamentos/{id}` | Edição: as parcelas pagas ficam como estão; "parcelas" traz só as parcelas em aberto (substituídas). | Dono, Gestor, Financeiro |  | `tipo`*, `competencia`*, `descricao`*, `documento`*, `clienteId`*, `fornecedorId`*, `observacoes`*, `valorTotal`*, `apropriacoes`*, `parcelas`*, `faturadoDocumento`, `confirmarFaturamento`, `faturamentoJustificativa` |
| `POST /api/fin/lancamentos/{id}/cancelar` |  | Dono, Gestor, Financeiro |  | `seguintes` |
| `GET /api/fin/parcelas` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/parcelas/{id}/baixar` |  | Dono, Gestor, Financeiro |  | `data`*, `contaId`*, `forma`, `juros`, `desconto`, `observacoes` |
| `GET /api/fin/parcelas/{id}/recibo` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/parcelas/baixar-lote` |  | Dono, Gestor, Financeiro |  | `data`*, `contaId`*, `forma`, `observacoes`, `ids`* |
| `POST /api/fin/parcelas/{id}/estornar` |  | Dono, Gestor, Financeiro |  |  |
| `PATCH /api/fin/parcelas/{id}` |  | Dono, Gestor, Financeiro |  | `vencimento`, `observacoes` |
| `GET /api/fin/resumo` |  | Dono, Gestor, Orçamentista, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `GET /api/fin/medicoes-aprovadas` | Medições de serviço aprovadas que ainda não viraram pagamento com nota: a fila do financeiro, como os pedidos de insumos. Só o que o financeiro precisa para seguir (sem retenções nem totais do contrato). | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/medicoes-aprovadas/{id}/receber-sem-nota` |  | Dono, Gestor, Financeiro |  | `motivo`* |
| `POST /api/fin/medicoes-aprovadas/{id}/pedir-autorizacao` |  | Dono, Gestor, Financeiro |  | `vencimento` |
| `GET /api/fin/notas` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/notas` |  | Dono, Gestor, Financeiro |  | `direcao`, `modelo`, `numero`, `serie`, `chaveAcesso`, `dataEmissao`*, `competencia`, `fornecedorId`, `clienteId`, `frete`, `desconto`, `outras`, `formaPagamento`, `observacoes`, `itens`*, `duplicatas` |
| `GET /api/fin/notas/{id}` |  | Dono, Gestor, Financeiro |  |  |
| `PATCH /api/fin/notas/{id}` |  | Dono, Gestor, Financeiro |  | `competencia`, `observacoes`, `faturadoDocumento`, `fornecedorId`, `clienteId`, `formaPagamento`, `duplicatas`, `modelo`, `numero`, `serie`, `dataEmissao`, `frete`, `desconto`, `outras` |
| `DELETE /api/fin/notas/{id}` | Exclusão do rascunho (importou errado): libera a chave para importar de novo. | Dono, Gestor, Financeiro |  |  |
| `PUT /api/fin/notas/{id}/pedido` |  | Dono, Gestor, Financeiro |  | `itens`*, `pedidoId`* |
| `GET /api/fin/notas/{id}/pedidos-candidatos` | Pedidos de compra do mesmo fornecedor que podem receber esta nota, com o cruzamento sugerido dos itens. | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/notas/{id}/xml` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/notas/xml` |  | Dono, Gestor, Financeiro |  | `xml`* |
| `GET /api/fin/notas/{id}/arquivo` |  | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/notas/leitura` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/notas/pdf` |  | Dono, Gestor, Financeiro |  | `arquivo`*, `nome`, `tipo`, `chave`, `usarIa` |
| `POST /api/fin/notas/{id}/reler` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/notas/chave` |  | Dono, Gestor, Financeiro |  | `chave`* |
| `POST /api/fin/notas/{id}/itens` |  | Dono, Gestor, Financeiro |  | `descricao`*, `unidade`, `quantidade`, `valor`*, `planoContaId`, `centroCustoId`, `veiculoId` |
| `POST /api/fin/notas/itens/{id}/dividir` |  | Dono, Gestor, Financeiro |  | `quantidade`* |
| `PATCH /api/fin/notas/itens/{id}` |  | Dono, Gestor, Financeiro |  | `planoContaId`, `centroCustoId`, `veiculoId`, `obraId`, `obraItemId`, `eapNoId`, `obraEstoqueId`, `insumoId`, `fatorEstoque`, `descricao`, `unidade`, `quantidade`, `valor`, `pedidoItemId`, `quantidadePedido` |
| `DELETE /api/fin/notas/itens/{id}` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/notas/{id}/apropriar` |  | Dono, Gestor, Financeiro |  | `planoContaId`, `centroCustoId`, `veiculoId`, `obraId`, `obraEstoqueId`, `somenteSemCategoria` |
| `GET /api/fin/notas/itens/{id}/candidatos` |  | Dono, Gestor, Financeiro |  |  |
| `PUT /api/fin/notas/itens/{id}/vinculos` |  | Dono, Gestor, Financeiro |  | `abastecimentoIds`, `osItemIds` |
| `GET /api/fin/notas/{id}/contratos` |  | Dono, Gestor, Financeiro |  |  |
| `PUT /api/fin/notas/{id}/contrato` |  | Dono, Gestor, Financeiro |  | `contratoId`*, `pagamento`, `autorizacaoId`, `medicaoId`, `itens` |
| `POST /api/fin/notas/{id}/confirmar` |  | Dono, Gestor, Financeiro |  | `confirmarFaturamento`, `faturamentoJustificativa`, `vencimento`, `baixa`, `aprender`, `confirmarSemContrato` |
| `POST /api/fin/notas/{id}/reabrir` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/notas/{id}/cancelar` | Cancelamento: a nota foi cancelada pelo emitente. Fica no histórico, sem valor. | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/regras-apropriacao` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/regras-apropriacao` |  | Dono, Gestor, Financeiro |  | `fornecedorId`, `textoContem`, `ncm`, `planoContaId`*, `centroCustoId`, `veiculoId` |
| `PATCH /api/fin/regras-apropriacao/{id}` |  | Dono, Gestor, Financeiro |  | `ativo`* |
| `GET /api/fin/conciliacao/resumo` | Situação de cada conta: linhas pendentes e comparação do saldo do banco com o do Agrega. | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/conciliacao/extratos` |  | Dono, Gestor, Financeiro | `contaId` |  |
| `POST /api/fin/conciliacao/ofx` |  | Dono, Gestor, Financeiro |  | `contaId`*, `conteudo`*, `arquivo` |
| `GET /api/fin/conciliacao/linhas` |  | Dono, Gestor, Financeiro |  |  |
| `GET /api/fin/conciliacao/linhas/{id}/candidatos` | Parcelas e transferências que podem corresponder à linha. | Dono, Gestor, Financeiro | `busca` |  |
| `POST /api/fin/conciliacao/linhas/{id}/conciliar` |  | Dono, Gestor, Financeiro |  | `parcelaId`, `transferenciaId` |
| `POST /api/fin/conciliacao/aceitar-sugestoes` |  | Dono, Gestor, Financeiro |  | `contaId`*, `ids` |
| `POST /api/fin/conciliacao/linhas/{id}/lancamento` |  | Dono, Gestor, Financeiro |  | `planoContaId`*, `centroCustoId`, `veiculoId`, `fornecedorId`, `clienteId`, `descricao` |
| `POST /api/fin/conciliacao/linhas/{id}/transferencia` |  | Dono, Gestor, Financeiro |  | `outraContaId`* |
| `POST /api/fin/conciliacao/linhas/{id}/ignorar` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/conciliacao/linhas/{id}/desfazer` | Desfaz o que a conciliação fez: estorna a baixa, cancela o lançamento criado ou exclui a transferência criada. | Dono, Gestor, Financeiro |  |  |
| `POST /api/fin/conciliacao/sugerir` |  | Dono, Gestor, Financeiro |  | `contaId`* |
| `DELETE /api/fin/conciliacao/extratos/{id}` | Remove um extrato importado por engano (só se nenhuma linha dele estiver conciliada). | Dono, Gestor, Financeiro |  |  |
| `GET /api/rel/financeiro/pessoa` | Os lançamentos que formam o total de um fornecedor/credor ou cliente do relatório (mesmo filtro e mesmo agrupamento do /financeiro). | Dono, Gestor, Financeiro | `tipo`, `nome` |  |
| `GET /api/rel/financeiro` |  | Dono, Gestor, Financeiro |  |  |

## Gerencial

14 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/ger/dre` |  | Dono, Gestor, Financeiro | `visao`, `impostos` |  |
| `GET /api/ger/fluxo` |  | Dono, Gestor, Financeiro | `semanas` |  |
| `GET /api/rel/gerencial` |  | Dono, Gestor, Financeiro |  |  |
| `GET /api/rel/comercial` | Comercial mês a mês: vendas aprovadas (pela data de entrega) e propostas emitidas × fechadas (pela data de criação). | Dono, Gestor, Financeiro |  |  |
| `GET /api/rel/indicadores` |  | Dono, Gestor, Financeiro |  |  |
| `GET /api/ger/aprovacoes` |  | Dono, Gestor, Financeiro |  |  |
| `GET /api/ger/compradores` |  | Dono, Gestor |  |  |
| `PUT /api/ger/compradores/{id}` |  | Dono, Gestor |  | `limite`*, `tetoMensal`* |
| `GET /api/ger/config` |  | Dono, Gestor, Financeiro |  |  |
| `PUT /api/ger/config` |  | Dono |  | `adminAte`*, `dispensaAte`* |
| `GET /api/ger/regras-producao` |  | Dono, Gestor, Financeiro |  |  |
| `POST /api/ger/regras-producao` |  | Dono, Gestor, Financeiro |  | `funcao`*, `base`, `modo`, `vigencia`*, `faixas`* |
| `DELETE /api/ger/regras-producao/{id}` |  | Dono, Gestor, Financeiro |  |  |
| `GET /api/ger/producao-equipe` |  | Dono, Gestor, Financeiro | `mes` |  |

## Administrativo

30 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/admin/material/{arquivo}` |  | Administrador do sistema, Administrativo |  |  |
| `GET /api/admin/avisos` | Avisos não lidos para o administrador do sistema (ex.: empresa acima do limite de empreendimentos). | Administrador do sistema, Administrativo |  |  |
| `POST /api/admin/avisos/{id}/lido` |  | Administrador do sistema, Administrativo |  |  |
| `GET /api/admin/empresas` |  | Administrador do sistema, Administrativo |  |  |
| `POST /api/admin/empresas` |  | Administrador do sistema, Administrativo |  | `razaoSocial`*, `nomeFantasia`, `cnpj`*, `regimeTributario`*, `aliquotasDre`, `simplesAnexo`, `simplesFaixa`, `telefone`, `email`, `cidade`, `uf`, `dono`* |
| `GET /api/admin/empresas/{id}/dados` | Ficha da construtora cadastrada: dados da empresa, dono e usuários (sem senhas). | Administrador do sistema, Administrativo |  |  |
| `GET /api/admin/empresas/{id}/apresentacao` | Apresentação para o período de testes, endereçada à construtora cadastrada (dono como responsável). | Administrador do sistema, Administrativo |  |  |
| `GET /api/admin/acompanhamento` | Acompanhamento das construtoras contratadas: usuários ativos e perfis em uso, obras ativas e período de teste. | Administrador do sistema, Administrativo |  |  |
| `POST /api/admin/empresas/{id}/aceite` | Link de aceite do período de testes para uma construtora cadastrada. Quem aceita pelo link inicia o teste dela. | Administrador do sistema, Administrativo |  |  |
| `GET /api/admin/proposta/condicoes` | Condições padrão da proposta: o painel usa para preencher o formulário de condições. | Administrador do sistema, Administrativo |  |  |
| `GET /api/admin/empresas/{id}/proposta` | Proposta comercial de uma construtora já cadastrada: pacote e limites do contrato, dono como responsável. | Administrador do sistema, Administrativo |  |  |
| `PUT /api/admin/empresas/{id}/contrato` | Contrato da construtora: pacote vendido, módulos liberados e limites de obras e usuários. Com CRIACAO_PELO_CONTA=1 o contrato é definido só no Agrega Conta (rota /api/conta/empresas/:ref/contrato). | Administrador do sistema, Administrativo |  | `pacote`*, `modulos`, `recursos`, `limiteObras`*, `limiteUsuarios`*, `testeFim` |
| `GET /api/admin/empresas/{id}/contrato/historico` |  | Administrador do sistema, Administrativo |  |  |
| `GET /api/admin/backups` |  | Administrador do sistema, Administrativo |  |  |
| `POST /api/admin/backups` |  | Administrador do sistema, Administrativo |  |  |
| `GET /api/admin/backups/{id}/download` |  | Administrador do sistema, Administrativo |  |  |
| `DELETE /api/admin/backups/{id}` |  | Administrador do sistema, Administrativo |  |  |
| `GET /api/adm/colaboradores` |  | Dono, Gestor, Administrativo |  |  |
| `POST /api/adm/colaboradores` |  | Dono, Gestor, Administrativo |  | `nome`*, `telefone`, `cpf`, `funcao`, `cnhNumero`, `cnhCategoria`, `cnhVencimento`, `cursos`, `ativo`, `cargo`, `email`, `dataAdmissao`, `dataNascimento`, `observacoes` |
| `PATCH /api/adm/colaboradores/{id}` |  | Dono, Gestor, Administrativo |  | `nome`, `telefone`, `cpf`, `funcao`, `cnhNumero`, `cnhCategoria`, `cnhVencimento`, `cursos`, `ativo`, `cargo`, `email`, `dataAdmissao`, `dataNascimento`, `observacoes`, `usuarioId` |
| `GET /api/adm/cadastros/leitura` | A IA só sugere os campos; quem salva é o formulário, depois de conferido pelo usuário. | Dono, Gestor, Administrativo |  |  |
| `POST /api/adm/cadastros/leitura` |  | Dono, Gestor, Administrativo |  | `arquivo`*, `tipo`*, `entidade`* |
| `GET /api/adm/consulta-cnpj/{cnpj}` | Dados do cadastro a partir do CNPJ (base pública da Receita); o formulário só preenche, quem salva é o usuário. | Dono, Gestor, Administrativo |  |  |
| `GET /api/adm/clientes` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `POST /api/adm/clientes` |  | Dono, Gestor, Administrativo |  | `categoria`, `tipoPessoa`, `cnpjCpf`, `razaoSocial`*, `nomeFantasia`, `ramo`, `atuacao`, `telefone`, `email`, `endereco`, `cidade`, `uf`, `chavePix`, `observacoes`, `ativo` |
| `PATCH /api/adm/clientes/{id}` |  | Dono, Gestor, Administrativo |  | `categoria`, `tipoPessoa`, `cnpjCpf`, `razaoSocial`, `nomeFantasia`, `ramo`, `atuacao`, `telefone`, `email`, `endereco`, `cidade`, `uf`, `chavePix`, `observacoes`, `ativo` |
| `GET /api/adm/fornecedores` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial | `categoria` |  |
| `POST /api/adm/fornecedores` |  | Dono, Gestor, Administrativo |  | `categoria`, `tipoPessoa`, `cnpjCpf`, `razaoSocial`*, `nomeFantasia`, `ramo`, `atuacao`, `telefone`, `email`, `endereco`, `cidade`, `uf`, `chavePix`, `observacoes`, `ativo` |
| `PATCH /api/adm/fornecedores/{id}` |  | Dono, Gestor, Administrativo |  | `categoria`, `tipoPessoa`, `cnpjCpf`, `razaoSocial`, `nomeFantasia`, `ramo`, `atuacao`, `telefone`, `email`, `endereco`, `cidade`, `uf`, `chavePix`, `observacoes`, `ativo` |
| `GET /api/rel/administrativo` |  | Dono, Gestor, Administrativo |  |  |

## Configurações

10 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/usuarios` |  | Dono, Gestor |  |  |
| `POST /api/usuarios` |  | Dono, Gestor |  | `nome`*, `email`*, `perfil`*, `contratoIds`, `perfilSecundario`, `telefoneWhatsapp`, `administrador`, `somenteLeitura`, `modulos` |
| `GET /api/usuarios/contratos` |  | Dono, Gestor |  |  |
| `POST /api/usuarios/{id}/convite` |  | Dono, Gestor |  |  |
| `DELETE /api/usuarios/{id}/convite` |  | Dono, Gestor |  |  |
| `POST /api/usuarios/{id}/encerrar-acesso` |  | Dono, Gestor |  |  |
| `PATCH /api/usuarios/{id}` |  | Dono, Gestor |  | `nome`, `perfil`, `contratoIds`, `perfilSecundario`, `ativo`, `telefoneWhatsapp`, `senha`, `administrador`, `somenteLeitura`, `modulos` |
| `GET /api/rel/configuracoes` |  | Dono, Gestor |  |  |
| `GET /api/rel/configuracoes/acessos` |  | Dono, Gestor | `usuario` |  |
| `GET /api/rel/configuracoes/atividades` |  | Dono, Gestor | `quem`, `responsavel`, `acao`, `cadastro`, `busca` |  |

## Autenticação

21 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `POST /api/auth/entrar` |  | Pública |  | `email`*, `senha`*, `derrubar` |
| `POST /api/auth/esqueci` |  | Pública |  | `email`* |
| `POST /api/auth/redefinir` |  | Pública |  | `email`*, `codigo`*, `novaSenha`* |
| `GET /api/auth/convite/{token}` | Convite por e-mail: a tela mostra quem foi convidado; ao aceitar, a pessoa cria a própria senha e já entra. | Pública |  |  |
| `POST /api/auth/convite/{token}/aceitar` |  | Pública |  | `senha`*, `derrubar` |
| `GET /api/auth/conta` | Entrada direta pelo Agrega Conta: o link de uso único (60 segundos) vira a sessão e leva à tela inicial. | Pública | `c`, `derrubar` |  |
| `POST /api/auth/sair` |  | Pública |  |  |
| `POST /api/auth/atividade` | A tela avisa que há alguém usando (toque, tecla ou rolagem), no máximo uma vez por minuto. Quem grava o uso é o guarda. | Todos |  |  |
| `GET /api/auth/eu` |  | Todos |  |  |
| `POST /api/auth/aceitar-termos` |  | Todos |  | `aceite`* |
| `PUT /api/auth/senha` |  | Todos |  | `senhaAtual`*, `novaSenha`* |
| `GET /api/auth/oauth-destino` | Os nomes dos campos (code, token, refreshToken) seguem o contrato do AIRO, que o servidor MCP espera. A tela /oauth/authorize confere o endereço de retorno antes de mostrar o login e antes de voltar com "cancelado". | Pública | `redirect_uri` |  |
| `POST /api/auth/oauth-login` |  | Pública |  | `email`*, `senha`*, `redirectUri`* |
| `POST /api/auth/oauth-exchange` |  | Servidor MCP |  | `code`*, `redirectUri`* |
| `POST /api/auth/oauth-refresh` |  | Servidor MCP |  | `refreshToken`* |
| `POST /api/auth/passkey/registro/opcoes` |  | Todos |  |  |
| `POST /api/auth/passkey/registro` |  | Todos |  | `desafioId`*, `nome`, `resposta`* |
| `GET /api/auth/passkeys` |  | Todos |  |  |
| `DELETE /api/auth/passkeys/{id}` |  | Todos |  |  |
| `POST /api/auth/passkey/entrar/opcoes` |  | Pública |  |  |
| `POST /api/auth/passkey/entrar` |  | Pública |  | `desafioId`*, `resposta`*, `derrubar` |

## Empresa

14 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/empresa` |  | Todos da empresa |  |  |
| `PUT /api/empresa` |  | Dono |  | `razaoSocial`*, `nomeFantasia`, `cnpj`*, `regimeTributario`*, `aliquotasDre`, `simplesAnexo`, `simplesFaixa`, `telefone`, `email`, `cidade`, `uf` |
| `GET /api/empresa/grupo` |  | Todos da empresa |  |  |
| `POST /api/empresa/grupo` |  | Dono |  | `razaoSocial`*, `nomeFantasia`, `cnpj`*, `inscricaoEstadual`, `regimeTributario`*, `simplesAnexo`, `simplesFaixa`, `endereco`, `cidade`, `uf`, `ativo` |
| `PUT /api/empresa/grupo/{id}` |  | Dono |  | `razaoSocial`*, `nomeFantasia`, `cnpj`*, `inscricaoEstadual`, `regimeTributario`*, `simplesAnexo`, `simplesFaixa`, `endereco`, `cidade`, `uf`, `ativo` |
| `GET /api/empresa/logo` |  | Todos da empresa |  |  |
| `PUT /api/empresa/logo` |  | Dono, Gestor |  | `imagem`* |
| `DELETE /api/empresa/logo` |  | Dono, Gestor |  |  |
| `PUT /api/empresa/identidade` |  | Dono, Gestor |  | `corPrimaria`*, `corSecundaria`* |
| `PUT /api/empresa/impressao` |  | Dono, Gestor |  | `orientacao`*, `papel`* |
| `GET /api/empresa/exportacao` |  | Dono, Gestor |  |  |
| `GET /api/empresa/backups` |  | Dono |  |  |
| `POST /api/empresa/backups` |  | Dono |  |  |
| `GET /api/empresa/backups/{id}/download` |  | Dono |  |  |

## Administração do sistema

5 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/ambiente-teste` |  | Administrador do sistema |  |  |
| `POST /api/ambiente-teste/entrar` |  | Administrador do sistema |  |  |
| `POST /api/ambiente-teste/sair` | Sem perfil na guarda: dentro do teste o administrador do sistema responde como dono. Quem foi convidado para o teste não sai por aqui. | Administrador do sistema |  |  |
| `POST /api/ambiente-teste/ligar` |  | Administrador do sistema |  |  |
| `POST /api/ambiente-teste/desligar` |  | Administrador do sistema |  |  |

## Mural de avisos

6 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/mural/painel` |  | Todos |  |  |
| `POST /api/mural/avisos` |  | Dono, Gestor |  | `titulo`*, `texto`*, `perfis`, `fixado`, `ate` |
| `PUT /api/mural/avisos/{id}` |  | Dono, Gestor |  | `titulo`*, `texto`*, `perfis`, `fixado`, `ate` |
| `DELETE /api/mural/avisos/{id}` |  | Dono, Gestor |  |  |
| `PUT /api/mural/config` |  | Dono |  | `aniversariantes`*, `ranking`*, `rankings`*, `posicoes`* |
| `GET /api/mural/relatorio` |  | Todos | `de`, `ate` |  |

## Terceirizado

4 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/terceiro/os` |  | Terceirizado |  |  |
| `POST /api/terceiro/os/{id}/iniciar` |  | Terceirizado |  |  |
| `POST /api/terceiro/os/{id}/problema` |  | Terceirizado |  | `texto`* |
| `POST /api/terceiro/os/{id}/concluir` |  | Terceirizado |  | `observacao` |

## Links públicos

12 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/interesse` |  | Administrador do sistema |  |  |
| `POST /api/interesse` |  | Pública |  | `empresa`*, `responsavel`*, `email`*, `telefone`*, `cidade`, `uf`, `obrasAtivas`, `usuarios`, `pacote`*, `mensagem`, `origem`, `site` |
| `GET /api/interesse/{id}/apresentacao` | Apresentação para o período de testes, endereçada ao interessado (só o administrador do sistema). | Administrador do sistema |  |  |
| `GET /api/interesse/{id}/proposta` | Proposta comercial preenchida com o cadastro do interessado (só o administrador do sistema). | Administrador do sistema |  |  |
| `GET /api/aceite/admin/aceites` | Lista para o comercial: aceites e períodos de testes, mais recentes primeiro. | Administrador do sistema |  |  |
| `GET /api/aceite/{codigo}` | Dados da proposta para a página de aceite (sem login). | Pública |  |  |
| `POST /api/aceite/{codigo}` | Aceite: grava quem aceitou, quando e de qual IP, e abre o período de testes a partir de hoje. | Pública |  | `nome`*, `cargo`*, `documento`*, `concordo`* |
| `GET /api/assinatura/{token}` |  | Pública |  |  |
| `POST /api/assinatura/{token}` |  | Pública |  | `nome`*, `imagem`* |
| `GET /api/relatorio-visita/{token}` |  | Pública |  |  |
| `GET /api/relatorio-visita/{token}/fotos/{fotoId}` |  | Pública |  |  |
| `GET /api/relatorio-visita/{token}/logo` |  | Pública |  |  |

## Integrações

1 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/integracoes/incorporadoras/obra` |  | Ninguém |  |  |

## Agrega Conta (cobrança)

6 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/conta/empresas` |  | Ninguém | `detalhe` |  |
| `GET /api/conta/catalogo` | O Conta define o contrato (pacote, módulos, recursos, limites). Mesmo esquema e mesma gravação da tela de contrato do ERP. | Ninguém |  |  |
| `POST /api/conta/entrar` |  | Ninguém |  |  |
| `GET /api/conta/empresas/{ref}/contrato` |  | Ninguém |  |  |
| `PUT /api/conta/empresas/{ref}/contrato` |  | Ninguém |  |  |
| `POST /api/conta/criar-empresa` |  | Ninguém |  |  |

## Contrato do serviço

8 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/contratos-servico/disponiveis` | Contratos vigentes ainda sem serviço ligado, do tipo certo para o serviço que está sendo criado (lista do formulário). | Dono, Gestor, Engenheiro de obra, Comercial | `servico` |  |
| `GET /api/contratos-servico/sem-contrato` | Serviços que ainda não têm contrato vigente: é a fila de regularização. | Dono, Gestor, Engenheiro de obra, Comercial |  |  |
| `POST /api/contratos-servico` | Contrato direto, sem proposta (serviço já fechado, contrato em papel). Não gera lançamentos a receber. | Dono, Gestor |  | `tipo`*, `clienteId`*, `titulo`*, `valor`, `dataInicio`, `dataFim`, `observacoes`, `obraId`, `laudoId` |
| `POST /api/contratos-servico/{id}/vincular` | Liga um serviço antigo (obra ou laudo) a um contrato vigente que já existe. | Dono, Gestor |  | `obraId`, `laudoId` |
| `GET /api/contratos-servico/{id}/anexos` |  | Dono, Gestor, Engenheiro de obra, Comercial |  |  |
| `POST /api/contratos-servico/{id}/anexos` |  | Dono, Gestor |  | `nome`*, `tipo`*, `arquivo`* |
| `GET /api/contratos-servico/{id}/anexos/{anexoId}` |  | Dono, Gestor, Engenheiro de obra, Comercial |  |  |
| `DELETE /api/contratos-servico/{id}/anexos/{anexoId}` |  | Dono, Gestor |  |  |

## Sistema

1 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/saude` |  | Pública |  |  |

## Legado da concreteira

4 rotas.

| Rota | O que faz | Acesso | Consulta | Corpo |
|---|---|---|---|---|
| `GET /api/frota/veiculos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `GET /api/frota/motoristas` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `GET /api/prod/insumos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial |  |  |
| `GET /api/prod/tracos` |  | Dono, Gestor, Orçamentista, Engenheiro de obra, Comprador, Financeiro, Administrativo, Comercial | `todos` |  |

