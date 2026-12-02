-- 0109: customer rating problem tags (1-3 stars). Widens the allowed tag codes from the four
-- praise tags (0103) to those plus five problem tags. The 0103 inline column CHECK carries
-- Postgres's default name order_ratings_tags_check; DROP without IF EXISTS so a wrong name fails
-- loudly instead of leaving the old, narrower CHECK in place. The wider CHECK keeps the same name,
-- so a later migration that widens it again drops order_ratings_tags_check too.
SET LOCAL lock_timeout = '5s';

ALTER TABLE order_ratings DROP CONSTRAINT order_ratings_tags_check;
ALTER TABLE order_ratings ADD CONSTRAINT order_ratings_tags_check
  CHECK (tags <@ ARRAY['ramah','membantu','paham_produk','cepat',
                       'kurang_ramah','kurang_membantu','kurang_paham_produk','lama_menunggu','produk_tidak_sesuai']::text[]);
