-- Contrato que já inclui o material (empreitada ou combinado com material e mão de obra) não depende de baixa no estoque.
UPDATE contratos SET material_do_prestador = true WHERE escopo IN ('empreitada', 'mat_mo', 'mat_mo_eq');
