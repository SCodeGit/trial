CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO settings (key, value) VALUES
  ('bot_enabled', '1'),
  ('checkout_enabled', '0'),
  ('allow_promo_combinations', '0'),
  ('ai_solver_enabled', '0'),
  ('timezone', 'Africa/Accra'),
  ('website_url', 'https://scode-pq.thevaltiss.com/');

CREATE TABLE message_defaults (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  body_version INTEGER NOT NULL DEFAULT 1
);

INSERT INTO message_defaults (key, body) VALUES
  ('welcome', 'Welcome to S-Code Past Questions!\nTell me what paper you need. For example:\nGeography level 300 semester 1\ngeo hist 300 s1\nEDU 301 2024\nYou can also choose a level below.'),
  ('help', 'Send a subject, course code, level, and/or semester to find papers. For example: geo hist 300 s1.'),
  ('level_prompt', 'Choose your level.'),
  ('semester_prompt', 'Choose a semester.'),
  ('result_intro', 'Found {count} matching past questions. Showing {shown_count} at a time:\n{papers}\n{actions}'),
  ('no_results', 'I could not find matching papers. Try a course code, subject, level, or semester, or browse here: {website_url}'),
  ('paywall', 'Want the papers sent here on WhatsApp? Unlock this semester pass for {price}. Reply PAY to continue or PROMO CODE to apply a code.\nYou can also download papers free on our website: {website_url}'),
  ('registration_closed', 'Registration for the next semester is not open yet. Please check again later. You can still browse papers here: {website_url}'),
  ('email_prompt', 'To start secure checkout, reply with your email address.'),
  ('payment_started', 'Complete your payment using this secure Paystack link: {checkout_url}\nPayment reference: {reference}'),
  ('payment_pending', 'Payment is still being verified. Reply RECOVER followed by your payment reference to check again.'),
  ('payment_success', 'Your pass is active until {expiry_date}.'),
  ('payment_recovered', 'Your payment is already confirmed. Your pass is active until {expiry_date}.'),
  ('pass_scheduled', 'Your pass is ready for {semester}. Access starts {start_date} and ends {expiry_date}.'),
  ('payment_failed', 'We could not confirm that payment. No pass was issued. Reply PAY to try again.'),
  ('pass_already_active', 'Your pass for {semester} is already active until {expiry_date}.'),
  ('promo_invalid', 'That promo code is invalid, expired, or not eligible for this purchase.'),
  ('promo_applied', 'Promo code saved. Reply PAY to continue.'),
  ('bot_locked', 'The bot is temporarily unavailable. Please try again later.'),
  ('pdf_sent', 'Sending {paper_name}.'),
  ('bulk_sent', 'Sent {sent_count} of {total_count} PDF(s).'),
  ('copy_text_intro', 'Copyable text for {paper_name}:\n{text}'),
  ('text_unavailable', 'Copyable text is not available for {paper_name} yet. Please download the PDF: {pdf_url}'),
  ('diagram_warning', '\n[This paper may include a diagram. Download the PDF to view it.]'),
  ('meta_ai_handoff', 'Want help answering these questions? If Meta AI is available in your WhatsApp, copy or forward the questions to it.'),
  ('general_error', 'Something went wrong while handling that request. Please try again.'),
  ('renewal_template_notice', 'Renewal reminders use the approved WhatsApp template configured for this business account.');

