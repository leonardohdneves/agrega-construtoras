-- Ambiente de teste: uma empresa só, do próprio Agrega, para o administrador do sistema experimentar o ERP.
-- Não tem vínculo com o Agrega Conta, não gera cobrança e não aparece nas listas de clientes. Desligar é `ativo = false`: os dados ficam.
ALTER TABLE empresas ADD COLUMN ambiente_teste boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX empresas_um_ambiente_teste ON empresas (ambiente_teste) WHERE ambiente_teste;

-- O acesso do administrador do sistema que está dentro do ambiente de teste. Vale para o acesso, não para o usuário: quem entra de novo entra fora dele.
ALTER TABLE acessos ADD COLUMN ambiente_teste boolean NOT NULL DEFAULT false;
ALTER TABLE acessos DROP CONSTRAINT acessos_motivo_check;
ALTER TABLE acessos ADD CONSTRAINT acessos_motivo_check
  CHECK (motivo IN ('saiu', 'sem_uso', 'novo_login', 'administrador', 'senha_nova', 'desativado', 'derrubado', 'teste_desligado'));
