CREATE TABLE predictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  match_id text NOT NULL REFERENCES matches(id),
  cycle integer NOT NULL CHECK (cycle >= 1),
  innings smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no smallint NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points smallint CHECK (points IN (0, 3, 10)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, cycle, innings, over_no)
);

CREATE INDEX predictions_match_cycle_innings_over_unscored_idx
  ON predictions (match_id, cycle, innings, over_no)
  WHERE points IS NULL;

CREATE INDEX predictions_match_leaderboard_idx
  ON predictions (match_id, user_id)
  WHERE points IS NOT NULL;

ALTER TABLE predictions ENABLE ROW LEVEL SECURITY;
