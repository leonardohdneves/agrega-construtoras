-- Quem enviou cada documento para aprovação. Quem criou ou enviou não aprova o próprio documento (só o dono pode).
-- A autorização de pagamento é enviada ao ser criada: vale o criado_por_id dela.
ALTER TABLE pedidos_compra ADD COLUMN IF NOT EXISTS enviado_aprovacao_por_id uuid REFERENCES usuarios(id);
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS enviado_aprovacao_por_id uuid REFERENCES usuarios(id);
ALTER TABLE medicoes ADD COLUMN IF NOT EXISTS enviado_aprovacao_por_id uuid REFERENCES usuarios(id);
