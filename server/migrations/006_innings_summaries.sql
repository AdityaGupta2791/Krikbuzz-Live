CREATE TABLE innings_summaries (
  key text PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle integer NOT NULL CHECK (cycle > 0),
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  facts_hash text NOT NULL,
  summary text NOT NULL,
  highlights jsonb NOT NULL
    CHECK (jsonb_typeof(highlights) = 'array' AND jsonb_array_length(highlights) = 3),
  source text NOT NULL CHECK (source IN ('ai', 'template')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, cycle, innings)
);

ALTER TABLE innings_summaries ENABLE ROW LEVEL SECURITY;

CREATE INDEX innings_summaries_match_cycle_idx
  ON innings_summaries (match_id, cycle DESC, innings DESC);
