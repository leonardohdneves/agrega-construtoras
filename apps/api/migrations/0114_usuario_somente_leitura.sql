-- Usuário leitor: navega pelas telas do seu perfil e dos seus módulos, mas não grava nada.
-- Quem decide é o dono ou o gestor, no cadastro de usuários. O padrão é o acesso normal.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS somente_leitura boolean NOT NULL DEFAULT false;
