-- OkuliStore D1 Seed Migration (0002_seed.sql)
-- Demo users only (products intentionally left empty):
--   sari  / owner123  (OWNER)
--   budi  / gudang123 (ADMIN_GUDANG)
--   rina  / kasir123  (KASIR)

INSERT OR IGNORE INTO branches (
  id, code, name, address, phone, is_active, created_at, updated_at
) VALUES (
  'br_main',
  'OKL-01',
  'OkuliStore Pusat',
  'Jl. Merdeka No. 88, Jakarta Pusat',
  '021-5550199',
  1,
  '2026-12-29T00:00:00.000Z',
  '2026-12-29T00:00:00.000Z'
);

INSERT OR IGNORE INTO users (
  id, branch_id, username, password_hash, full_name, role, is_active, created_at, updated_at
) VALUES
  (
    'usr_owner',
    'br_main',
    'sari',
    '$2b$10$eAUQA.wLS/vdwd9ek05wYOQA/bGhJINe7Fri0vCuQ2GYk20JW558m',
    'Sari (Owner)',
    'OWNER',
    1,
    '2026-12-29T00:00:00.000Z',
    '2026-12-29T00:00:00.000Z'
  ),
  (
    'usr_admin',
    'br_main',
    'budi',
    '$2b$10$37fMiaIpX6dWvaOhlFF0ZOrutciJASy/548.lUwmF5Ai1DqfPZLji',
    'Budi (Admin Gudang)',
    'ADMIN_GUDANG',
    1,
    '2026-12-29T00:00:00.000Z',
    '2026-12-29T00:00:00.000Z'
  ),
  (
    'usr_kasir',
    'br_main',
    'rina',
    '$2b$10$fZTzI80dWsUyBEQVX10AXO5NVayVq0ojxlj/ceRhv0zO8mPgTSFrW',
    'Rina (Kasir)',
    'KASIR',
    1,
    '2026-12-29T00:00:00.000Z',
    '2026-12-29T00:00:00.000Z'
  );
