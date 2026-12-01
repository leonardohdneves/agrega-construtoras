-- Um usuário pode acumular um segundo perfil (só perfis cujo acesso é definido por módulos). As permissões se somam.
ALTER TABLE usuarios ADD COLUMN perfil_secundario perfil
  CHECK (perfil_secundario IS NULL OR (perfil_secundario <> perfil
    AND perfil_secundario::text IN ('comprador', 'financeiro', 'administrativo', 'vendedor', 'orcamentista')
    AND perfil::text IN ('comprador', 'financeiro', 'administrativo', 'vendedor', 'orcamentista')));
