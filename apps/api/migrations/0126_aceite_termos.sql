-- Aceite dos Termos de Uso e da Política de Privacidade (13/12): quem, quando, qual versão, de onde.
CREATE TABLE aceites_termos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  versao      text NOT NULL,
  ip          text,
  user_agent  text,
  aceito_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX aceites_termos_usuario ON aceites_termos (usuario_id, versao);
