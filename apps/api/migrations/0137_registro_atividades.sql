-- Registro de atividades: quem fez, o responsável (pessoa designada) e o item de cada ação, e as linhas
-- passam a ser só de inclusão (ninguém altera nem apaga o que foi registrado).
ALTER TABLE auditoria
  ADD COLUMN usuario_nome     text,
  ADD COLUMN responsavel_id   text,
  ADD COLUMN responsavel_nome text,
  ADD COLUMN item             text,
  ADD COLUMN origem           text NOT NULL DEFAULT 'acao';

COMMENT ON COLUMN auditoria.usuario_nome IS 'Nome de quem fez, no momento da ação (o Suporte Agrega aparece com esse nome).';
COMMENT ON COLUMN auditoria.responsavel_id IS 'Id da pessoa designada (usuário ou colaborador); sem designação, o próprio autor.';
COMMENT ON COLUMN auditoria.responsavel_nome IS 'Nome da pessoa designada; sem designação, o nome de quem fez.';
COMMENT ON COLUMN auditoria.origem IS 'acao: gravado pela rota com o detalhe; rota: linha genérica gravada no fim da requisição.';

-- Linhas antigas: o nome atual de quem fez, e ele mesmo como responsável.
UPDATE auditoria a
   SET usuario_nome = CASE WHEN u.suporte_agrega THEN 'Suporte Agrega' ELSE u.nome END
  FROM usuarios u
 WHERE u.id = a.usuario_id;
UPDATE auditoria SET usuario_nome = 'Sistema' WHERE usuario_nome IS NULL;
UPDATE auditoria SET responsavel_id = usuario_id::text, responsavel_nome = usuario_nome;

CREATE INDEX auditoria_empresa_usuario ON auditoria (empresa_id, usuario_id, data_hora DESC);
CREATE INDEX auditoria_empresa_responsavel ON auditoria (empresa_id, responsavel_nome, data_hora DESC);

CREATE FUNCTION auditoria_somente_inclusao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'O registro de atividades não pode ser alterado nem apagado.';
END;
$$;
CREATE TRIGGER auditoria_sem_alteracao BEFORE UPDATE OR DELETE ON auditoria
  FOR EACH ROW EXECUTE FUNCTION auditoria_somente_inclusao();
CREATE TRIGGER auditoria_sem_limpeza BEFORE TRUNCATE ON auditoria
  FOR EACH STATEMENT EXECUTE FUNCTION auditoria_somente_inclusao();
