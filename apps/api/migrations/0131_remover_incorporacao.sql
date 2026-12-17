-- O módulo Incorporação saiu do Agrega ERP: estudos, empreendimentos, unidades e vendas ficam no Agrega Incorporadoras
-- e no Agrega CRM. O módulo sai dos contratos das empresas e dos acessos escolhidos para cada usuário.
-- As tabelas incorporacao_empreendimentos, incorporacao_unidades e incorporacao_importacoes ficam guardadas, sem tela.
UPDATE empresas SET modulos_contratados = array_remove(modulos_contratados, 'incorporacao')
 WHERE 'incorporacao' = ANY (modulos_contratados);
UPDATE usuarios SET modulos = array_remove(modulos, 'incorporacao')
 WHERE modulos IS NOT NULL AND 'incorporacao' = ANY (modulos);
