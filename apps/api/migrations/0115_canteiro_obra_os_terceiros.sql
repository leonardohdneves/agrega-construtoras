-- Canteiro: quadro "Obra" (serviços de campo) ao lado das centrais e OS de terceirizado ligada ao contrato.
-- Uma tarefa pode estar em UMA central e também na Obra (preparo na central, execução em campo).

ALTER TABLE canteiro_centrais DROP CONSTRAINT canteiro_centrais_tipo_check;
ALTER TABLE canteiro_centrais ADD CONSTRAINT canteiro_centrais_tipo_check CHECK (tipo IN ('obra', 'argamassa', 'carpintaria', 'armacao', 'almoxarifado'));

ALTER TABLE canteiro_servicos DROP CONSTRAINT canteiro_servicos_pkey;
ALTER TABLE canteiro_servicos ADD PRIMARY KEY (eap_no_id, tipo);
CREATE UNIQUE INDEX canteiro_servicos_uma_central ON canteiro_servicos (eap_no_id) WHERE tipo <> 'obra';

ALTER TABLE canteiro_frentes DROP CONSTRAINT canteiro_frentes_central_check;
ALTER TABLE canteiro_frentes ADD CONSTRAINT canteiro_frentes_central_check CHECK (central IN ('obra', 'argamassa', 'carpintaria', 'armacao', 'almoxarifado'));
ALTER TABLE canteiro_frentes DROP CONSTRAINT canteiro_frentes_eap_no_id_key;
CREATE UNIQUE INDEX canteiro_frentes_uma_central ON canteiro_frentes (eap_no_id) WHERE central <> 'obra';
CREATE UNIQUE INDEX canteiro_frentes_uma_obra ON canteiro_frentes (eap_no_id) WHERE central = 'obra';

ALTER TABLE canteiro_os
  ADD COLUMN contrato_item_id      uuid REFERENCES contratos_itens(id),
  ADD COLUMN justificativa_excesso text,
  ADD COLUMN medicao_id            uuid REFERENCES medicoes(id) ON DELETE SET NULL;
CREATE INDEX canteiro_os_contrato_item ON canteiro_os (contrato_item_id) WHERE contrato_item_id IS NOT NULL;
