CREATE TABLE commentary_cache (
  key text PRIMARY KEY,
  body text NOT NULL,
  model text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE commentary_cache ENABLE ROW LEVEL SECURITY;

ALTER TABLE balls ADD COLUMN commentary_key text;

CREATE INDEX balls_commentary_key_template_idx
  ON balls (commentary_key)
  WHERE commentary_key IS NOT NULL AND commentary_source = 'template';
