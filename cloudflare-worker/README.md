# CinemaVault PRO — Velvet Royale 18+ Cloudflare Worker & Telegram Bot

## 1. Налаштування Cloudflare Worker (за 3 хвилини)

```bash
cd cloudflare-worker
npm install
npx wrangler login
npx wrangler d1 create cinemavault-vip
```

Скопіюйте `database_id` у `wrangler.toml`, а потім ініціалізуйте таблиці:

```bash
npm run db:init
```

## 2. Підключення Telegram-бота

1. Створіть бота через `@BotFather` у Telegram (або використайте існуючого) і отримайте `TELEGRAM_BOT_TOKEN`.
2. Впишіть `TELEGRAM_BOT_USERNAME` та ваш `ADMIN_CHAT_ID` у `wrangler.toml`.
3. Збережіть токен як секрет і задеплойте Worker:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npm run deploy
```

4. Прив'яжіть webhook до вашого Worker URL:

```bash
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<YOUR-WORKER-SUBDOMAIN>.workers.dev/telegram/webhook"
```

## 3. Адмін-команди прямо в Telegram-боті

- `/setcard1 <Номер картки Monobank / Приват та ПІБ>` — задати Варіант оплати №1
- `/setcard2 <Реквізити другої картки / міжнародної>` — задати Варіант оплати №2
- `/gen 60` — згенерувати ключ на 2 місяці вручну
- `/gen 365` — згенерувати ключ на 1 рік вручну
- `/revoke <KEY>` — заблокувати ключ
- `/stats` — переглянути статистику виданих і активованих ключів
