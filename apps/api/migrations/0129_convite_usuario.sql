-- Convite de usuário por e-mail: link único com validade; a pessoa cria a própria senha ao aceitar.
-- Só o hash do token fica guardado. Usuários existentes não são afetados (não têm convite).
CREATE TABLE convites_usuario (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id   uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  expira_em    timestamptz NOT NULL,
  enviado_por  uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  aceito_em    timestamptz,
  cancelado_em timestamptz,
  criado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX convites_usuario_usuario ON convites_usuario (usuario_id, criado_em DESC);
