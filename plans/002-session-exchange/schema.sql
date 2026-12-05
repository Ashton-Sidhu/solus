



CREATE TABLE session_message (
  message_id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL,
  seat_user_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('instruction', 'result', 'question')),
  sender_session_id TEXT,
  recipient_session_id TEXT NOT NULL,
  reply_session_id TEXT,
  text TEXT,
  options_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(options_json)),
  source_message_id TEXT REFERENCES session_message(message_id),
  consumed_by_message_id TEXT,
  state TEXT NOT NULL CHECK (state IN (
    'queued', 'running', 'consumed', 'completed', 'failed', 'cancelled'
  )),
  attempt_no INTEGER NOT NULL DEFAULT 0 CHECK (attempt_no >= 0),
  provider TEXT,
  execution_json TEXT CHECK (execution_json IS NULL OR json_valid(execution_json)),
  provider_thread_id TEXT,
  provider_turn_id TEXT,
  result_text TEXT,
  error_text TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  settled_at INTEGER,
  CHECK (kind != 'result' OR (text IS NULL AND source_message_id IS NOT NULL AND reply_session_id IS NULL)),
  CHECK (kind != 'question' OR source_message_id IS NOT NULL),
  CHECK (state != 'consumed' OR consumed_by_message_id IS NOT NULL),
  CHECK (state NOT IN ('consumed', 'completed', 'failed', 'cancelled') OR settled_at IS NOT NULL),
  CHECK (state NOT IN ('running', 'completed', 'failed') OR (attempt_no > 0 AND provider IS NOT NULL AND started_at IS NOT NULL))
);


CREATE INDEX message_unfinished
  ON session_message(recipient_session_id, created_at, message_id)
  WHERE state IN ('queued', 'running');
CREATE UNIQUE INDEX message_one_turn_per_session ON session_message(recipient_session_id)
  WHERE state = 'running';
CREATE INDEX message_consumed_by ON session_message(consumed_by_message_id)
  WHERE consumed_by_message_id IS NOT NULL;
CREATE INDEX message_by_sender ON session_message(sender_session_id, created_at)
  WHERE sender_session_id IS NOT NULL;
