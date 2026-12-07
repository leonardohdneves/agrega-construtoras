-- Perfil terceirizado: o prestador vê só as ordens de serviço dos contratos ligados ao usuário dele.
ALTER TYPE perfil ADD VALUE IF NOT EXISTS 'terceirizado';

CREATE TABLE usuarios_contratos (
  usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  contrato_id uuid NOT NULL REFERENCES contratos(id) ON DELETE CASCADE,
  PRIMARY KEY (usuario_id, contrato_id)
);

-- Retorno do terceirizado sobre a OS. Quem conclui continua sendo a engenharia.
ALTER TABLE canteiro_os
  ADD COLUMN visualizada_em timestamptz,
  ADD COLUMN problema text,
  ADD COLUMN conclusao_informada_em timestamptz,
  ADD COLUMN conclusao_observacao text;
