-- Solicitação de serviço: quando a quantidade pedida passa do saldo orçado no nó da EAP, a solicitação exige justificativa
-- e fica marcada para o dono e o gestor ficarem cientes.
ALTER TABLE solicitacoes_itens
  ADD COLUMN acima_saldo          boolean NOT NULL DEFAULT false,
  ADD COLUMN justificativa_excesso text;
