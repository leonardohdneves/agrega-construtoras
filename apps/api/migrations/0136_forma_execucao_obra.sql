-- Forma de execução da obra: contratada (uma empresa executa e é medida) ou administração direta (o próprio dono da
-- obra compra o material e usa a sua equipe). Fica vazia nas obras que já existem: nada muda para elas.
ALTER TABLE obras ADD COLUMN IF NOT EXISTS forma_execucao text CHECK (forma_execucao IN ('contratada', 'direta'));
