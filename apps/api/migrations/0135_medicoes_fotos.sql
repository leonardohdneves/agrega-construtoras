-- Fotos da medição (o que o fiscal viu na obra): a imagem já vem reduzida do navegador (JPEG ou PNG, até 2 MB),
-- guardada no próprio banco, como nas fotos do RDO. Guarda também quem enviou e quando.
CREATE TABLE medicoes_fotos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id      uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  medicao_id      uuid NOT NULL REFERENCES medicoes(id) ON DELETE CASCADE,
  ordem           integer NOT NULL DEFAULT 0,
  legenda         text,
  tipo            text NOT NULL CHECK (tipo IN ('image/jpeg', 'image/png')),
  conteudo        bytea NOT NULL,
  enviado_por_id  uuid REFERENCES usuarios(id),
  criado_em       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX medicoes_fotos_medicao ON medicoes_fotos (medicao_id);
