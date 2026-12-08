-- Nota ligada a contrato: só um dos dois gera a conta a pagar (a própria nota ou a autorização de pagamento).
ALTER TABLE notas_fiscais
  ADD COLUMN contrato_id uuid REFERENCES contratos(id) ON DELETE SET NULL,
  ADD COLUMN contrato_pagamento text CHECK (contrato_pagamento IN ('nota', 'autorizacao')),
  ADD COLUMN autorizacao_id uuid REFERENCES autorizacoes_pagamento(id) ON DELETE SET NULL,
  ADD COLUMN contrato_itens jsonb;
-- Medição registrada pela confirmação de uma nota de fornecimento: já está paga pela nota, não gera autorização.
ALTER TABLE medicoes ADD COLUMN nota_id uuid REFERENCES notas_fiscais(id) ON DELETE SET NULL;
