CREATE TABLE matches (
  id text PRIMARY KEY,
  title text NOT NULL,
  teams jsonb NOT NULL,
  last_seq integer NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  cycle integer NOT NULL DEFAULT 1 CHECK (cycle >= 1),
  script_pos integer NOT NULL DEFAULT 0 CHECK (script_pos >= 0),
  state jsonb NOT NULL
);

CREATE TABLE balls (
  match_id text NOT NULL REFERENCES matches(id),
  seq integer NOT NULL CHECK (seq >= 1),
  cycle integer NOT NULL CHECK (cycle >= 1),
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no smallint NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  payload jsonb NOT NULL,
  commentary text NOT NULL,
  commentary_source text NOT NULL CHECK (commentary_source IN ('ai', 'template')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX balls_match_cycle_innings_over_idx
  ON balls (match_id, cycle, innings, over_no);

CREATE INDEX balls_created_at_idx
  ON balls (created_at);

ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE balls ENABLE ROW LEVEL SECURITY;
