-- 0118: Pencapaian Mingguan. bottle_sizes says which size labels (order_items.variant_size, exact
-- text) count as a bottle; a label with no row is "belum diatur" (not counted, listed as
-- unclassified on the report). outlet_bottle_targets holds one outlet's daily targets for one
-- month by day group (Mon-Thu, Friday, Saturday, Sunday) plus exact-date exceptions in
-- `overrides` ({"2026-10-17": 30}); version guards a concurrent save. Two new tables, additive;
-- the ERP pull never writes either.
SET LOCAL lock_timeout = '5s';

CREATE TABLE bottle_sizes (
  size             text        PRIMARY KEY,
  counts_as_bottle boolean     NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid
);

CREATE TABLE outlet_bottle_targets (
  outlet_id  uuid        NOT NULL REFERENCES outlets (id) ON DELETE CASCADE,
  month      date        NOT NULL CHECK (extract(day FROM month) = 1),
  mon_thu    integer     NOT NULL CHECK (mon_thu BETWEEN 0 AND 100000),
  friday     integer     NOT NULL CHECK (friday BETWEEN 0 AND 100000),
  saturday   integer     NOT NULL CHECK (saturday BETWEEN 0 AND 100000),
  sunday     integer     NOT NULL CHECK (sunday BETWEEN 0 AND 100000),
  overrides  jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(overrides) = 'object'),
  version    integer     NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (outlet_id, month)
);

INSERT INTO bottle_sizes (size, counts_as_bottle) VALUES
  ('100ml EXTRAIT DE PARFUM', true),
  ('100ml PARFUM INTENSE', true),
  ('110ml EXTRAIT DE PARFUM', true),
  ('110ml PARFUM INTENSE', true),
  ('120ml EXTRAIT DE PARFUM', true),
  ('120ml PARFUM INTENSE', true),
  ('110ml HAMPERS EXT', true),
  ('110ml HAMPERS PERFUME', true),
  ('120ml HAMPERS EXT', true),
  ('120ml HAMPERS PERFUME', true),
  ('15ml GIFT SET BOX', true),
  ('10ml ATOMIZER', false),
  ('15ml GLASS MAN', false),
  ('15ml GLASS WOMAN', false),
  ('15ml GLITTER', false),
  ('15ml LEATHER', false),
  ('2ml EXTRAIT DE PARFUM', false),
  ('2ml PARFUM INTENSE', false),
  ('Satuan', false)
ON CONFLICT DO NOTHING;
