-- Custos indiretos como planilha (EAP) montada com serviços (composições) do banco da obra, como o custo direto.
-- Substitui a lista digitada (obra_custos_indiretos), que ainda não tinha dados em uso.
DROP TABLE IF EXISTS obra_custos_indiretos;

CREATE TABLE indireto_nos (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_id    uuid NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
  pai_id     uuid REFERENCES indireto_nos(id) ON DELETE CASCADE,
  nivel      text NOT NULL CHECK (nivel IN ('obra', 'etapa', 'subetapa', 'tarefa')),
  codigo     text NOT NULL,
  descricao  text NOT NULL,
  criado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (obra_id, codigo)
);

CREATE TABLE indireto_itens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  obra_id      uuid NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
  no_id        uuid NOT NULL UNIQUE REFERENCES indireto_nos(id) ON DELETE CASCADE,
  obra_item_id uuid NOT NULL REFERENCES obra_itens(id) ON DELETE RESTRICT,
  quantidade   numeric(16,4) NOT NULL CHECK (quantidade > 0),
  ordem        integer NOT NULL DEFAULT 0,
  criado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX indireto_itens_obra ON indireto_itens (obra_id);
CREATE INDEX indireto_itens_item ON indireto_itens (obra_item_id);

-- Mesma regra do orçamento: só serviço (composição) da própria obra, lançado numa Tarefa da própria obra.
CREATE OR REPLACE FUNCTION indireto_so_servicos() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item record;
  no record;
BEGIN
  SELECT obra_id, tipo INTO item FROM obra_itens WHERE id = NEW.obra_item_id;
  IF item.obra_id IS DISTINCT FROM NEW.obra_id THEN
    RAISE EXCEPTION 'Este serviço não está na obra.' USING ERRCODE = 'check_violation', CONSTRAINT = 'indireto_item_da_obra';
  END IF;
  IF item.tipo <> 'composicao' THEN
    RAISE EXCEPTION 'Só serviços (composições) da obra entram no custo indireto.' USING ERRCODE = 'check_violation', CONSTRAINT = 'indireto_so_servicos';
  END IF;
  SELECT obra_id, nivel INTO no FROM indireto_nos WHERE id = NEW.no_id;
  IF no.obra_id IS DISTINCT FROM NEW.obra_id OR no.nivel IS DISTINCT FROM 'tarefa' THEN
    RAISE EXCEPTION 'O serviço é lançado numa linha de Tarefa da própria obra.' USING ERRCODE = 'check_violation', CONSTRAINT = 'indireto_na_tarefa';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER indireto_so_servicos
  BEFORE INSERT OR UPDATE OF obra_item_id, obra_id, no_id ON indireto_itens
  FOR EACH ROW EXECUTE FUNCTION indireto_so_servicos();
