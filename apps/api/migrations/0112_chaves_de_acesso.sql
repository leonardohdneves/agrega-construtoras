-- Chave de acesso (passkey, WebAuthn): entrar com biometria, PIN ou chave do aparelho, sem digitar e-mail e senha.
-- A chave privada fica no aparelho; aqui só ficam a chave pública e o contador de uso.
CREATE TABLE chaves_acesso (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id      uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  credencial_id   text NOT NULL UNIQUE,
  chave_publica   text NOT NULL,
  contador        bigint NOT NULL DEFAULT 0,
  transportes     text[] NOT NULL DEFAULT '{}',
  nome            text NOT NULL,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  ultimo_uso      timestamptz
);
CREATE INDEX chaves_acesso_usuario ON chaves_acesso (usuario_id);

-- Desafios de uso único (valem 5 minutos), para o registro e para a entrada.
CREATE TABLE desafios_webauthn (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  desafio     text NOT NULL,
  usuario_id  uuid REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo        text NOT NULL CHECK (tipo IN ('registro', 'entrada')),
  expira_em   timestamptz NOT NULL DEFAULT now() + interval '5 minutes'
);
CREATE INDEX desafios_webauthn_expira ON desafios_webauthn (expira_em);
