-- O "Nª medição" passa a contar só as medições que valem (não canceladas nem reprovadas).
-- Canceladas e reprovadas ficam sem ordem; a ordem das demais é refeita a cada mudança.
ALTER TABLE medicoes ALTER COLUMN sequencia DROP NOT NULL;

UPDATE medicoes SET sequencia = NULL WHERE status IN ('cancelada', 'reprovada');

UPDATE medicoes m SET sequencia = r.n
  FROM (SELECT id, row_number() OVER (PARTITION BY contrato_id ORDER BY numero) AS n
          FROM medicoes WHERE status NOT IN ('cancelada', 'reprovada')) r
 WHERE m.id = r.id AND m.sequencia IS DISTINCT FROM r.n;
