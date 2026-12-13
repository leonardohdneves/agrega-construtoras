-- Códigos de "esqueci a senha": só o hash do código fica guardado; vale 15 minutos e uma única vez.
CREATE TABLE redefinicoes_senha (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id   uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  codigo_hash  text NOT NULL,
  expira_em    timestamptz NOT NULL,
  tentativas   int NOT NULL DEFAULT 0,
  usado_em     timestamptz,
  criado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX redefinicoes_senha_usuario ON redefinicoes_senha (usuario_id, criado_em DESC);
