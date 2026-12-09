-- Laudo estrutural: novo tipo de laudo (vistoria e análise de estruturas de concreto, aço ou alvenaria estrutural).
ALTER TABLE laudos DROP CONSTRAINT laudos_tipo_check;
ALTER TABLE laudos ADD CONSTRAINT laudos_tipo_check CHECK (tipo IN ('glp', 'avaliacao', 'patologia', 'estrutural'));
