INSERT OR IGNORE INTO settings (key, value) VALUES
  ('ai_solver_enabled', 'false'),
  ('ai_paywall_enabled', 'false'),
  ('ai_price_pesewas', '500');

UPDATE settings
SET value = 'false'
WHERE key IN ('ai_solver_enabled', 'ai_paywall_enabled')
  AND value IN ('0', '1');

ALTER TABLE payments
  ADD COLUMN product_type TEXT NOT NULL DEFAULT 'pass'
  CHECK (product_type IN ('pass', 'ai_addon'));

CREATE TABLE ai_access (
  wa_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('manual', 'paystack_addon', 'full_package')),
  expires_at TEXT,
  payment_reference TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (wa_id, source)
);

CREATE TABLE ai_answers (
  paper_sha TEXT NOT NULL,
  question_key TEXT NOT NULL,
  answer_text TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (paper_sha, question_key)
);
