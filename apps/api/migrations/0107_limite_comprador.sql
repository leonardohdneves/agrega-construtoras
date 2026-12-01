-- Limite de aprovação por comprador (por pedido e por mês) e a marca de qual pedido saiu aprovado por esse limite.
ALTER TABLE usuarios ADD COLUMN limite_pedido_centavos bigint CHECK (limite_pedido_centavos >= 0), ADD COLUMN teto_mensal_centavos bigint CHECK (teto_mensal_centavos >= 0);
ALTER TABLE pedidos_compra ADD COLUMN limite_comprador_id uuid REFERENCES usuarios(id);
