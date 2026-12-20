-- CinemaVault PRO Velvet Royale 18+ D1 Schema

CREATE TABLE IF NOT EXISTS access_keys (
  key_code TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,            -- '2m' | '1y' | 'master'
  duration_days INTEGER NOT NULL,   -- 60 | 365 | 36500
  is_perpetual INTEGER NOT NULL DEFAULT 0,
  max_devices INTEGER NOT NULL DEFAULT 2,
  activated_at INTEGER,             -- unix ms on first activation
  expires_at INTEGER,               -- unix ms
  created_at INTEGER NOT NULL,
  created_by TEXT,
  note TEXT,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS key_devices (
  key_code TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_name TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (key_code, device_id)
);

CREATE TABLE IF NOT EXISTS payment_requests (
  id TEXT PRIMARY KEY,
  tg_user_id TEXT NOT NULL,
  tg_username TEXT,
  tg_first_name TEXT,
  device_id TEXT,
  plan_id TEXT NOT NULL,            -- '2m' | '1y'
  amount_usd INTEGER NOT NULL,
  card_variant TEXT,                -- 'card1' | 'card2'
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
  issued_key TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bot_config (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

INSERT OR IGNORE INTO bot_config (k, v) VALUES
  ('card_1', 'Варіант 1 (Картка UA / Monobank / Приват): налаштуйте через /setcard1 Номер_картки_та_ПІБ'),
  ('card_2', 'Варіант 2 (Міжнародна картка / Wise / Revolut / USDT): налаштуйте через /setcard2 Реквізити');

-- Autonomous Self-Healing & OTA Remote Config tables (v3.8.8+)
CREATE TABLE IF NOT EXISTS remote_config (
  config_key TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS health_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,              -- 'cron' | 'github' | 'client'
  total_checked INTEGER NOT NULL DEFAULT 0,
  healthy_count INTEGER NOT NULL DEFAULT 0,
  repaired_count INTEGER NOT NULL DEFAULT 0,
  details_json TEXT,
  created_at INTEGER NOT NULL
);
