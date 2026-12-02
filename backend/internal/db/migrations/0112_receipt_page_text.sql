-- 0112: admin-editable texts of the public digital receipt page (Halaman Struk Digital).
-- receipt_page NULL = every text is the built-in default; keys missing from the object fall back to
-- the defaults too, so fields added later need no migration. receipt_page_version is the optimistic
-- lock of the Backoffice editor.
SET LOCAL lock_timeout = '5s';

ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS receipt_page jsonb
  CHECK (receipt_page IS NULL OR jsonb_typeof(receipt_page) = 'object');
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS receipt_page_version integer NOT NULL DEFAULT 0;
