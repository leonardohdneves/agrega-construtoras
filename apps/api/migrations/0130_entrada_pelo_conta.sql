-- Entrada direta pelo Agrega Conta: o administrador do Agrega (como "Suporte Agrega") ou o dono da empresa
-- entram no ERP por um link de uso único, válido por 60 segundos, gerado pelo Conta.
-- O usuário "Suporte Agrega" fica escondido das listas, fora do limite de usuários e não entra por senha.
ALTER TABLE usuarios ADD COLUMN suporte_agrega boolean NOT NULL DEFAULT false;

CREATE TABLE entradas_conta (
  codigo_hash text PRIMARY KEY,
  usuario_id  uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  empresa_id  uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  como        text NOT NULL CHECK (como IN ('suporte', 'dono')),
  expira_em   timestamptz NOT NULL,
  usado_em    timestamptz,
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX entradas_conta_criado ON entradas_conta (criado_em);
