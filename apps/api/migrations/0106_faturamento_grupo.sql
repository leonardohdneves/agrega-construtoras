-- Em nome de qual CNPJ a nota ou despesa saiu, a justificativa quando é de fora do grupo e a inscrição estadual das empresas do grupo.
ALTER TABLE empresas_grupo ADD COLUMN inscricao_estadual text;
ALTER TABLE notas_fiscais ADD COLUMN faturado_documento text, ADD COLUMN faturamento_justificativa text;
ALTER TABLE lancamentos ADD COLUMN faturado_documento text, ADD COLUMN faturamento_justificativa text;
