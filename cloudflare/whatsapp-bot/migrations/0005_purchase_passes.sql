INSERT INTO settings (key, value)
VALUES ('pass_lock_enabled', '1')
ON CONFLICT(key) DO NOTHING;

DROP INDEX IF EXISTS passes_one_active_semester;
DROP INDEX IF EXISTS passes_phone_semester;

ALTER TABLE passes RENAME TO passes_legacy;

CREATE TABLE passes (
  id TEXT PRIMARY KEY,
  wa_id TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('100', '200', '300', '400')),
  semester TEXT NOT NULL CHECK (semester IN ('1', '2', 'ALL')),
  semester_id TEXT,
  expires_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('paystack', 'promo', 'admin')),
  payment_reference TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
  granted_by TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT
);

INSERT INTO passes
  (id, wa_id, level, semester, semester_id, expires_at, source, payment_reference,
   status, granted_by, reason, created_at, revoked_at)
SELECT
  old.id || '-legacy-' || levels.level,
  old.phone,
  levels.level,
  'ALL',
  old.semester_id,
  CASE
    WHEN calendar.end_date IS NOT NULL THEN calendar.end_date || 'T23:59:59.999Z'
    ELSE strftime('%Y-%m-%dT%H:%M:%fZ', old.created_at, '+4 months')
  END,
  old.source,
  old.payment_reference,
  old.status,
  old.granted_by,
  old.reason,
  old.created_at,
  old.revoked_at
FROM passes_legacy AS old
LEFT JOIN semester_calendar AS calendar ON calendar.id = old.semester_id
CROSS JOIN (
  SELECT '100' AS level UNION ALL
  SELECT '200' UNION ALL
  SELECT '300' UNION ALL
  SELECT '400'
) AS levels;

DROP TABLE passes_legacy;
CREATE INDEX passes_access_lookup ON passes(wa_id, level, semester, status, expires_at);
CREATE UNIQUE INDEX passes_payment_product_once
  ON passes(payment_reference, level, semester)
  WHERE payment_reference IS NOT NULL;

DROP INDEX IF EXISTS payments_phone_status;
ALTER TABLE payments RENAME TO payments_legacy;

CREATE TABLE payments (
  reference TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  email TEXT,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas >= 0),
  currency TEXT NOT NULL CHECK (currency = 'GHS'),
  semester_id TEXT,
  level TEXT CHECK (level IS NULL OR level IN ('100', '200', '300', '400')),
  semester TEXT CHECK (semester IS NULL OR semester IN ('1', '2', 'ALL')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
  promo_codes_json TEXT NOT NULL DEFAULT '[]',
  checkout_url TEXT,
  notification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (notification_status IN ('pending', 'sending', 'sent', 'failed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL,
  paid_at TEXT,
  pass_expires_at TEXT
);

INSERT INTO payments
  (reference, phone, email, amount_pesewas, currency, semester_id, level, semester,
   status, promo_codes_json, checkout_url, notification_status, created_at, updated_at,
   expires_at, paid_at, pass_expires_at)
SELECT
  old.reference,
  old.phone,
  old.email,
  old.amount_pesewas,
  old.currency,
  old.semester_id,
  NULL,
  NULL,
  old.status,
  old.promo_codes_json,
  old.checkout_url,
  old.notification_status,
  old.created_at,
  old.updated_at,
  old.expires_at,
  CASE WHEN old.status = 'paid' THEN COALESCE(old.updated_at, old.created_at) ELSE NULL END,
  CASE
    WHEN old.status <> 'paid' THEN NULL
    WHEN calendar.end_date IS NOT NULL THEN calendar.end_date || 'T23:59:59.999Z'
    ELSE strftime('%Y-%m-%dT%H:%M:%fZ', old.created_at, '+4 months')
  END
FROM payments_legacy AS old
LEFT JOIN semester_calendar AS calendar ON calendar.id = old.semester_id;

DROP TABLE payments_legacy;
CREATE INDEX payments_phone_status ON payments(phone, status);
CREATE TABLE download_locks (
  wa_id TEXT PRIMARY KEY,
  lock_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

UPDATE message_defaults
SET body = 'Checkout is not open right now. You can still browse papers here: {website_url}'
WHERE key = 'registration_closed';

UPDATE messages
SET body = (SELECT body FROM message_defaults WHERE key = 'registration_closed')
WHERE key = 'registration_closed'
  AND instr(body, 'Registration for the next semester is not open yet.') = 1;
