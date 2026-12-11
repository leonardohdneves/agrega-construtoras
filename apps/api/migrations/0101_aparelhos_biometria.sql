-- Desbloqueio pelo aparelho (WebAuthn): uma linha por aparelho cadastrado pelo usuário.
-- Guarda só a chave pública; a biometria fica no próprio aparelho.
CREATE TABLE usuario_aparelhos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id      uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  credencial_id   text NOT NULL UNIQUE,
  chave_publica   jsonb NOT NULL,
  contador        bigint NOT NULL DEFAULT 0,
  nome            text NOT NULL DEFAULT 'Aparelho',
  criado_em       timestamptz NOT NULL DEFAULT now(),
  ultimo_uso_em   timestamptz
);
CREATE INDEX usuario_aparelhos_usuario_idx ON usuario_aparelhos(usuario_id);
