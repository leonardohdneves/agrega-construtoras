-- Pacotes do Agrega ERP desde 17/12/2026 (oferta aprovada pelo Leo): Essencial, Completo e Personalizado.
-- Os pacotes antigos (Obra e Obra + Gestão) deixam de existir. Nenhuma empresa perde módulo: os módulos liberados
-- (modulos_contratados) e os limites ficam como estão; só o nome do pacote muda.
-- - os mesmos módulos do Essencial ou do Completo: passa a ter esse nome;
-- - qualquer outra combinação: Personalizado, com os módulos que já tinha.

ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_contrato_pacote_check;

UPDATE empresas
   SET contrato_pacote = CASE
         WHEN modulos_contratados @> ARRAY['engenharia', 'financeiro', 'suprimentos', 'configuracoes']
          AND modulos_contratados <@ ARRAY['engenharia', 'financeiro', 'suprimentos', 'configuracoes'] THEN 'essencial'
         WHEN modulos_contratados @> ARRAY['engenharia', 'financeiro', 'suprimentos', 'gerencial', 'administrativo', 'comercial', 'configuracoes']
          AND modulos_contratados <@ ARRAY['engenharia', 'financeiro', 'suprimentos', 'gerencial', 'administrativo', 'comercial', 'configuracoes'] THEN 'completo'
         ELSE 'personalizado'
       END
 WHERE contrato_pacote IN ('obra', 'obra_gestao');

-- Um "completo" antigo que não tem exatamente os módulos do Completo (por exemplo, com Laudos) vira Personalizado.
UPDATE empresas
   SET contrato_pacote = 'personalizado'
 WHERE contrato_pacote = 'completo'
   AND NOT (modulos_contratados <@ ARRAY['engenharia', 'financeiro', 'suprimentos', 'gerencial', 'administrativo', 'comercial', 'configuracoes']
        AND modulos_contratados @> ARRAY['engenharia', 'financeiro', 'suprimentos', 'gerencial', 'administrativo', 'comercial', 'configuracoes']);

ALTER TABLE empresas ADD CONSTRAINT empresas_contrato_pacote_check
  CHECK (contrato_pacote IN ('essencial', 'completo', 'personalizado'));
