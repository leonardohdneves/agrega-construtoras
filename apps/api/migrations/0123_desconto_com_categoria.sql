-- Desconto da medição com categoria (opcional): no recebimento, o serviço entra pelo valor cheio e o desconto
-- entra como abatimento (apropriação negativa) na categoria escolhida. O valor a pagar não muda.
ALTER TABLE medicoes_descontos ADD COLUMN plano_conta_id uuid REFERENCES plano_contas(id);

ALTER TABLE apropriacoes DROP CONSTRAINT apropriacoes_valor;
ALTER TABLE apropriacoes ADD CONSTRAINT apropriacoes_valor CHECK (valor_centavos <> 0);
