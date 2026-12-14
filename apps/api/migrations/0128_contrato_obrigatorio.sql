-- Contrato com o cliente obrigatório para todo serviço (obra, acompanhamento por visitas, laudo).
-- O contrato nasce da proposta aceita ou é cadastrado direto (serviço fechado fora do sistema, contrato em papel).
ALTER TABLE contratos_cliente ALTER COLUMN proposta_id DROP NOT NULL;
ALTER TABLE contratos_cliente
  ADD COLUMN origem      text NOT NULL DEFAULT 'proposta' CHECK (origem IN ('proposta', 'direto')),
  ADD COLUMN data_inicio date,
  ADD COLUMN data_fim    date,
  ADD COLUMN observacoes text;
ALTER TABLE contratos_cliente ADD CONSTRAINT contratos_cliente_origem_proposta CHECK (origem = 'direto' OR proposta_id IS NOT NULL);

-- Arquivo do contrato assinado (PDF ou foto), guardado no banco como os anexos de laudos.
CREATE TABLE contratos_cliente_anexos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id     uuid NOT NULL REFERENCES empresas(id),
  contrato_id    uuid NOT NULL REFERENCES contratos_cliente(id) ON DELETE CASCADE,
  nome           text NOT NULL,
  tipo           text NOT NULL CHECK (tipo IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  tamanho        integer NOT NULL,
  conteudo       bytea NOT NULL,
  criado_por_id  uuid REFERENCES usuarios(id),
  criado_em      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contratos_cliente_anexos_contrato ON contratos_cliente_anexos (contrato_id, criado_em);

ALTER TABLE laudos ADD COLUMN contrato_cliente_id uuid REFERENCES contratos_cliente(id);

-- Regra por empresa: as existentes têm 30 dias de transição para regularizar as obras antigas.
ALTER TABLE empresas
  ADD COLUMN contrato_obrigatorio boolean NOT NULL DEFAULT false,
  ADD COLUMN contrato_prazo_ate   date;
UPDATE empresas SET contrato_obrigatorio = true, contrato_prazo_ate = current_date + 30;
