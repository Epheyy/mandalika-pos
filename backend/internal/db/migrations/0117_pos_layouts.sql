-- 0117: POS layouts ("Tata Letak Kasir"). A layout is a named presentation config for the cashier
-- screen (font size, grid columns, quick buttons, ordering). Standar stays virtual until someone saves
-- it: with no row the tablet uses its built-in layout. At most one row is the default (is_default),
-- used by every outlet without an assignment; an outlet is assigned a layout through
-- outlets.pos_layout_id. New table and one nullable column, additive.
SET LOCAL lock_timeout = '5s';

CREATE TABLE pos_layouts (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text        NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  config     jsonb       NOT NULL,
  is_default boolean     NOT NULL DEFAULT false,
  version    integer     NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

CREATE UNIQUE INDEX pos_layouts_name_uq ON pos_layouts (lower(btrim(name)));
CREATE UNIQUE INDEX pos_layouts_default_uq ON pos_layouts (is_default) WHERE is_default;

-- Backstop only: the write path refuses to delete an assigned layout.
ALTER TABLE outlets
  ADD COLUMN pos_layout_id uuid REFERENCES pos_layouts (id) ON DELETE SET NULL;
