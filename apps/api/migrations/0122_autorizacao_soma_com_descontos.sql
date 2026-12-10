-- A 0045 criou os descontos da autorização, mas a conferência da soma continuou sem eles: toda medição com
-- desconto era recusada ao pedir a autorização. Linhas antigas têm desconto zero e seguem válidas.
ALTER TABLE autorizacoes_pagamento DROP CONSTRAINT autorizacoes_soma;
ALTER TABLE autorizacoes_pagamento ADD CONSTRAINT autorizacoes_soma
  CHECK (liquido_centavos = bruto_centavos - caucao_centavos - iss_centavos - inss_centavos - ir_centavos - pcc_centavos - descontos_centavos);
