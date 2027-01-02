CREATE TABLE whatsapp_download_history (
  wa_id TEXT NOT NULL,
  pdf_id TEXT NOT NULL,
  first_downloaded_at TEXT NOT NULL,
  last_downloaded_at TEXT NOT NULL,
  download_count INTEGER NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  resend_count INTEGER NOT NULL DEFAULT 0 CHECK (resend_count >= 0),
  PRIMARY KEY (wa_id, pdf_id)
);

CREATE TABLE whatsapp_download_events (
  id TEXT PRIMARY KEY,
  wa_id TEXT NOT NULL,
  pdf_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('new', 'resend')),
  sent_at TEXT NOT NULL,
  local_day TEXT NOT NULL,
  is_bulk INTEGER NOT NULL DEFAULT 0 CHECK (is_bulk IN (0, 1)),
  is_premium INTEGER NOT NULL DEFAULT 0 CHECK (is_premium IN (0, 1))
);

CREATE INDEX whatsapp_download_events_student_day
  ON whatsapp_download_events(wa_id, local_day, event_type);
CREATE INDEX whatsapp_download_events_student_sent
  ON whatsapp_download_events(wa_id, sent_at, event_type);

CREATE TABLE whatsapp_send_locks (
  wa_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (wa_id, request_key)
);

CREATE TABLE whatsapp_media_cache (
  cache_key TEXT PRIMARY KEY,
  media_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
