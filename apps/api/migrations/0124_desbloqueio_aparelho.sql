-- Desbloqueio do aparelho (bloqueio após 30 min sem uso): desafio próprio, de uso único.
ALTER TABLE desafios_webauthn DROP CONSTRAINT IF EXISTS desafios_webauthn_tipo_check;
ALTER TABLE desafios_webauthn ADD CONSTRAINT desafios_webauthn_tipo_check CHECK (tipo IN ('registro', 'entrada', 'desbloqueio'));