CREATE TABLE messages (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO messages (key, body)
SELECT key, body FROM message_defaults;

CREATE TABLE semester_calendar (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL UNIQUE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  timezone TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (start_date <= end_date)
);

CREATE TABLE promo_codes (
  code TEXT PRIMARY KEY,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed', 'free')),
  discount_value INTEGER NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  scope TEXT NOT NULL DEFAULT 'semester_pass' CHECK (scope = 'semester_pass'),
  target_phone TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  starts_at TEXT,
  ends_at TEXT,
  max_uses INTEGER CHECK (max_uses IS NULL OR max_uses >= 1),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  reserved_count INTEGER NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  combinable INTEGER NOT NULL DEFAULT 0 CHECK (combinable IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (discount_type = 'percent' AND discount_value BETWEEN 1 AND 10000) OR
    (discount_type = 'fixed' AND discount_value >= 1) OR
    (discount_type = 'free' AND discount_value = 0)
  )
);

CREATE TABLE users (
  phone TEXT PRIMARY KEY,
  email TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE user_state (
  phone TEXT PRIMARY KEY,
  state_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE papers (
  path TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  level TEXT,
  semester TEXT,
  program TEXT,
  category TEXT NOT NULL DEFAULT 'exam',
  blob_sha TEXT NOT NULL,
  pdf_url TEXT NOT NULL,
  contains_diagram INTEGER NOT NULL DEFAULT 0 CHECK (contains_diagram IN (0, 1)),
  index_version TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX papers_level_semester ON papers(level, semester);
CREATE INDEX papers_index_version ON papers(index_version);

CREATE TABLE payments (
  reference TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  email TEXT,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas >= 0),
  currency TEXT NOT NULL CHECK (currency = 'GHS'),
  semester_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
  promo_codes_json TEXT NOT NULL DEFAULT '[]',
  checkout_url TEXT,
  notification_status TEXT NOT NULL DEFAULT 'pending' CHECK (notification_status IN ('pending', 'sending', 'sent', 'failed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);

CREATE INDEX payments_phone_status ON payments(phone, status);

CREATE TABLE passes (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  semester_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('paystack', 'promo', 'admin')),
  payment_reference TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
  granted_by TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT
);

CREATE INDEX passes_phone_semester ON passes(phone, semester_id, status);
CREATE UNIQUE INDEX passes_one_active_semester ON passes(phone, semester_id) WHERE status = 'active';

CREATE TABLE promo_reservations (
  reference TEXT NOT NULL,
  code TEXT NOT NULL,
  phone TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reference, code)
);

CREATE TRIGGER promo_reservation_limit
BEFORE INSERT ON promo_reservations
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM promo_codes
    WHERE code = NEW.code
      AND active = 1
      AND (max_uses IS NULL OR used_count + reserved_count < max_uses)
      AND (starts_at IS NULL OR julianday(starts_at) <= julianday('now'))
      AND (ends_at IS NULL OR julianday(ends_at) >= julianday('now'))
      AND (target_phone IS NULL OR target_phone = NEW.phone)
  ) THEN RAISE(ABORT, 'Promo code is inactive or has reached its usage limit') END;
END;

CREATE TRIGGER promo_reservation_insert
AFTER INSERT ON promo_reservations
BEGIN
  UPDATE promo_codes
  SET reserved_count = reserved_count + 1, updated_at = CURRENT_TIMESTAMP
  WHERE code = NEW.code;
END;

CREATE TRIGGER promo_reservation_delete
AFTER DELETE ON promo_reservations
BEGIN
  UPDATE promo_codes
  SET reserved_count = MAX(0, reserved_count - 1), updated_at = CURRENT_TIMESTAMP
  WHERE code = OLD.code;
END;

CREATE TABLE promo_redemptions (
  reference TEXT NOT NULL,
  code TEXT NOT NULL,
  phone TEXT NOT NULL,
  redeemed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reference, code)
);

CREATE TRIGGER promo_redemption_insert
AFTER INSERT ON promo_redemptions
BEGIN
  UPDATE promo_codes
  SET used_count = used_count + 1, updated_at = CURRENT_TIMESTAMP
  WHERE code = NEW.code;
  DELETE FROM promo_reservations
  WHERE reference = NEW.reference AND code = NEW.code;
END;

CREATE TABLE webhook_events (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE processed_messages (
  message_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('processing', 'completed', 'failed')),
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE inbound_rate_limits (
  phone TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  message_count INTEGER NOT NULL CHECK (message_count >= 1)
);

CREATE TABLE reminder_sends (
  phone TEXT NOT NULL,
  semester_id TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('pending', 'sent')),
  PRIMARY KEY (phone, semester_id)
);

CREATE TABLE admin_audit (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
