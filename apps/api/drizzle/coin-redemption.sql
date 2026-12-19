-- Existing point redemptions retain their original cost and unit.
ALTER TYPE transaction_type ADD VALUE IF NOT EXISTS 'coin_spend';
ALTER TABLE point_redemptions ADD COLUMN IF NOT EXISTS cost_coins integer
  CHECK (cost_coins > 0 AND cost_points = 0);
