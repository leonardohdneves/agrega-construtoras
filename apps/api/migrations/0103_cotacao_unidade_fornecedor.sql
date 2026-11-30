-- Preço cotado pelo fornecedor em outra unidade (ex.: kg ou t, quando o pedido é em barra). O preço da cotação
-- (preco_unitario_centavos) continua na unidade do pedido; aqui fica a unidade e o preço originais, para conferência.
ALTER TABLE cotacoes_precos
  ADD COLUMN unidade_cotada         text,
  ADD COLUMN preco_cotado_centavos  numeric(14,4);
