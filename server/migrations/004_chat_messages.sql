CREATE TABLE chat_messages (
  id bigserial PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX chat_messages_match_id_id_idx
  ON chat_messages (match_id, id DESC);

ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
