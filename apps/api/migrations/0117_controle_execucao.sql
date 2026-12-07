-- Controle de execução: material baixado para iniciar, aferição em campo para concluir e para medir.
-- As travas nascem desligadas; o gestor liga obra a obra.
ALTER TABLE obras
  ADD COLUMN exige_material_inicio boolean NOT NULL DEFAULT false,
  ADD COLUMN material_minimo_pct integer NOT NULL DEFAULT 30 CHECK (material_minimo_pct BETWEEN 1 AND 100),
  ADD COLUMN exige_afericao boolean NOT NULL DEFAULT false,
  ADD COLUMN mede_so_aferido boolean NOT NULL DEFAULT false;

ALTER TABLE contratos ADD COLUMN material_do_prestador boolean NOT NULL DEFAULT false;

ALTER TABLE saidas_material ADD COLUMN os_id uuid REFERENCES canteiro_os(id) ON DELETE SET NULL;

ALTER TABLE canteiro_os
  ADD COLUMN aferido numeric(16,3) NOT NULL DEFAULT 0 CHECK (aferido >= 0),
  ADD COLUMN aferido_em timestamptz,
  ADD COLUMN aferido_por uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN liberacao_material text;

ALTER TABLE medicoes ADD COLUMN justificativa_sem_afericao text;

-- Uma OS pode ser medida em partes, em medições diferentes.
CREATE TABLE medicoes_os (
  medicao_id uuid NOT NULL REFERENCES medicoes(id) ON DELETE CASCADE,
  os_id uuid NOT NULL REFERENCES canteiro_os(id) ON DELETE CASCADE,
  quantidade numeric(16,3) NOT NULL DEFAULT 0 CHECK (quantidade >= 0),
  PRIMARY KEY (medicao_id, os_id)
);
CREATE INDEX medicoes_os_os ON medicoes_os (os_id);

INSERT INTO medicoes_os (medicao_id, os_id, quantidade)
SELECT medicao_id, id, coalesce(quantidade, 0) FROM canteiro_os WHERE medicao_id IS NOT NULL;
