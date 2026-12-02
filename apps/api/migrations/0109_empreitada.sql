-- Suprimentos · Escopo "empreitada" (serviços da obra, com fornecimento de material), com modalidade global ou por
-- preços unitários. Os demais escopos (mão de obra, material, equipamento e combinações) passam a pedir insumos.
-- O contrato gerado guarda escopo e modalidade, que definem as cláusulas da minuta.
ALTER TABLE solicitacoes_compra DROP CONSTRAINT solicitacoes_escopo_servico;
ALTER TABLE solicitacoes_compra ADD CONSTRAINT solicitacoes_escopo_servico
  CHECK (escopo_servico IN ('empreitada', 'mo', 'eq', 'mat', 'mat_mo', 'mat_mo_eq', 'mo_eq', 'mat_eq'));
ALTER TABLE solicitacoes_compra ADD COLUMN modalidade_empreitada text;
ALTER TABLE solicitacoes_compra ADD CONSTRAINT solicitacoes_modalidade_empreitada
  CHECK (modalidade_empreitada IS NULL OR modalidade_empreitada IN ('global', 'unitarios'));

ALTER TABLE contratos ADD COLUMN escopo text;
ALTER TABLE contratos ADD COLUMN modalidade_empreitada text;
ALTER TABLE contratos ADD CONSTRAINT contratos_escopo
  CHECK (escopo IS NULL OR escopo IN ('empreitada', 'mo', 'eq', 'mat', 'mat_mo', 'mat_mo_eq', 'mo_eq', 'mat_eq'));
ALTER TABLE contratos ADD CONSTRAINT contratos_modalidade_empreitada
  CHECK (modalidade_empreitada IS NULL OR modalidade_empreitada IN ('global', 'unitarios'));

-- Solicitações de serviço já gravadas com serviços (composições) eram empreitadas por preços unitários: é o contrato
-- que elas geravam. As que só têm insumos mantêm o escopo.
UPDATE solicitacoes_compra s
   SET escopo_servico = 'empreitada', modalidade_empreitada = 'unitarios'
 WHERE s.tipo = 'servico'
   AND EXISTS (SELECT 1 FROM solicitacoes_itens si JOIN obra_itens oi ON oi.id = si.obra_item_id
                WHERE si.solicitacao_id = s.id AND oi.tipo = 'composicao');

-- Contratos gerados por solicitação herdam o escopo dela.
UPDATE contratos k
   SET escopo = s.escopo_servico, modalidade_empreitada = s.modalidade_empreitada
  FROM solicitacoes_compra s
 WHERE s.id = k.solicitacao_id AND s.escopo_servico IS NOT NULL;
