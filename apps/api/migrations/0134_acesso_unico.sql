-- Acesso único por login: cada usuário tem no máximo um acesso pessoal aberto por vez.
-- O cookie leva o código do acesso (sid); aqui fica só o hash dele, como nos demais códigos do sistema. Sem IP.
CREATE TABLE acessos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sid_hash          text NOT NULL UNIQUE,
  usuario_id        uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  empresa_id        uuid REFERENCES empresas(id) ON DELETE CASCADE,
  -- 'suporte' é a entrada do Suporte Agrega pelo Agrega Conta: fica fora da regra de um acesso por vez.
  tipo              text NOT NULL CHECK (tipo IN ('pessoal', 'suporte')),
  como_entrou       text NOT NULL CHECK (como_entrou IN ('senha', 'biometria', 'convite', 'agrega_conta', 'suporte')),
  aparelho          text,
  aberto_em         timestamptz NOT NULL DEFAULT now(),
  ultimo_uso        timestamptz NOT NULL DEFAULT now(),
  encerrado_em      timestamptz,
  motivo            text CHECK (motivo IN ('saiu', 'sem_uso', 'novo_login', 'administrador', 'senha_nova', 'desativado', 'derrubado')),
  encerrado_por_id  uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  CHECK ((encerrado_em IS NULL) = (motivo IS NULL))
);
CREATE UNIQUE INDEX acessos_um_aberto_por_usuario ON acessos (usuario_id) WHERE tipo = 'pessoal' AND encerrado_em IS NULL;
CREATE INDEX acessos_empresa ON acessos (empresa_id, aberto_em DESC);
CREATE INDEX acessos_usuario ON acessos (usuario_id, aberto_em DESC);

-- Tentativas barradas: a senha (ou a biometria) estava certa, mas o login já estava em uso em outro aparelho.
CREATE TABLE acessos_barrados (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id        uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  empresa_id        uuid REFERENCES empresas(id) ON DELETE CASCADE,
  como_entrou       text NOT NULL CHECK (como_entrou IN ('senha', 'biometria', 'convite', 'agrega_conta')),
  aparelho          text,
  aparelho_em_uso   text,
  criado_em         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX acessos_barrados_empresa ON acessos_barrados (empresa_id, criado_em DESC);
