-- Chave de acompanhamento da obra: somente leitura, usada pelo Agrega Incorporadoras para ler o avanço físico.
-- Só o hash fica guardado (a chave aparece uma vez, ao ser gerada). Uma chave ativa por obra; gerar outra revoga a anterior.
CREATE TABLE obra_chaves_acompanhamento (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id     uuid NOT NULL REFERENCES empresas(id),
  obra_id        uuid NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
  chave_hash     text NOT NULL UNIQUE,
  prefixo        text NOT NULL,
  criada_por_id  uuid REFERENCES usuarios(id),
  criada_em      timestamptz NOT NULL DEFAULT now(),
  ultimo_uso_em  timestamptz,
  revogada_em    timestamptz
);
CREATE UNIQUE INDEX obra_chaves_acompanhamento_ativa ON obra_chaves_acompanhamento (obra_id) WHERE revogada_em IS NULL;
