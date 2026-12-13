-- Envio do relatório de visita ao e-mail do cliente: contato do cliente na obra, link público do relatório e histórico de envios.
ALTER TABLE obras
  ADD COLUMN cliente_contato_nome  text,
  ADD COLUMN cliente_contato_email text;

ALTER TABLE obra_visitas
  ADD COLUMN relatorio_token        text UNIQUE,
  ADD COLUMN relatorio_token_expira timestamptz;

CREATE TABLE visita_envios (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id  uuid NOT NULL REFERENCES empresas(id),
  visita_id   uuid NOT NULL REFERENCES obra_visitas(id) ON DELETE CASCADE,
  usuario_id  uuid REFERENCES usuarios(id),
  para        text[] NOT NULL,
  copia_para  text,
  assunto     text NOT NULL,
  mensagem    text,
  situacao    text NOT NULL CHECK (situacao IN ('enviado', 'falhou')),
  enviado_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visita_envios_visita ON visita_envios (visita_id, enviado_em DESC);
