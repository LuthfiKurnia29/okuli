-- OkuliStore Master Data Seed Migration (0003_seed_master.sql)
-- Idempotent seed for categories, units, and suppliers (products remain empty).

INSERT OR IGNORE INTO categories (id, name, is_active, created_at, updated_at) VALUES
  ('cat_minuman', 'Minuman', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
  ('cat_makanan', 'Makanan & Snack', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
  ('cat_sembako', 'Sembako', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
  ('cat_kebersihan', 'Kebersihan & Rumah Tangga', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
  ('cat_atk', 'Alat Tulis', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z');

INSERT OR IGNORE INTO units (id, name, is_active, created_at, updated_at) VALUES
  ('unit_pcs', 'Pcs', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
  ('unit_btl', 'Botol', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
  ('unit_pack', 'Pack', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
  ('unit_kg', 'Kg', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z'),
  ('unit_dus', 'Dus', 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z');

INSERT OR IGNORE INTO suppliers (
  id, branch_id, name, contact_name, phone, email, address, is_active, created_at, updated_at
) VALUES
  (
    'sup_segar',
    'br_main',
    'PT Segar Nusantara',
    'Pak Hendra',
    '6281234567890',
    'order@segarnusantara.id',
    'Kawasan Industri Pulogadung Blok B2',
    1,
    '2026-12-29T00:00:00.000Z',
    '2026-12-29T00:00:00.000Z'
  ),
  (
    'sup_makmur',
    'br_main',
    'CV Makmur Jaya',
    'Ibu Dewi',
    '6281987654321',
    'sales@makmurjaya.co.id',
    'Jl. Raya Bogor KM 24',
    1,
    '2026-12-29T00:00:00.000Z',
    '2026-12-29T00:00:00.000Z'
  );
