-- Cadastro de unidades da empresa: referência das listas de unidade em todo o sistema. Os itens continuam guardando
-- a sigla em texto (tabelas SINAPI e importações trazem o que vier); o cadastro padroniza o que se escolhe nas telas.
CREATE TABLE unidades (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id  uuid NOT NULL REFERENCES empresas(id),
  sigla       text NOT NULL CHECK (length(btrim(sigla)) BETWEEN 1 AND 20),
  nome        text NOT NULL DEFAULT '',
  apelidos    text[] NOT NULL DEFAULT '{}',
  ativo       boolean NOT NULL DEFAULT true,
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX unidades_sigla ON unidades (empresa_id, lower(btrim(sigla)));
