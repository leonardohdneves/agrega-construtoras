-- Suprimentos · Escopo "tecnico" (serviços técnicos: consultoria, projeto, laudo, vistoria, avaliação). Busca os serviços da obra,
-- como a empreitada, mas sem modalidade; o contrato gerado usa a minuta de serviços técnicos.
ALTER TABLE solicitacoes_compra DROP CONSTRAINT solicitacoes_escopo_servico;
ALTER TABLE solicitacoes_compra ADD CONSTRAINT solicitacoes_escopo_servico
  CHECK (escopo_servico IN ('empreitada', 'tecnico', 'mo', 'eq', 'mat', 'mat_mo', 'mat_mo_eq', 'mo_eq', 'mat_eq'));
ALTER TABLE contratos DROP CONSTRAINT contratos_escopo;
ALTER TABLE contratos ADD CONSTRAINT contratos_escopo
  CHECK (escopo IS NULL OR escopo IN ('empreitada', 'tecnico', 'mo', 'eq', 'mat', 'mat_mo', 'mat_mo_eq', 'mo_eq', 'mat_eq'));
