-- Solicitação de serviço com tarefa de custo indireto: o item aponta para a tarefa da planilha de indiretos da obra
-- (indireto_nos), no lugar do nó da EAP, e o vínculo segue para a cotação e o contrato (e daí para a medição).
ALTER TABLE solicitacoes_itens ADD COLUMN indireto_no_id uuid REFERENCES indireto_nos(id);
ALTER TABLE cotacoes_itens     ADD COLUMN indireto_no_id uuid REFERENCES indireto_nos(id);
ALTER TABLE contratos_itens    ADD COLUMN indireto_no_id uuid REFERENCES indireto_nos(id);
CREATE INDEX solicitacoes_itens_indireto ON solicitacoes_itens (indireto_no_id) WHERE indireto_no_id IS NOT NULL;
CREATE INDEX contratos_itens_indireto ON contratos_itens (indireto_no_id) WHERE indireto_no_id IS NOT NULL;
