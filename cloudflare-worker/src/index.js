/**
 * CinemaVault PRO — VIP Кінозал 18+ Cloudflare Worker
 * Handles:
 *  1) Subscription Key Activation, Verification & Device Binding (D1)
 *  2) Payment Card Config (2 Variants), Client Payment Requests & Auto-Unlock Polling
 *  3) Admin Private Telegram Alerts (1-click signed approve links — clients NEVER enter your personal bot)
 *  4) Direct Full-Length 18+ Movie & Adult Animation Catalog + Stream Extraction
 */

const MASTER_KEY_SHA256 = '8e7f2726d07f30b311eff188461a5efc1abfca34944186244eb5d25d0a87dc6e';
const FRIEND_TEST_KEY_SHA256 = '751bee34db35b449b713670575844fe1189462bf13d30476d4f3360fe46c56ed';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Id',
};

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function htmlRes(html, status = 200) {
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '').trim()));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signAdminAction(secret, payload) {
  return sha256Hex(`${secret || 'cv-admin-fallback'}|${payload}`);
}

function generateVipKeyCode(planId) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = (len) => {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  };
  const prefix = planId === '1y' ? 'CV-VIP1Y' : 'CV-VIP2M';
  return `${prefix}-${rand(4)}-${rand(4)}`;
}

async function tgCallWithToken(token, method, payload) {
  if (!token) return null;
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => null);
}

async function tgCall(env, method, payload) {
  return tgCallWithToken(env.TELEGRAM_BOT_TOKEN, method, payload);
}

function cleanPublicConfigValue(val) {
  const s = String(val || '').trim();
  if (!s || /налаштуйте через/i.test(s)) return '';
  return s;
}

async function getBotConfig(env, key, fallback = '') {
  if (!env.DB) return fallback;
  const row = await env.DB.prepare('SELECT v FROM bot_config WHERE k = ?').bind(key).first();
  return row?.v || fallback;
}

async function setBotConfig(env, key, value) {
  if (!env.DB) return;
  await env.DB.prepare('INSERT OR REPLACE INTO bot_config (k, v) VALUES (?, ?)')
    .bind(key, value)
    .run();
}

async function issueAccessKey(env, planId, createdBy, note = '') {
  const durationDays = planId === '1y' ? 365 : 60;
  const keyCode = generateVipKeyCode(planId);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO access_keys
      (key_code, plan_id, duration_days, is_perpetual, max_devices, created_at, created_by, note)
     VALUES (?, ?, ?, 0, 2, ?, ?, ?)`
  )
    .bind(keyCode, planId, durationDays, now, String(createdBy || 'admin'), note)
    .run();
  return { keyCode, durationDays, planId };
}

// ─────────────────────── VIP KEY API ───────────────────────

async function handleActivateOrVerify(request, env, isActivate) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonRes({ ok: false, valid: false, error: 'Некоректний JSON' }, 400);
  }

  const rawKey = String(body.key || '').trim();
  const deviceId = String(body.deviceId || 'default-device').trim().slice(0, 80);
  const deviceName = String(body.deviceName || 'CinemaVault Device').trim().slice(0, 80);

  if (!rawKey) {
    return jsonRes({ ok: false, valid: false, error: 'Введіть ключ доступу' }, 400);
  }

  const hash = await sha256Hex(rawKey);
  if (hash === MASTER_KEY_SHA256 || hash === FRIEND_TEST_KEY_SHA256) {
    const isFriend = hash === FRIEND_TEST_KEY_SHA256;
    return jsonRes({
      ok: true,
      valid: true,
      planId: 'master',
      planLabel: isFriend ? 'VIP FRIEND • Тестовий доступ' : 'VIP MASTER • Вічний доступ',
      isPerpetual: true,
      daysRemaining: 99999,
      expiresAt: null,
    });
  }

  if (!env.DB) {
    return jsonRes({ ok: false, valid: false, error: 'База даних D1 не підключена' }, 500);
  }

  const normalizedKey = rawKey.toUpperCase();
  const row = await env.DB.prepare('SELECT * FROM access_keys WHERE key_code = ?')
    .bind(normalizedKey)
    .first();

  if (!row) {
    return jsonRes({ ok: false, valid: false, error: 'Ключ не знайдено. Перевірте правильність.' }, 404);
  }
  if (row.revoked) {
    return jsonRes({ ok: false, valid: false, error: 'Цей ключ заблоковано адміністратором.' }, 403);
  }

  const now = Date.now();
  let activatedAt = row.activated_at;
  let expiresAt = row.expires_at;

  const existingDevice = await env.DB.prepare(
    'SELECT * FROM key_devices WHERE key_code = ? AND device_id = ?'
  )
    .bind(normalizedKey, deviceId)
    .first();

  if (!existingDevice) {
    const devCountRow = await env.DB.prepare(
      'SELECT COUNT(*) as cnt FROM key_devices WHERE key_code = ?'
    )
      .bind(normalizedKey)
      .first();
    const count = Number(devCountRow?.cnt || 0);
    const maxDevices = Math.max(2, Number(row.max_devices || 2));
    if (count >= maxDevices) {
      return jsonRes(
        {
          ok: false,
          valid: false,
          error: `Ліміт пристроїв (${maxDevices} пристрої на 1 ключ) вичерпано.`,
        },
        403
      );
    }
    if (!isActivate && !activatedAt) {
      return jsonRes({ ok: false, valid: false, error: 'Ключ ще не активовано.' }, 403);
    }
    await env.DB.prepare(
      'INSERT INTO key_devices (key_code, device_id, device_name, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(normalizedKey, deviceId, deviceName, now, now)
      .run();
  } else {
    await env.DB.prepare(
      'UPDATE key_devices SET last_seen_at = ?, device_name = ? WHERE key_code = ? AND device_id = ?'
    )
      .bind(now, deviceName, normalizedKey, deviceId)
      .run();
  }

  if (!activatedAt) {
    activatedAt = now;
    expiresAt = now + Number(row.duration_days || 60) * 24 * 60 * 60 * 1000;
    await env.DB.prepare(
      'UPDATE access_keys SET activated_at = ?, expires_at = ? WHERE key_code = ?'
    )
      .bind(activatedAt, expiresAt, normalizedKey)
      .run();
  }

  if (!row.is_perpetual && expiresAt && now > expiresAt) {
    return jsonRes({
      ok: false,
      valid: false,
      expired: true,
      expiresAt,
      error: 'Термін дії вашого VIP-ключа закінчився. Продовжіть абонемент.',
    });
  }

  const msLeft = row.is_perpetual ? 99999 * 86400000 : Math.max(0, (expiresAt || now) - now);
  const daysRemaining = Math.max(1, Math.ceil(msLeft / 86400000));

  return jsonRes({
    ok: true,
    valid: true,
    planId: row.plan_id,
    planLabel: row.plan_id === '1y' ? 'VIP • 1 Рік' : 'VIP • 2 Місяці',
    isPerpetual: Boolean(row.is_perpetual),
    maxDevices: Math.max(2, Number(row.max_devices || 2)),
    activatedAt,
    expiresAt,
    daysRemaining,
  });
}

// ─────────────────────── IN-APP PAYMENT REQUEST & 1-CLICK ADMIN APPROVAL ───────────────────────

async function handleCreatePaymentRequest(request, env, originUrl) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonRes({ ok: false, error: 'Некоректний запит' }, 400);
  }

  const planId = body.planId === '1y' ? '1y' : '2m';
  const cardVariant = body.cardVariant === 'card2' ? 'card2' : 'card1';
  const contact = String(body.contact || '').trim().slice(0, 120);
  const note = String(body.note || '').trim().slice(0, 200);
  const deviceId = String(body.deviceId || '').trim().slice(0, 80);

  if (!contact && !note) {
    return jsonRes(
      { ok: false, error: 'Вкажіть ваш Telegram (@нік) або час/деталі оплати.' },
      400
    );
  }

  const reqId = `REQ-${Date.now().toString(36).toUpperCase()}`;
  const amountUsd = planId === '1y' ? 50 : 10;
  const now = Date.now();

  if (env.DB) {
    await env.DB.prepare(
      `INSERT INTO payment_requests
        (id, tg_user_id, tg_username, tg_first_name, device_id, plan_id, amount_usd, card_variant, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    )
      .bind(reqId, contact || 'in-app', contact, note, deviceId, planId, amountUsd, cardVariant, now, now)
      .run();
  }

  const adminId = String(env.ADMIN_CHAT_ID || '420594878');
  const secret = env.ADMIN_SECRET || env.TELEGRAM_BOT_TOKEN || 'cv-secret';
  const sig2m = await signAdminAction(secret, `${reqId}:approve_2m`);
  const sig1y = await signAdminAction(secret, `${reqId}:approve_1y`);
  const sigRej = await signAdminAction(secret, `${reqId}:reject`);

  const link2m = `${originUrl}/admin/action?req=${encodeURIComponent(reqId)}&op=approve_2m&sig=${sig2m}`;
  const link1y = `${originUrl}/admin/action?req=${encodeURIComponent(reqId)}&op=approve_1y&sig=${sig1y}`;
  const linkRej = `${originUrl}/admin/action?req=${encodeURIComponent(reqId)}&op=reject&sig=${sigRej}`;

  await tgCall(env, 'sendMessage', {
    chat_id: adminId,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    text: [
      `🎬 <b>НОВА ОПЛАТА В VIP КІНОЗАЛ 18+ (${reqId})</b>`,
      `💰 Тариф: <b>${planId === '1y' ? '1 рік ($50)' : '2 місяці ($10)'}</b>`,
      `💳 Варіант картки: <b>${cardVariant === 'card2' ? 'Картка №2' : 'Картка №1'}</b>`,
      `👤 Контакт клієнта: <code>${escapeHtml(contact || 'не вказано')}</code>`,
      note ? `📝 Примітка/час: <code>${escapeHtml(note)}</code>` : '',
      '',
      `👉 <a href="${link2m}">✅ ПІДТВЕРДИТИ 2 МІС ($10)</a>`,
      `👉 <a href="${link1y}">👑 ПІДТВЕРДИТИ 1 РІК ($50)</a>`,
      `👉 <a href="${linkRej}">❌ Відхилити заявку</a>`,
    ]
      .filter(Boolean)
      .join('\n'),
  });

  return jsonRes({
    ok: true,
    requestId: reqId,
    status: 'pending',
  });
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function handleAdminAction(url, env) {
  const reqId = url.searchParams.get('req') || '';
  const op = url.searchParams.get('op') || '';
  const sig = url.searchParams.get('sig') || '';
  const secret = env.ADMIN_SECRET || env.TELEGRAM_BOT_TOKEN || 'cv-secret';
  const expected = await signAdminAction(secret, `${reqId}:${op}`);

  if (!reqId || !op || sig !== expected) {
    return htmlRes('<h2>⛔ Невірний підпис доступу</h2>', 403);
  }

  if (op === 'reject') {
    if (env.DB) {
      await env.DB.prepare('UPDATE payment_requests SET status = ?, updated_at = ? WHERE id = ?')
        .bind('rejected', Date.now(), reqId)
        .run();
    }
    return htmlRes(
      `<body style="background:#0b0710;color:#fff;font-family:sans-serif;padding:32px">
        <h2>❌ Заявку ${escapeHtml(reqId)} відхилено</h2>
      </body>`
    );
  }

  const existing = env.DB
    ? await env.DB.prepare('SELECT * FROM payment_requests WHERE id = ?').bind(reqId).first()
    : null;

  if (existing?.status === 'approved' && existing?.issued_key) {
    return htmlRes(
      `<body style="background:#0b0710;color:#fff;font-family:sans-serif;padding:32px">
        <h2>✅ Заявку ${escapeHtml(reqId)} вже було підтверджено</h2>
        <p>Виданий ключ (додаток клієнта вже отримав його автоматично):</p>
        <div style="font-size:24px;font-weight:bold;color:#fbbf24;background:#1a0f1d;padding:16px;border-radius:12px;display:inline-block">${escapeHtml(existing.issued_key)}</div>
      </body>`
    );
  }

  const planId = op === 'approve_1y' ? '1y' : '2m';
  const { keyCode, durationDays } = await issueAccessKey(env, planId, 'admin-link', reqId);

  if (env.DB) {
    await env.DB.prepare(
      'UPDATE payment_requests SET status = ?, issued_key = ?, updated_at = ? WHERE id = ?'
    )
      .bind('approved', keyCode, Date.now(), reqId)
      .run();
  }

  return htmlRes(
    `<body style="background:#0b0710;color:#fff;font-family:sans-serif;padding:32px;max-width:560px;margin:auto">
      <h2 style="color:#34d399">🎉 Ключ успішно видано!</h2>
      <p>Заявка: <b>${escapeHtml(reqId)}</b> • Термін: <b>${durationDays} днів</b></p>
      <p>Клієнт у додатку отримає цей ключ автоматично за кілька секунд (або можете скопіювати й надіслати йому):</p>
      <div style="font-size:24px;font-weight:bold;color:#fbbf24;background:#1a0f1d;padding:16px;border-radius:12px;border:1px solid #fbbf2455;margin:16px 0">${escapeHtml(keyCode)}</div>
      <p style="color:#94a3b8;font-size:13px">Контакт клієнта: ${escapeHtml(existing?.tg_username || '—')}</p>
    </body>`
  );
}

async function handleCreateCardCheckout(request, env, originUrl) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonRes({ ok: false, error: 'Некоректний запит' }, 400);
  }

  const planId = body.planId === '1y' ? '1y' : '2m';
  const payMethod = String(body.payMethod || 'auto').trim().toLowerCase(); // 'auto' | 'tg_stars' | 'crypto' | 'mono' | 'card_manual'
  const customerName = String(body.customerName || '').trim().slice(0, 100);
  const contact = String(body.contact || '').trim().slice(0, 120);
  const note = String(body.note || '').trim().slice(0, 200);
  const cardVariant = body.cardVariant === 'card2' ? 'card2' : 'card1';
  const deviceId = String(body.deviceId || '').trim().slice(0, 80);

  const reqId = `REQ-${Date.now().toString(36).toUpperCase()}`;
  const amountUsd = planId === '1y' ? Number(env.PLAN_1Y_PRICE_USD || 50) : Number(env.PLAN_2M_PRICE_USD || 10);
  const stars2m = Math.max(1, Number((await getBotConfig(env, 'stars_2m', '500')) || 500));
  const stars1y = Math.max(1, Number((await getBotConfig(env, 'stars_1y', '2500')) || 2500));
  const starsAmount = planId === '1y' ? stars1y : stars2m;
  const now = Date.now();
  const combinedContact = [customerName, contact].filter(Boolean).join(' • ') || 'Клієнт з додатку';

  if (env.DB) {
    await env.DB.prepare(
      `INSERT INTO payment_requests
        (id, tg_user_id, tg_username, tg_first_name, device_id, plan_id, amount_usd, card_variant, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    )
      .bind(reqId, contact || customerName || 'in-app', combinedContact, note, deviceId, planId, amountUsd, cardVariant, now, now)
      .run();
  }

  const adminId = String(env.ADMIN_CHAT_ID || '420594878');
  const secret = env.ADMIN_SECRET || env.TELEGRAM_BOT_TOKEN || 'cv-secret';
  const sig2m = await signAdminAction(secret, `${reqId}:approve_2m`);
  const sig1y = await signAdminAction(secret, `${reqId}:approve_1y`);
  const sigRej = await signAdminAction(secret, `${reqId}:reject`);
  const link2m = `${originUrl}/admin/action?req=${encodeURIComponent(reqId)}&op=approve_2m&sig=${sig2m}`;
  const link1y = `${originUrl}/admin/action?req=${encodeURIComponent(reqId)}&op=approve_1y&sig=${sig1y}`;
  const linkRej = `${originUrl}/admin/action?req=${encodeURIComponent(reqId)}&op=reject&sig=${sigRej}`;

  // 0a. Telegram Crypto Wallet (@CryptoBot Crypto Pay API — USDT / TON / BTC) if requested or configured
  const cryptoToken = (await getBotConfig(env, 'crypto_pay_token', '')) || env.CRYPTO_PAY_TOKEN || '';
  if (cryptoToken && (payMethod === 'crypto' || payMethod === 'ton' || payMethod === 'usdt')) {
    try {
      const cRes = await fetch('https://pay.crypt.bot/api/createInvoice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Crypto-Pay-API-Token': cryptoToken,
        },
        body: JSON.stringify({
          currency_type: 'fiat',
          fiat: 'USD',
          accepted_assets: 'USDT,TON,USDC,BTC,ETH',
          amount: String(amountUsd),
          description: `VIP Кінозал 18+ (${planId === '1y' ? '1 Рік • 365 днів' : '2 Місяці • 60 днів'}, до 2 пристроїв) — ${reqId}`,
          payload: JSON.stringify({ reqId, planId, deviceId }),
          expires_in: 3600,
        }),
      });
      const cJson = await cRes.json().catch(() => null);
      const invUrl = cJson?.result?.bot_invoice_url || cJson?.result?.pay_url;
      const invId = cJson?.result?.invoice_id;
      if (cJson?.ok && invUrl && invId) {
        if (env.DB) {
          await env.DB.prepare('UPDATE payment_requests SET card_variant = ? WHERE id = ?')
            .bind(`crypto:${invId}`, reqId)
            .run();
        }
        return jsonRes({
          ok: true,
          mode: 'crypto_invoice',
          checkoutUrl: invUrl,
          requestId: reqId,
        });
      }
    } catch {}
  }

  // 0b. Monobank Acquiring 100% Automatic Card / Apple Pay / Google Pay Invoice
  const monoToken = (await getBotConfig(env, 'mono_token', '')) || env.MONOBANK_TOKEN || '';
  if (monoToken && (payMethod === 'auto' || payMethod === 'mono')) {
    const uah2m = Math.max(10, Number((await getBotConfig(env, 'mono_uah_2m', '420')) || 420));
    const uah1y = Math.max(50, Number((await getBotConfig(env, 'mono_uah_1y', '2050')) || 2050));
    const amountUah = planId === '1y' ? uah1y : uah2m;
    try {
      const mRes = await fetch('https://api.monobank.ua/api/merchant/invoice/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Token': monoToken,
        },
        body: JSON.stringify({
          amount: Math.round(amountUah * 100),
          ccy: 980,
          merchantPaymInfo: {
            reference: reqId,
            destination: `VIP Кінозал 18+ (${planId === '1y' ? '1 рік' : '2 місяці'}, до 2 пристроїв) — ${reqId}`,
          },
          webHookUrl: `${originUrl}/api/vip/mono-webhook`,
          validity: 3600,
        }),
      });
      const mJson = await mRes.json().catch(() => null);
      if (mRes.ok && mJson?.pageUrl && mJson?.invoiceId) {
        if (env.DB) {
          await env.DB.prepare('UPDATE payment_requests SET card_variant = ? WHERE id = ?')
            .bind(`mono:${mJson.invoiceId}`, reqId)
            .run();
        }
        return jsonRes({
          ok: true,
          mode: 'payment_link',
          checkoutUrl: mJson.pageUrl,
          requestId: reqId,
        });
      }
    } catch {}
  }

  // 1a. Real Telegram Bot Payments API (Fiat Card via BotFather provider_token if configured)
  const payBotToken =
    (await getBotConfig(env, 'vip_pay_bot_token', '')) ||
    env.VIP_PAYMENT_BOT_TOKEN ||
    env.TELEGRAM_BOT_TOKEN ||
    '';
  const providerToken = (await getBotConfig(env, 'tg_provider_token', '')) || env.TELEGRAM_PROVIDER_TOKEN || '';
  const currency = ((await getBotConfig(env, 'pay_currency', 'USD')) || 'USD').toUpperCase();

  if (payBotToken && providerToken && payMethod !== 'tg_stars') {
    const amountMinor =
      currency === 'UAH'
        ? Math.round((planId === '1y' ? 2050 : 415) * 100)
        : Math.round(amountUsd * 100);
    const inv = await tgCallWithToken(payBotToken, 'createInvoiceLink', {
      title: `VIP Кінозал 18+ (${planId === '1y' ? '1 Рік' : '2 Місяці'})`,
      description: `Повний доступ до VIP Кінозалу CinemaVault PRO (до 2 пристроїв). Замовлення ${reqId}.`,
      payload: JSON.stringify({ reqId, planId, deviceId }),
      provider_token: providerToken,
      currency,
      prices: [
        {
          label: planId === '1y' ? 'Абонемент VIP на 365 днів' : 'Абонемент VIP на 60 днів',
          amount: amountMinor,
        },
      ],
    });

    if (inv?.ok && inv?.result) {
      return jsonRes({
        ok: true,
        mode: 'telegram_invoice',
        checkoutUrl: inv.result,
        requestId: reqId,
      });
    }
  }

  // 1b. Built-in 100% Automatic Telegram Wallet / Stars Checkout (Visa / Mastercard / Apple Pay / Google Pay -> Telegram TON Balance!)
  if (payBotToken && payMethod !== 'card_manual') {
    const starsInv = await tgCallWithToken(payBotToken, 'createInvoiceLink', {
      title: `VIP Кінозал 18+ • ${planId === '1y' ? '1 Рік (365 днів)' : '2 Місяці (60 днів)'}`,
      description: `Доступ до VIP Кінозалу CinemaVault PRO на 2 пристрої. Оплата карткою Visa/Mastercard/Apple/Google Pay через Telegram. Ключ видається автоматично! (${reqId})`,
      payload: JSON.stringify({ reqId, planId, deviceId }),
      provider_token: '',
      currency: 'XTR',
      prices: [
        {
          label: planId === '1y' ? `VIP 1 Рік ($${amountUsd})` : `VIP 2 Місяці ($${amountUsd})`,
          amount: starsAmount,
        },
      ],
    });

    if (starsInv?.ok && starsInv?.result) {
      if (env.DB) {
        await env.DB.prepare('UPDATE payment_requests SET card_variant = ? WHERE id = ?')
          .bind(`xtr:${starsAmount}`, reqId)
          .run();
      }
      return jsonRes({
        ok: true,
        mode: 'telegram_stars',
        checkoutUrl: starsInv.result,
        starsAmount,
        requestId: reqId,
      });
    }
  }

  // 2. Direct bank checkout URL (WayForPay / LiqPay / Monobank Jar configured in /admin/panel)
  const paymentLink = await getBotConfig(env, planId === '1y' ? 'payment_link_1y' : 'payment_link_2m', '');
  if (paymentLink && /^https?:\/\//i.test(paymentLink)) {
    await tgCall(env, 'sendMessage', {
      chat_id: adminId,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      text: [
        `💳 <b>ПЕРЕХІД НА ОПЛАТУ КАРТКОЮ (${reqId})</b>`,
        `💰 Тариф: <b>${planId === '1y' ? '1 рік ($50)' : '2 місяці ($10)'}</b>`,
        `👤 Клієнт: <code>${escapeHtml(combinedContact)}</code>`,
        note ? `📝 Примітка: <code>${escapeHtml(note)}</code>` : '',
        '',
        `👉 <a href="${link2m}">✅ ПІДТВЕРДИТИ 2 МІС ($10)</a>`,
        `👉 <a href="${link1y}">👑 ПІДТВЕРДИТИ 1 РІК ($50)</a>`,
        `👉 <a href="${linkRej}">❌ Відхилити</a>`,
      ]
        .filter(Boolean)
        .join('\n'),
    });
    return jsonRes({
      ok: true,
      mode: 'payment_link',
      checkoutUrl: paymentLink,
      requestId: reqId,
    });
  }

  // 3. Direct Card transfer / Tracked Checkout order
  await tgCall(env, 'sendMessage', {
    chat_id: adminId,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    text: [
      `🎬 <b>ЗАМОВЛЕННЯ ОПЛАТИ VIP КІНОЗАЛУ (${reqId})</b>`,
      `💰 Тариф: <b>${planId === '1y' ? '1 рік ($50)' : '2 місяці ($10)'}</b>`,
      `👤 Клієнт: <code>${escapeHtml(combinedContact)}</code>`,
      note ? `📝 Деталі оплати: <code>${escapeHtml(note)}</code>` : '',
      '',
      `👉 <a href="${link2m}">✅ ПІДТВЕРДИТИ 2 МІС ($10)</a>`,
      `👉 <a href="${link1y}">👑 ПІДТВЕРДИТИ 1 РІК ($50)</a>`,
      `👉 <a href="${linkRej}">❌ Відхилити</a>`,
    ]
      .filter(Boolean)
      .join('\n'),
  });

  return jsonRes({
    ok: true,
    mode: 'card_request',
    requestId: reqId,
  });
}

async function approveAndReportAutoDeal(env, reqId, planId, sourceLabel, paidLabel) {
  if (!env.DB) return null;
  const existing = await env.DB.prepare('SELECT * FROM payment_requests WHERE id = ?').bind(reqId).first();
  if (existing?.status === 'approved' && existing?.issued_key) {
    return existing.issued_key;
  }
  const { keyCode, durationDays } = await issueAccessKey(env, planId, sourceLabel, reqId);
  await env.DB.prepare(
    'UPDATE payment_requests SET status = ?, issued_key = ?, updated_at = ? WHERE id = ?'
  )
    .bind('approved', keyCode, Date.now(), reqId)
    .run();

  const adminId = String(env.ADMIN_CHAT_ID || '420594878');
  await tgCall(env, 'sendMessage', {
    chat_id: adminId,
    parse_mode: 'HTML',
    text: [
      `💰 <b>УСПІШНА АВТО-УГОДА (${escapeHtml(sourceLabel)})</b>`,
      `🆔 Замовлення: <code>${escapeHtml(reqId)}</code>`,
      `📦 Тариф: <b>${planId === '1y' ? '1 рік' : '2 місяці'} (${durationDays} дн., до 2 пристроїв)</b>`,
      paidLabel ? `💵 Оплата: <b>${escapeHtml(paidLabel)}</b>` : '',
      existing?.tg_username ? `👤 Клієнт: <code>${escapeHtml(existing.tg_username)}</code>` : '',
      `🔑 Ключ видано автоматично: <code>${escapeHtml(keyCode)}</code>`,
    ]
      .filter(Boolean)
      .join('\n'),
  });
  return keyCode;
}

async function handleMonobankWebhook(request, env) {
  let payload = {};
  try {
    payload = await request.json();
  } catch {
    return jsonRes({ ok: true });
  }
  if (payload?.status === 'success' && payload?.reference) {
    const reqId = String(payload.reference);
    const existing = env.DB
      ? await env.DB.prepare('SELECT plan_id FROM payment_requests WHERE id = ?').bind(reqId).first()
      : null;
    const planId = existing?.plan_id === '1y' ? '1y' : '2m';
    const uah = payload.amount ? `${(Number(payload.amount) / 100).toFixed(2)} UAH` : '';
    await approveAndReportAutoDeal(env, reqId, planId, 'Monobank Pay', uah);
  }
  return jsonRes({ ok: true });
}

async function handleCryptoPayWebhook(request, env) {
  let update = {};
  try {
    update = await request.json();
  } catch {
    return jsonRes({ ok: true });
  }
  if (update?.update_type !== 'invoice_paid' || !update?.payload?.invoice_id) {
    return jsonRes({ ok: true });
  }

  const cryptoTok = (await getBotConfig(env, 'crypto_pay_token', '')) || env.CRYPTO_PAY_TOKEN || '';
  if (!cryptoTok) return jsonRes({ ok: true });

  const invId = String(update.payload.invoice_id);
  try {
    // Verify invoice status directly with Crypto Pay API so webhook cannot be spoofed
    const cRes = await fetch(
      `https://pay.crypt.bot/api/getInvoices?invoice_ids=${encodeURIComponent(invId)}`,
      { headers: { 'Crypto-Pay-API-Token': cryptoTok } }
    );
    const cJson = await cRes.json().catch(() => null);
    const inv = Array.isArray(cJson?.result?.items) ? cJson.result.items[0] : null;
    if (inv?.status === 'paid') {
      let meta = {};
      try {
        meta = JSON.parse(inv.payload || '{}');
      } catch {}
      const reqId = String(meta.reqId || '');
      if (reqId) {
        const planId = meta.planId === '1y' ? '1y' : '2m';
        const paidAmt = `${inv.paid_amount || inv.amount} ${inv.paid_asset || inv.fiat || 'USD'}`;
        await approveAndReportAutoDeal(env, reqId, planId, 'Telegram Crypto Pay', paidAmt);
      }
    }
  } catch {}
  return jsonRes({ ok: true });
}

async function handleTelegramPaymentWebhook(request, env, originUrl = '') {
  let update = {};
  try {
    update = await request.json();
  } catch {
    return jsonRes({ ok: true });
  }
  const payBotToken =
    (await getBotConfig(env, 'vip_pay_bot_token', '')) ||
    env.VIP_PAYMENT_BOT_TOKEN ||
    env.TELEGRAM_BOT_TOKEN ||
    '';
  const adminId = String(env.ADMIN_CHAT_ID || '420594878');

  // 1. Pre-checkout confirmation (<1s required by Telegram)
  if (update.pre_checkout_query?.id) {
    await tgCallWithToken(payBotToken, 'answerPreCheckoutQuery', {
      pre_checkout_query_id: update.pre_checkout_query.id,
      ok: true,
    });
    return jsonRes({ ok: true });
  }

  // 2. Automatic key issuance on successful Telegram Stars or Fiat Card payment
  const sp = update.message?.successful_payment;
  if (sp) {
    let meta = {};
    try {
      meta = JSON.parse(sp.invoice_payload || '{}');
    } catch {}
    const reqId = String(meta.reqId || `TG-${Date.now().toString(36).toUpperCase()}`);
    const planId = meta.planId === '1y' ? '1y' : '2m';
    const isStars = String(sp.currency || '').toUpperCase() === 'XTR';
    const paidDisplay = isStars
      ? `${Number(sp.total_amount || 0)} ⭐ (~$${planId === '1y' ? 50 : 10})`
      : `${(Number(sp.total_amount || 0) / 100).toFixed(2)} ${sp.currency}`;

    const keyCode = await approveAndReportAutoDeal(
      env,
      reqId,
      planId,
      isStars ? 'Telegram Stars / Картка' : 'Telegram Card Pay',
      paidDisplay
    );

    const finalKey =
      keyCode || (await issueAccessKey(env, planId, 'tg-auto-pay', reqId)).keyCode;
    const durationDays = planId === '1y' ? 365 : 60;

    if (update.message?.chat?.id) {
      await tgCallWithToken(payBotToken, 'sendMessage', {
        chat_id: update.message.chat.id,
        parse_mode: 'HTML',
        text: [
          `🎉 <b>Оплата успішна! Доступ до VIP Кінозалу 18+ відкрито!</b>`,
          ``,
          `🔑 Ваш персональний ключ (${durationDays} днів, до 2 пристроїв):`,
          `<code>${escapeHtml(finalKey)}</code>`,
          ``,
          `✨ Поверніться в додаток <b>CinemaVault PRO</b> — доступ уже активувався автоматично (або вставте цей ключ на другому пристрої).`,
        ].join('\n'),
      });
    }
    return jsonRes({ ok: true });
  }

  // 3. Private Owner Commands ONLY (strangers cannot access any bot commands!)
  const msg = update.message;
  const chatId = String(msg?.chat?.id || '');
  const text = String(msg?.text || '').trim();
  if (chatId && chatId === adminId && text.startsWith('/')) {
    const secret = env.ADMIN_SECRET || env.TELEGRAM_BOT_TOKEN || '';
    if (text === '/vip' || text === '/admin') {
      const panelUrl = `${originUrl || 'https://cinemavault-velvet-hub.zod4ix.workers.dev'}/admin/panel?token=${encodeURIComponent(secret)}`;
      await tgCall(env, 'sendMessage', {
        chat_id: adminId,
        parse_mode: 'HTML',
        text: [
          `👑 <b>Керування VIP Кінозалом 18+</b>`,
          `• Авто-оплата через <b>Telegram Stars / Картки → Баланс TON</b> вже активна!`,
          `• Швидкі команди:`,
          `  <code>/gen2m</code> — видати ключ на 2 міс ($10)`,
          `  <code>/gen1y</code> — видати ключ на 1 рік ($50)`,
          `  <code>/setcrypto ТОКЕН</code> — підключити @CryptoBot (USDT / TON)`,
          `  <code>/setstars 500 2500</code> — змінити ціну в Stars (2 міс / 1 рік)`,
          ``,
          `⚙️ <a href="${panelUrl}">Відкрити веб-адмінку VIP Кінозалу</a>`,
        ].join('\n'),
      });
    } else if (text === '/gen2m' || text === '/gen1y') {
      const { keyCode, durationDays } = await issueAccessKey(
        env,
        text === '/gen1y' ? '1y' : '2m',
        'owner-bot',
        'manual'
      );
      await tgCall(env, 'sendMessage', {
        chat_id: adminId,
        parse_mode: 'HTML',
        text: `🔑 Згенеровано ключ (${durationDays} дн., до 2 пристроїв):\n<code>${escapeHtml(keyCode)}</code>`,
      });
    } else if (text.startsWith('/setcrypto ')) {
      const tok = text.slice('/setcrypto '.length).trim();
      await setBotConfig(env, 'crypto_pay_token', tok);
      await tgCall(env, 'sendMessage', {
        chat_id: adminId,
        text: '✅ Токен @CryptoBot (USDT/TON) збережено! Кнопка крипто-гаманця активна в додатку.',
      });
    } else if (text.startsWith('/setstars ')) {
      const parts = text.split(/\s+/);
      const s2 = Math.max(1, parseInt(parts[1] || '500', 10));
      const s1 = Math.max(1, parseInt(parts[2] || '2500', 10));
      await setBotConfig(env, 'stars_2m', String(s2));
      await setBotConfig(env, 'stars_1y', String(s1));
      await tgCall(env, 'sendMessage', {
        chat_id: adminId,
        text: `✅ Ціни в Telegram Stars оновлено: 2 міс = ${s2} ⭐, 1 рік = ${s1} ⭐.`,
      });
    }
  }

  return jsonRes({ ok: true });
}

async function handleAdminPanel(request, url, env, originUrl) {
  const secret = env.ADMIN_SECRET || env.TELEGRAM_BOT_TOKEN || '';
  const token = url.searchParams.get('token') || '';
  if (!secret || token !== secret) {
    return htmlRes('<h2>⛔ Доступ заборонено</h2>', 403);
  }

  let notice = '';
  if (request.method === 'POST') {
    const form = await request.formData();
    const act = String(form.get('act') || '');
    if (act === 'save_cards') {
      await setBotConfig(env, 'mono_token', String(form.get('mono_token') || '').trim());
      await setBotConfig(env, 'mono_uah_2m', String(form.get('mono_uah_2m') || '420').trim());
      await setBotConfig(env, 'mono_uah_1y', String(form.get('mono_uah_1y') || '2050').trim());
      await setBotConfig(env, 'crypto_pay_token', String(form.get('crypto_pay_token') || '').trim());
      await setBotConfig(env, 'stars_2m', String(form.get('stars_2m') || '500').trim());
      await setBotConfig(env, 'stars_1y', String(form.get('stars_1y') || '2500').trim());
      await setBotConfig(env, 'card_1', String(form.get('card_1') || '').trim());
      await setBotConfig(env, 'card_2', String(form.get('card_2') || '').trim());
      await setBotConfig(env, 'support_tg', String(form.get('support_tg') || '').trim());
      await setBotConfig(env, 'payment_link_2m', String(form.get('payment_link_2m') || '').trim());
      await setBotConfig(env, 'payment_link_1y', String(form.get('payment_link_1y') || '').trim());
      await setBotConfig(env, 'vip_pay_bot_token', String(form.get('vip_pay_bot_token') || '').trim());
      await setBotConfig(env, 'tg_provider_token', String(form.get('tg_provider_token') || '').trim());
      await setBotConfig(env, 'pay_currency', String(form.get('pay_currency') || 'USD').trim().toUpperCase());
      notice = '✅ Налаштування авто-оплати (Telegram Stars / CryptoBot / Monobank / Картки) збережено!';
    } else if (act === 'set_webhook') {
      const payToken = (await getBotConfig(env, 'vip_pay_bot_token', '')) || env.TELEGRAM_BOT_TOKEN || '';
      if (!payToken) {
        notice = '⚠️ Токен бота не знайдено!';
      } else {
        const hookRes = await tgCallWithToken(payToken, 'setWebhook', {
          url: `${originUrl}/api/vip/tg-payment-webhook`,
          allowed_updates: ['pre_checkout_query', 'message'],
        });
        notice = hookRes?.ok
          ? '✅ Telegram Payment Webhook активовано! Оплати автоматично видають ключі.'
          : `⚠️ Помилка webhook: ${escapeHtml(hookRes?.description || 'невідома')}`;
      }
    } else if (act === 'gen_2m' || act === 'gen_1y') {
      const { keyCode, durationDays } = await issueAccessKey(
        env,
        act === 'gen_1y' ? '1y' : '2m',
        'admin-panel',
        'manual'
      );
      notice = `🔑 Згенеровано ключ на ${durationDays} днів: <b>${escapeHtml(keyCode)}</b>`;
    }
  }

  const c1 = cleanPublicConfigValue(await getBotConfig(env, 'card_1', ''));
  const c2 = cleanPublicConfigValue(await getBotConfig(env, 'card_2', ''));
  const sup = await getBotConfig(env, 'support_tg', env.PUBLIC_SUPPORT_TG || '');
  const monoTok = await getBotConfig(env, 'mono_token', '');
  const mono2m = await getBotConfig(env, 'mono_uah_2m', '420');
  const mono1y = await getBotConfig(env, 'mono_uah_1y', '2050');
  const cryptoTok = await getBotConfig(env, 'crypto_pay_token', '');
  const stars2m = await getBotConfig(env, 'stars_2m', '500');
  const stars1y = await getBotConfig(env, 'stars_1y', '2500');
  const pl2m = await getBotConfig(env, 'payment_link_2m', '');
  const pl1y = await getBotConfig(env, 'payment_link_1y', '');
  const payBot = await getBotConfig(env, 'vip_pay_bot_token', '');
  const provTok = await getBotConfig(env, 'tg_provider_token', '');
  const payCur = await getBotConfig(env, 'pay_currency', 'USD');

  return htmlRes(
    `<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>VIP Кінозал — Адмін-панель</title></head>
    <body style="background:#08050b;color:#f8fafc;font-family:system-ui,sans-serif;padding:24px;max-width:680px;margin:auto">
      <h1 style="color:#fbbf24">👑 Адмін-панель VIP Кінозал 18+</h1>
      ${notice ? `<div style="padding:12px 16px;border-radius:12px;background:#064e3b;border:1px solid #10b981;margin-bottom:18px">${notice}</div>` : ''}
      <form method="POST" style="display:flex;flex-direction:column;gap:14px;background:#140918;padding:20px;border-radius:16px;border:1px solid #fbbf2440">
        <input type="hidden" name="act" value="save_cards" />
        <h3 style="margin:0;color:#fbbf24">0. Авто-оплата Telegram Stars + Картка → Баланс TON (Активна!)</h3>
        <p style="margin:0;font-size:12px;color:#cbd5e1">Клієнт натискає «Оплатити карткою в Telegram» → оплачує карткою Visa/MC/Apple/Google Pay або зірками → кошти падають на ваш баланс Telegram (вивід у TON-гаманець), а ключ видається за 1 секунду автоматично!</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <label><b>Ціна 2 міс ($10) у Stars ⭐:</b>
            <input name="stars_2m" value="${escapeHtml(stars2m)}" placeholder="500" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
          </label>
          <label><b>Ціна 1 рік ($50) у Stars ⭐:</b>
            <input name="stars_1y" value="${escapeHtml(stars1y)}" placeholder="2500" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
          </label>
        </div>
        <label><b>💎 Токен @CryptoBot (Crypto Pay API — для прямих оплат USDT / TON у крипто-гаманець, опційно):</b>
          <input name="crypto_pay_token" value="${escapeHtml(cryptoTok)}" placeholder="З @CryptoBot -> Crypto Pay -> Create App" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <hr style="border-color:#ffffff1a;width:100%" />
        <h3 style="margin:0;color:#34d399">1. Авто-оплата Monobank Acquiring (опційно)</h3>
        <p style="margin:0;font-size:12px;color:#cbd5e1">Найпростіший 100% автоматичний прийом: візьміть X-Token у <b>web.monobank.ua</b> → клієнт платить карткою → ключ видається автоматично, а вам приходить звіт у Telegram.</p>
        <label><b>🏦 Monobank Acquiring X-Token:</b>
          <input name="mono_token" value="${escapeHtml(monoTok)}" placeholder="u..." style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <label><b>Ціна 2 міс (UAH):</b>
            <input name="mono_uah_2m" value="${escapeHtml(mono2m)}" placeholder="420" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
          </label>
          <label><b>Ціна 1 рік (UAH):</b>
            <input name="mono_uah_1y" value="${escapeHtml(mono1y)}" placeholder="2050" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
          </label>
        </div>
        <hr style="border-color:#ffffff1a;width:100%" />
        <h3 style="margin:0;color:#38bdf8">2. Авто-оплата карткою через Telegram (Visa / MC / Apple Pay)</h3>
        <p style="margin:0;font-size:12px;color:#cbd5e1">У @BotFather → /mybots → створіть окремого платіжного бота (не чіпаючи особистий бот) → Payments → підключіть LiqPay / Portmone / WayForPay / Stripe (це картки, НЕ зірки).</p>
        <label><b>🤖 Токен окремого VIP-бота для прийому оплат:</b>
          <input name="vip_pay_bot_token" value="${escapeHtml(payBot)}" placeholder="123456789:AAH..." style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <label><b>🔐 Telegram Payments Provider Token (з @BotFather → Payments):</b>
          <input name="tg_provider_token" value="${escapeHtml(provTok)}" placeholder="284685063:LIVE:... або LiqPay/Portmone token" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <label><b>💱 Валюта рахунку (USD або UAH):</b>
          <input name="pay_currency" value="${escapeHtml(payCur)}" placeholder="USD" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <hr style="border-color:#ffffff1a;width:100%" />
        <h3 style="margin:0;color:#fbbf24">2. Прямі посилання на оплату (WayForPay / LiqPay / Monobank Банка) або 2 картки</h3>
        <label><b>🔗 Посилання оплати на 2 міс ($10):</b>
          <input name="payment_link_2m" value="${escapeHtml(pl2m)}" placeholder="https://send.monobank.ua/jar/..." style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <label><b>🔗 Посилання оплати на 1 рік ($50):</b>
          <input name="payment_link_1y" value="${escapeHtml(pl1y)}" placeholder="https://send.monobank.ua/jar/..." style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <label><b>💳 Картка №1 (Monobank / Приват / Visa / MC):</b>
          <input name="card_1" value="${escapeHtml(c1)}" placeholder="5375 4141 .... .... • ПІБ" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <label><b>💳 Картка №2 (Резервна / Міжнародна):</b>
          <input name="card_2" value="${escapeHtml(c2)}" placeholder="4149 4991 .... .... • ПІБ" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <label><b>💬 Публічний контакт підтримки (Telegram-нік, НЕ особистий бот):</b>
          <input name="support_tg" value="${escapeHtml(sup)}" placeholder="https://t.me/your_support_nick" style="width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border-radius:10px;border:1px solid #475569;background:#09050e;color:#fff" />
        </label>
        <button type="submit" style="padding:12px;border-radius:12px;border:none;background:#f59e0b;color:#000;font-weight:900;cursor:pointer">💾 Зберегти всі налаштування</button>
      </form>
      <div style="display:flex;gap:12px;margin-top:18px;flex-wrap:wrap">
        <form method="POST"><input type="hidden" name="act" value="set_webhook" /><button type="submit" style="padding:12px 18px;border-radius:12px;border:none;background:#0284c7;color:#fff;font-weight:800;cursor:pointer">🔗 Активувати Telegram Card Webhook</button></form>
        <form method="POST"><input type="hidden" name="act" value="gen_2m" /><button type="submit" style="padding:12px 18px;border-radius:12px;border:none;background:#7c3aed;color:#fff;font-weight:800;cursor:pointer">🔑 Згенерувати ключ 2 міс ($10)</button></form>
        <form method="POST"><input type="hidden" name="act" value="gen_1y" /><button type="submit" style="padding:12px 18px;border-radius:12px;border:none;background:#be123c;color:#fff;font-weight:800;cursor:pointer">👑 Згенерувати ключ 1 рік ($50)</button></form>
      </div>
    </body></html>`
  );
}

// ─────────────────────── DIRECT 18+ FULL-LENGTH CATALOG & STREAM EXTRACTOR ───────────────────────

const GENRE_QUERIES = {
  all: 'full movie',
  feature: 'full movie xxx',
  novelties: 'full movie',
  romance: 'erotic full movie',
  hentai: 'hentai uncensored',
  animation3d: '3d hentai',
  classic: 'classic retro full movie',
  '4k': '4k full movie',
};

const EDGE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

async function fetchTimedText(url, timeoutMs = 3600) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: EDGE_HEADERS });
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isUncensoredFullTitle(title) {
  return !/\b(trailer|teaser|preview|promo|censored|softcore|no\s*sex|small\s*part\s*of|short\s*clip)\b/i.test(
    String(title || '')
  );
}

function parseDurationMinutes(durStr) {
  const raw = String(durStr || '').trim().toLowerCase();
  if (!raw) return 0;
  const hMin = raw.match(/(\d+)\s*h\s*(?:(\d+)\s*min)?/);
  if (hMin) return parseInt(hMin[1], 10) * 60 + parseInt(hMin[2] || '0', 10);
  const mOnly = raw.match(/(\d+)\s*min/);
  if (mOnly) return parseInt(mOnly[1], 10);
  const parts = raw
    .replace(/[^\d:]/g, '')
    .split(':')
    .map((n) => parseInt(n, 10))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 3) return parts[0] * 60 + parts[1];
  if (parts.length === 2) return parts[0];
  return 0;
}

function buildVipCard({ id, title, poster, min, embedUrl, watchUrl, isAnim, quality }) {
  const cleanPoster = String(poster || '')
    .replace(/&amp;/g, '&')
    .replace(/THUMBNUM/g, '15')
    .trim();
  return {
    id,
    externalId: id,
    title,
    originalTitle: title,
    overview: `Повнометражна картина для дорослих (${min} хв) • Стабільний потік високої якості без обмежень.`,
    posterPath: cleanPoster,
    backdropPath: cleanPoster,
    releaseDate: '2026-01-01',
    year: 2026,
    rating: 8.6,
    voteCount: 24000,
    mediaType: isAnim ? 'cartoon' : 'movie',
    genres: isAnim ? ['Анімація 18+', 'Для дорослих'] : ['Повний фільм 18+', 'Контент для дорослих'],
    duration: min,
    quality: quality || (/4k|2160/i.test(title) ? '4K HDR' : '1080p Ultra'),
    embedUrl,
    watchPageUrl: watchUrl || '',
    isVelvetVip: true,
  };
}

function mapEpornerVideo(v, isAnimation = false) {
  const sec = Number(v.length_sec || 0);
  const min = Math.round(sec / 60);
  const title = String(v.title || 'Feature Film').trim();
  const poster = v.default_thumb?.src || (Array.isArray(v.thumbs) && v.thumbs[0]?.src) || '';
  const tags = String(v.keywords || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3);

  return {
    id: `vip-ep-${v.id}`,
    externalId: String(v.id),
    title,
    originalTitle: title,
    overview: `Повнометражна картина для дорослих (${min} хв). Пряме джерело високої якості.`,
    posterPath: poster,
    backdropPath: poster,
    releaseDate: v.added ? String(v.added).slice(0, 10) : '2025-01-01',
    year: v.added ? parseInt(String(v.added).slice(0, 4), 10) : 2025,
    rating: Math.min(9.9, Math.max(7.0, Number(v.rate || 4.3) * 2)),
    voteCount: Number(v.views || 12000),
    mediaType: isAnimation ? 'cartoon' : 'movie',
    genres: isAnimation ? ['Анімація 18+', ...tags.slice(0, 2)] : ['Повний фільм 18+', ...tags.slice(0, 2)],
    duration: min,
    quality: /4k|2160/i.test(title) ? '4K HDR' : '1080p Ultra',
    embedUrl: v.embed || `https://www.eporner.com/embed/${v.id}/`,
    watchPageUrl: v.url || '',
    isVelvetVip: true,
  };
}

async function fetchEpornerFullMovies({ query = '', genre = 'all', page = 1, order = 'top-weekly' }) {
  try {
    const isAnim = genre === 'hentai' || genre === 'animation3d';
    const minLengthSec = isAnim ? 600 : 1800;
    const q = query.trim()
      ? isAnim
        ? `${query.trim()} hentai`
        : query.trim()
      : GENRE_QUERIES[genre] || GENRE_QUERIES.all;
    const apiOrder = order === 'year' ? 'latest' : order === 'rating' ? 'top-rated' : 'most-popular';
    const url = `https://www.eporner.com/api/v2/video/search/?query=${encodeURIComponent(
      q
    )}&per_page=24&page=${page}&thumbsize=big&order=${apiOrder}&gay=0&lq=0&format=json`;
    const txt = await fetchTimedText(url, 3800);
    if (!txt) return [];
    const data = JSON.parse(txt);
    const list = Array.isArray(data?.videos) ? data.videos : [];
    return list
      .filter((v) => Number(v.length_sec || 0) >= minLengthSec && isUncensoredFullTitle(v.title))
      .slice(0, 8)
      .map((v) =>
        mapEpornerVideo(
          v,
          isAnim || /hentai|anime|3d|cartoon/i.test(String(v.title || '') + ' ' + String(v.keywords || ''))
        )
      );
  } catch {
    return [];
  }
}

async function fetchRedTubeFullMovies({ query = '', genre = 'all', page = 1, order = 'popularity' }) {
  try {
    const isAnim = genre === 'hentai' || genre === 'animation3d';
    const minMinutes = isAnim ? 10 : 25;
    const q = query.trim()
      ? isAnim
        ? `${query.trim()} hentai`
        : query.trim()
      : GENRE_QUERIES[genre] || 'full movie';
    const ordering = order === 'year' ? 'newest' : order === 'rating' ? 'rating' : 'mostviewed';
    const url = `https://api.redtube.com/?data=redtube.Videos.searchVideos&output=json&search=${encodeURIComponent(
      q
    )}&thumbsize=big&ordering=${ordering}&page=${page}`;
    const txt = await fetchTimedText(url, 3800);
    if (!txt) return [];
    const data = JSON.parse(txt);
    const list = Array.isArray(data?.videos) ? data.videos : [];
    const out = [];
    for (const entry of list) {
      const v = entry?.video;
      if (!v || !v.video_id) continue;
      const mins = parseDurationMinutes(v.duration);
      if (mins < minMinutes) continue;
      const title = String(v.title || 'Feature Film').trim();
      if (!isUncensoredFullTitle(title)) continue;
      const animFlag = isAnim || /hentai|anime|3d|cartoon/i.test(title);
      out.push(
        buildVipCard({
          id: `vip-rt-${v.video_id}`,
          title,
          poster: v.default_thumb || v.thumb || '',
          min: mins,
          embedUrl: v.embed_url || `https://embed.redtube.com/?id=${v.video_id}`,
          watchUrl: v.url || '',
          isAnim: animFlag,
        })
      );
    }
    return out.slice(0, 10);
  } catch {
    return [];
  }
}

async function fetchXVideosDomain(domain, idPrefix, { query = '', genre = 'all', page = 1, order = 'popularity' }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minMin = isAnim ? 10 : 20;
  const q = query.trim()
    ? isAnim
      ? `${query.trim()} hentai`
      : query.trim()
    : GENRE_QUERIES[genre] || 'full movie';
  const durf = isAnim ? '10-20min' : '20min_more';
  const sort = order === 'year' ? 'uploaddate' : order === 'rating' ? 'rating' : 'relevance';
  const p = Math.max(0, page - 1);
  const url = `https://${domain}/?k=${encodeURIComponent(q)}&durf=${durf}&sort=${sort}&p=${p}`;
  const html = await fetchTimedText(url, 3800);
  if (!html) return [];

  const blocks = html.split(/<div id="video_/i).slice(1, 25);
  const out = [];
  for (const b of blocks) {
    const id = b.match(/^([a-z0-9]+)"/i)?.[1];
    let poster = b.match(/data-src="(https?:\/\/[^"]+\.(?:jpg|jpeg|webp)[^"]*)"/i)?.[1] || '';
    poster = poster.replace(/THUMBNUM/g, '15');
    const titleRaw = b.match(/title="([^"]+)"/i)?.[1] || '';
    const durRaw = b.match(/<span class="duration">([^<]+)<\/span>/i)?.[1] || '';
    const title = decodeHtmlEntities(titleRaw);
    const min = parseDurationMinutes(durRaw) || 32;
    if (!id || !title || min < minMin || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `${idPrefix}-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://${domain}/embedframe/${id}`,
        isAnim,
      })
    );
  }
  return out.slice(0, 10);
}

async function fetchYouPornFull({ query = '', genre = 'all', page = 1, order = 'popularity' }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minMin = isAnim ? 10 : 20;
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full movie';
  const o = order === 'year' ? 'mr' : order === 'rating' ? 'tr' : 'mv';
  const url = `https://www.youporn.com/search/?query=${encodeURIComponent(q)}&min_minutes=${minMin}&o=${o}&page=${page}`;
  const html = await fetchTimedText(url, 3800);
  if (!html) return [];

  const blocks = html.split(/data-video-id="/i).slice(1, 25);
  const out = [];
  for (const b of blocks) {
    const id = b.match(/^(\d+)"/)?.[1];
    const title = decodeHtmlEntities(b.match(/aria-label="([^"]+)"/i)?.[1] || '');
    const poster = b.match(/data-poster="(https?:\/\/[^"]+)"/i)?.[1] || b.match(/data-src="(https?:\/\/[^"]+\.jpg[^"]*)"/i)?.[1] || '';
    const durRaw = b.match(/video-duration[^>]*>\s*([^<\s]+)/i)?.[1] || '';
    const min = parseDurationMinutes(durRaw) || 30;
    if (!id || !title || min < minMin || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-yp-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://www.youporn.com/embed/${id}/`,
        isAnim,
      })
    );
  }
  return out.slice(0, 10);
}

async function fetchPornOneFull({ query = '', genre = 'all', page = 1 }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minMin = isAnim ? 10 : 25;
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full movie';
  const url = `https://pornone.com/search/?q=${encodeURIComponent(q)}&min_duration=${minMin}&page=${page}`;
  const html = await fetchTimedText(url, 3800);
  if (!html) return [];

  const blocks = html.split(/href="https:\/\/pornone\.com\/[^"]+\/(\d+)\/"/i);
  const out = [];
  for (let i = 1; i + 1 < blocks.length && out.length < 10; i += 2) {
    const id = blocks[i];
    const chunk = blocks[i + 1].slice(0, 2400);
    const durRaw = chunk.match(/class="durlabel">\s*([^<]+)/i)?.[1] || '';
    const poster =
      chunk.match(/<img[^>]+src="(https:\/\/[^"]*\/t\/[^"]+\.(?:jpg|jpeg|webp)[^"]*)"/i)?.[1] ||
      chunk.match(/<img[^>]+src="(https:\/\/[^"]+\.(?:jpg|jpeg|webp)[^"]*)"/i)?.[1] ||
      '';
    const title = decodeHtmlEntities(chunk.match(/class="videotitle[^"]*">\s*([^<]+)/i)?.[1] || '');
    const min = parseDurationMinutes(durRaw) || 40;
    if (!id || !title || min < minMin || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-po-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://pornone.com/embed/${id}/`,
        isAnim,
      })
    );
  }
  return out;
}

async function fetchPornHubFull({ query = '', genre = 'all', page = 1, order = 'popularity' }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minMin = isAnim ? 10 : 20;
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full movie';
  const o = order === 'year' ? 'mr' : order === 'rating' ? 'tr' : 'mv';
  const url = `https://www.pornhub.com/video/search?search=${encodeURIComponent(q)}&min_duration=${minMin}&o=${o}&page=${page}`;
  const html = await fetchTimedText(url, 3800);
  if (!html) return [];

  const blocks = html.split(/data-video-vkey="/i).slice(1, 24);
  const out = [];
  for (const b of blocks) {
    const chunk = b.slice(0, 2200);
    const vkey = chunk.match(/^([a-z0-9]+)"/i)?.[1];
    const title = decodeHtmlEntities(chunk.match(/title="([^"]+)"/i)?.[1] || '');
    const rawPoster =
      chunk.match(/data-thumb_url="((?:https?:)?\/\/[^"]+)"/i)?.[1] ||
      chunk.match(/data-mediumthumb="((?:https?:)?\/\/[^"]+)"/i)?.[1] ||
      chunk.match(/data-src="((?:https?:)?\/\/[^"]+\.(?:jpg|webp)[^"]*)"/i)?.[1] ||
      chunk.match(/<img[^>]+src="(https?:\/\/[^"]+\.(?:jpg|webp)[^"]*)"/i)?.[1] ||
      '';
    const poster = rawPoster.startsWith('//') ? `https:${rawPoster}` : rawPoster;
    const durRaw = chunk.match(/class="duration"[^>]*>\s*([^<]+)/i)?.[1] || '';
    const min = parseDurationMinutes(durRaw) || 32;
    if (!vkey || !title || !poster || min < minMin || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-ph-${vkey}`,
        title,
        poster,
        min,
        embedUrl: `https://www.pornhub.com/embed/${vkey}`,
        isAnim,
      })
    );
  }
  return out.slice(0, 10);
}

async function fetchXHamsterFull({ query = '', genre = 'all', page = 1 }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minMin = isAnim ? 10 : 20;
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full movie';
  const url = `https://xhamster.com/search/${encodeURIComponent(q)}?min-duration=${minMin}&page=${page}`;
  const html = await fetchTimedText(url, 3800);
  if (!html) return [];

  const blocks = html.split(/data-video-id="/i).slice(1, 20);
  const out = [];
  for (const b of blocks) {
    const id = b.match(/^([^"]+)"/)?.[1];
    const title = decodeHtmlEntities(b.match(/alt="([^"]+)"/i)?.[1] || b.match(/title="([^"]+)"/i)?.[1] || '');
    const poster = b.match(/(?:data-src|src)="(https?:\/\/[^"]+\.(?:jpg|webp)[^"]*)"/i)?.[1] || '';
    const durRaw = b.match(/(\d+:\d{2}(?::\d{2})?)/)?.[1] || '';
    const min = parseDurationMinutes(durRaw) || 30;
    if (!id || !title || min < minMin || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-xh-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://xhamster.com/embed/${id}`,
        isAnim,
      })
    );
  }
  return out.slice(0, 8);
}

async function fetchPornGoFull({ query = '', genre = 'all', page = 1 }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minMin = isAnim ? 8 : 18;
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full movie';
  const url = `https://www.porngo.com/search/?q=${encodeURIComponent(q)}&d=3&page=${page}`;
  const html = await fetchTimedText(url, 3600);
  if (!html) return [];

  const blocks = html.split(/href="https:\/\/www\.porngo\.com\/videos\/(\d+)\/[^"]*"/i);
  const out = [];
  for (let i = 1; i + 1 < blocks.length && out.length < 8; i += 2) {
    const id = blocks[i];
    const chunk = blocks[i + 1].slice(0, 1200);
    const poster = chunk.match(/<img[^>]+src="(https?:\/\/[^"]+)"/i)?.[1] || '';
    const title = decodeHtmlEntities(chunk.match(/alt="([^"]+)"/i)?.[1] || '');
    const durRaw = chunk.match(/thumb__duration">([^<]+)<\/span>/i)?.[1] || '';
    const min = parseDurationMinutes(durRaw) || 25;
    if (!id || !title || min < minMin || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-pg-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://www.porngo.com/embed/${id}/`,
        isAnim,
      })
    );
  }
  return out;
}

async function fetchNuvidFull({ query = '', genre = 'all', page = 1 }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minMin = isAnim ? 8 : 15;
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full';
  const url = `https://www.nuvid.com/search/videos/${encodeURIComponent(q)}?o=du&page=${page}`;
  const html = await fetchTimedText(url, 3600);
  if (!html) return [];

  const blocks = html.split(/class="box-tumb/i).slice(1, 20);
  const out = [];
  for (const chunk of blocks) {
    if (out.length >= 8) break;
    const id = chunk.match(/href="\/video\/(\d+)\//i)?.[1];
    const title = decodeHtmlEntities(chunk.match(/title="([^"]+)"/i)?.[1] || chunk.match(/class="title">\s*([^<]+)/i)?.[1] || '');
    const rawPoster = chunk.match(/<img[^>]+src="((?:https?:)?\/\/[^"]+)"/i)?.[1] || '';
    const poster = rawPoster.startsWith('//') ? `https:${rawPoster}` : rawPoster;
    const durRaw = chunk.match(/class="time">([^<]+)<\/i>/i)?.[1] || '';
    const min = parseDurationMinutes(durRaw) || 20;
    if (!id || !title || min < minMin || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-nv-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://www.nuvid.com/embed/${id}`,
        isAnim,
      })
    );
  }
  return out;
}

async function fetchPornTrexFull({ query = '', genre = 'all', page = 1 }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const minMin = isAnim ? 10 : 20;
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full movie';
  const url = `https://www.porntrex.com/search/${encodeURIComponent(q).replace(/%20/g, '-')}/?sort_by=duration&from_videos=${page}`;
  const html = await fetchTimedText(url, 3600);
  if (!html) return [];

  const blocks = html.split(/href="https:\/\/www\.porntrex\.com\/video\/(\d+)\/[^"]*"/i);
  const out = [];
  for (let i = 1; i + 1 < blocks.length && out.length < 8; i += 2) {
    const id = blocks[i];
    const chunk = blocks[i + 1].slice(0, 1600);
    const title = decodeHtmlEntities(chunk.match(/title="([^"]+)"/i)?.[1] || '');
    const rawPoster =
      chunk.match(/(?:data-original|data-src|src)="((?:https?:)?\/\/[^"]+\.(?:jpg|jpeg|webp)[^"]*)"/i)?.[1] || '';
    const poster = rawPoster.startsWith('//') ? `https:${rawPoster}` : rawPoster;
    const durRaw = chunk.match(/class="duration"[^>]*>\s*([^<]+)/i)?.[1] || '';
    const min = parseDurationMinutes(durRaw) || 30;
    if (!id || !title || !poster || min < minMin || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-pt-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://www.porntrex.com/embed/${id}`,
        isAnim,
      })
    );
  }
  return out;
}

async function fetch3MovsFull({ query = '', genre = 'all', page = 1 }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full movie';
  const url = `https://www.3movs.com/search_videos/?q=${encodeURIComponent(q)}&duration=long&from=${page}`;
  const html = await fetchTimedText(url, 3600);
  if (!html) return [];

  const blocks = html.split(/href="https:\/\/www\.3movs\.com\/videos\/(\d+)\/[^"]*"/i);
  const out = [];
  for (let i = 1; i + 1 < blocks.length && out.length < 8; i += 2) {
    const id = blocks[i];
    const chunk = blocks[i + 1].slice(0, 1400);
    const title = decodeHtmlEntities(chunk.match(/title="([^"]+)"/i)?.[1] || chunk.match(/alt="([^"]+)"/i)?.[1] || '');
    const poster = chunk.match(/data-src="(https?:\/\/[^"]+\.(?:jpg|webp)[^"]*)"/i)?.[1] || '';
    const durRaw = chunk.match(/(\d+:\d{2}(?::\d{2})?)/)?.[1] || '';
    const min = parseDurationMinutes(durRaw);
    if (!id || !title || !poster || min < (isAnim ? 8 : 18) || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-3m-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://www.3movs.com/embed/${id}/`,
        isAnim,
      })
    );
  }
  return out;
}

async function fetchXOzillaFull({ query = '', genre = 'all', page = 1 }) {
  const isAnim = genre === 'hentai' || genre === 'animation3d';
  const q = query.trim() ? (isAnim ? `${query.trim()} hentai` : query.trim()) : GENRE_QUERIES[genre] || 'full movie';
  const url = `https://www.xozilla.com/search/${encodeURIComponent(q).replace(/%20/g, '-')}/?sort_by=duration&from_videos=${page}`;
  const html = await fetchTimedText(url, 3600);
  if (!html) return [];

  const blocks = html.split(/href="https:\/\/www\.xozilla\.com\/videos\/(\d+)\/[^"]*"/i);
  const out = [];
  for (let i = 1; i + 1 < blocks.length && out.length < 8; i += 2) {
    const id = blocks[i];
    const chunk = blocks[i + 1].slice(0, 1400);
    const title = decodeHtmlEntities(chunk.match(/title="([^"]+)"/i)?.[1] || chunk.match(/alt="([^"]+)"/i)?.[1] || '');
    const poster = chunk.match(/(?:data-original|data-src)="(https?:\/\/[^"]+\.(?:jpg|webp)[^"]*)"/i)?.[1] || '';
    const durRaw = chunk.match(/(\d+:\d{2}(?::\d{2})?)/)?.[1] || '';
    const min = parseDurationMinutes(durRaw);
    if (!id || !title || !poster || min < (isAnim ? 8 : 18) || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-xz-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://www.xozilla.com/embed/${id}/`,
        isAnim,
      })
    );
  }
  return out;
}

async function fetchDojkiEdge({ query = '', genre = 'all', page = 1 }) {
  if (genre === 'hentai' || genre === 'animation3d') return [];
  const q = (query || 'полный фильм').trim();
  const url = `https://dojki.com/page/${page}/?s=${encodeURIComponent(q)}`;
  const html = await fetchTimedText(url, 3600);
  if (!html || html.includes('Just a moment')) return [];

  const blocks = html.split(/href="(https:\/\/dojki\.com\/\d+[^"]+)"/i);
  const out = [];
  for (let i = 1; i + 1 < blocks.length && out.length < 8; i += 2) {
    const pageUrl = blocks[i];
    const chunk = blocks[i + 1].slice(0, 1200);
    const id = pageUrl.match(/dojki\.com\/(\d+)/)?.[1];
    const title = decodeHtmlEntities(chunk.match(/title="([^"]+)"/i)?.[1] || chunk.match(/alt="([^"]+)"/i)?.[1] || '');
    const poster = chunk.match(/(?:data-src|src)="(https?:\/\/[^"]+\.(?:jpg|webp)[^"]*)"/i)?.[1] || '';
    const durRaw = chunk.match(/(\d+:\d{2})/)?.[1] || '';
    const min = parseDurationMinutes(durRaw) || 28;
    if (!id || !title || min < 15 || !isUncensoredFullTitle(title)) continue;
    out.push(
      buildVipCard({
        id: `vip-dj-${id}`,
        title,
        poster,
        min,
        embedUrl: `https://dojki.com/embed/${id}/`,
        watchUrl: pageUrl,
        isAnim: false,
      })
    );
  }
  return out;
}

function interleaveRoundRobin(lists) {
  const seen = new Set();
  const out = [];
  const maxLen = Math.max(0, ...lists.map((l) => l.length));
  const hasGoodPoster = (p) => {
    const s = String(p || '').trim();
    return /^https?:\/\//i.test(s) && !/\.svg(\?|$)|lightbox-blank|data:image/i.test(s);
  };
  for (let idx = 0; idx < maxLen; idx++) {
    for (const list of lists) {
      const item = list[idx];
      if (!item || !hasGoodPoster(item.posterPath)) continue;
      if (typeof item.posterPath === 'string' && item.posterPath.includes('THUMBNUM')) {
        item.posterPath = item.posterPath.replace(/THUMBNUM/g, '15');
        item.backdropPath = item.posterPath;
      }
      const key = String(item.title || '').toLowerCase().replace(/[^a-zа-я0-9]/gi, '').slice(0, 32);
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      out.push(item);
    }
  }
  return out;
}

async function fetchCombinedVipCatalog(opts) {
  const results = await Promise.allSettled([
    fetchXVideosDomain('www.xvideos.com', 'vip-xv', opts),
    fetchXVideosDomain('www.xvideos.es', 'vip-xves', opts),
    fetchPornHubFull(opts),
    fetchYouPornFull(opts),
    fetchPornOneFull(opts),
    fetchXHamsterFull(opts),
    fetchPornTrexFull(opts),
    fetchRedTubeFullMovies(opts),
    fetchPornGoFull(opts),
    fetchNuvidFull(opts),
    fetch3MovsFull(opts),
    fetchXOzillaFull(opts),
    fetchDojkiEdge(opts),
    fetchEpornerFullMovies(opts),
  ]);
  const lists = results.map((r) => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : []));
  return interleaveRoundRobin(lists);
}

async function extractDirectStreams(videoId) {
  const rawId = String(videoId || '').trim();
  if (rawId.startsWith('rt-') || rawId.startsWith('vip-rt-')) {
    const rtId = rawId.replace(/^(vip-)?rt-/, '');
    const embedUrl = `https://embed.redtube.com/?id=${encodeURIComponent(rtId)}`;
    return { ok: true, streams: [], embedUrl };
  }

  const epId = rawId.replace(/^(vip-)?ep-/, '');
  const embedUrl = `https://www.eporner.com/embed/${encodeURIComponent(epId)}/`;
  try {
    const htmlRes = await fetch(embedUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36',
        Referer: 'https://www.eporner.com/',
      },
    });
    const html = await htmlRes.text();
    const streams = [];
    const mp4Matches = html.match(/https?:\/\/[^"'\\\s]+\.mp4[^"'\\\s]*/gi) || [];
    const m3u8Matches = html.match(/https?:\/\/[^"'\\\s]+\.m3u8[^"'\\\s]*/gi) || [];

    for (const u of [...new Set(m3u8Matches)]) {
      streams.push({ label: 'Direct HLS (Auto)', url: u.replace(/\\\//g, '/'), quality: '1080p' });
    }
    for (const u of [...new Set(mp4Matches)]) {
      const clean = u.replace(/\\\//g, '/');
      const q = /2160|4k/i.test(clean)
        ? '4K'
        : /1080/i.test(clean)
          ? '1080p'
          : /720/i.test(clean)
            ? '720p'
            : '480p';
      streams.push({ label: `Direct MP4 ${q}`, url: clean, quality: q });
    }

    const vidMatch = html.match(/EP\.video\.player\.hash\s*=\s*['"]([a-f0-9]+)['"]/i);
    if (streams.length === 0 && vidMatch) {
      const cfgRes = await fetch(
        `https://www.eporner.com/xhr/video/${encodeURIComponent(epId)}?hash=${vidMatch[1]}&domain=www.eporner.com&fallback=false`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36',
            Referer: embedUrl,
          },
        }
      );
      if (cfgRes.ok) {
        const cfg = await cfgRes.json().catch(() => null);
        const sources = cfg?.sources?.mp4 || {};
        for (const [qLabel, srcObj] of Object.entries(sources)) {
          if (srcObj?.src) {
            streams.push({ label: `Direct MP4 ${qLabel}`, url: srcObj.src, quality: qLabel });
          }
        }
      }
    }

    return { ok: true, streams, embedUrl };
  } catch {
    return { ok: false, streams: [], embedUrl };
  }
}

// ─────────────────────── MAIN WORKER ROUTER ───────────────────────

export default {
  async fetch(request, env) {
    try {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      const url = new URL(request.url);
      const path = url.pathname;
      const originUrl = `${url.protocol}//${url.host}`;

      if (path === '/health' || path === '/') {
        return jsonRes({ ok: true, service: 'CinemaVault VIP Кінозал Hub' });
      }

      if (path === '/api/vip/config' && request.method === 'GET') {
        const card1 = cleanPublicConfigValue(await getBotConfig(env, 'card_1', ''));
        const card2 = cleanPublicConfigValue(await getBotConfig(env, 'card_2', ''));
        const supportTelegramUrl = await getBotConfig(env, 'support_tg', env.PUBLIC_SUPPORT_TG || '');
        const paymentLink2m = await getBotConfig(env, 'payment_link_2m', '');
        const paymentLink1y = await getBotConfig(env, 'payment_link_1y', '');
        const payBotToken =
          (await getBotConfig(env, 'vip_pay_bot_token', '')) ||
          env.VIP_PAYMENT_BOT_TOKEN ||
          env.TELEGRAM_BOT_TOKEN ||
          '';
        const providerToken = (await getBotConfig(env, 'tg_provider_token', '')) || env.TELEGRAM_PROVIDER_TOKEN || '';
        const cryptoToken = (await getBotConfig(env, 'crypto_pay_token', '')) || env.CRYPTO_PAY_TOKEN || '';
        const currency = ((await getBotConfig(env, 'pay_currency', 'USD')) || 'USD').toUpperCase();
        const monoToken = (await getBotConfig(env, 'mono_token', '')) || env.MONOBANK_TOKEN || '';
        const stars2m = Math.max(1, Number((await getBotConfig(env, 'stars_2m', '500')) || 500));
        const stars1y = Math.max(1, Number((await getBotConfig(env, 'stars_1y', '2500')) || 2500));
        return jsonRes({
          ok: true,
          card1,
          card2,
          supportTelegramUrl,
          hasTelegramCardPay: Boolean(payBotToken || monoToken),
          hasTelegramStarsPay: Boolean(payBotToken),
          hasCryptoWalletPay: Boolean(cryptoToken),
          hasAutoPayment: Boolean(payBotToken || monoToken || cryptoToken),
          stars2m,
          stars1y,
          paymentLink2m,
          paymentLink1y,
          currency,
          plans: [
            { id: '2m', months: 2, days: 60, priceUsd: Number(env.PLAN_2M_PRICE_USD || 10), stars: stars2m },
            { id: '1y', months: 12, days: 365, priceUsd: Number(env.PLAN_1Y_PRICE_USD || 50), stars: stars1y },
          ],
          hasCardsConfigured: Boolean(card1 || card2 || payBotToken || monoToken || cryptoToken || paymentLink2m || paymentLink1y),
        });
      }

      if (path === '/api/vip/create-card-checkout' && request.method === 'POST') {
        return handleCreateCardCheckout(request, env, originUrl);
      }

      if (path === '/api/vip/mono-webhook' && request.method === 'POST') {
        return handleMonobankWebhook(request, env);
      }

      if (path === '/api/vip/crypto-webhook' && request.method === 'POST') {
        return handleCryptoPayWebhook(request, env);
      }

      if (path === '/api/vip/tg-payment-webhook' && request.method === 'POST') {
        return handleTelegramPaymentWebhook(request, env, originUrl);
      }

      if (path === '/api/vip/request-key' && request.method === 'POST') {
        return handleCreatePaymentRequest(request, env, originUrl);
      }

      if (path === '/api/vip/request-status' && request.method === 'GET') {
        const id = url.searchParams.get('id') || '';
        if (!id || !env.DB) return jsonRes({ ok: false, status: 'not_found' }, 404);
        let row = await env.DB.prepare('SELECT status, issued_key, plan_id, card_variant FROM payment_requests WHERE id = ?')
          .bind(id)
          .first();
        if (!row) return jsonRes({ ok: false, status: 'not_found' }, 404);
        // Active poll backup for @CryptoBot (Telegram Crypto Pay) in case no webhook is set
        if (row.status === 'pending' && String(row.card_variant || '').startsWith('crypto:')) {
          const cryptoInvId = String(row.card_variant).slice(7);
          const cryptoTok = (await getBotConfig(env, 'crypto_pay_token', '')) || env.CRYPTO_PAY_TOKEN || '';
          if (cryptoTok && cryptoInvId) {
            try {
              const cRes = await fetch(
                `https://pay.crypt.bot/api/getInvoices?invoice_ids=${encodeURIComponent(cryptoInvId)}`,
                { headers: { 'Crypto-Pay-API-Token': cryptoTok } }
              );
              const cJson = await cRes.json().catch(() => null);
              const inv = Array.isArray(cJson?.result?.items) ? cJson.result.items[0] : null;
              if (inv?.status === 'paid') {
                const paidAmt = `${inv.paid_amount || inv.amount} ${inv.paid_asset || inv.fiat || 'USD'}`;
                const issuedKey = await approveAndReportAutoDeal(
                  env,
                  id,
                  row.plan_id === '1y' ? '1y' : '2m',
                  'Telegram Crypto Pay',
                  paidAmt
                );
                if (issuedKey) {
                  row = { ...row, status: 'approved', issued_key: issuedKey };
                }
              }
            } catch {}
          }
        }
        // Active poll backup for Monobank Acquiring in case webhook hasn't arrived yet
        if (row.status === 'pending' && String(row.card_variant || '').startsWith('mono:')) {
          const monoInvId = String(row.card_variant).slice(5);
          const monoTok = (await getBotConfig(env, 'mono_token', '')) || env.MONOBANK_TOKEN || '';
          if (monoTok && monoInvId) {
            try {
              const stRes = await fetch(
                `https://api.monobank.ua/api/merchant/invoice/status?invoiceId=${encodeURIComponent(monoInvId)}`,
                { headers: { 'X-Token': monoTok } }
              );
              const stJson = await stRes.json().catch(() => null);
              if (stJson?.status === 'success') {
                const uah = stJson.amount ? `${(Number(stJson.amount) / 100).toFixed(2)} UAH` : '';
                const issuedKey = await approveAndReportAutoDeal(
                  env,
                  id,
                  row.plan_id === '1y' ? '1y' : '2m',
                  'Monobank Pay',
                  uah
                );
                if (issuedKey) {
                  row = { ...row, status: 'approved', issued_key: issuedKey };
                }
              }
            } catch {}
          }
        }
        return jsonRes({
          ok: true,
          status: row.status,
          issuedKey: row.issued_key || null,
          planId: row.plan_id,
        });
      }

      if (path === '/api/vip/img' && request.method === 'GET') {
        const target = url.searchParams.get('u') || '';
        try {
          const u = new URL(target);
          if (u.protocol !== 'https:' && u.protocol !== 'http:') {
            return new Response('Bad url', { status: 400 });
          }
          const imgRes = await fetch(u.toString(), {
            headers: {
              'User-Agent': EDGE_HEADERS['User-Agent'],
              Referer: `${u.protocol}//${u.host}/`,
              Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            },
          });
          if (!imgRes.ok) {
            return new Response('Image unavailable', { status: 404 });
          }
          const hdrs = new Headers();
          hdrs.set('Content-Type', imgRes.headers.get('content-type') || 'image/jpeg');
          hdrs.set('Cache-Control', 'public, max-age=86400');
          hdrs.set('Access-Control-Allow-Origin', '*');
          return new Response(imgRes.body, { status: 200, headers: hdrs });
        } catch {
          return new Response('Invalid url', { status: 400 });
        }
      }

      if (path === '/admin/action' && request.method === 'GET') {
        return handleAdminAction(url, env);
      }

      if (path === '/admin/panel') {
        return handleAdminPanel(request, url, env, originUrl);
      }

      if (path === '/api/vip/activate' && request.method === 'POST') {
        return handleActivateOrVerify(request, env, true);
      }

      if (path === '/api/vip/verify' && request.method === 'POST') {
        return handleActivateOrVerify(request, env, false);
      }

      if (path === '/api/vip/catalog' && request.method === 'GET') {
        const genre = url.searchParams.get('genre') || 'novelties';
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
        const order = url.searchParams.get('order') || (genre === 'novelties' ? 'year' : 'popularity');
        const items = await fetchCombinedVipCatalog({ genre, page, order });
        return jsonRes({ ok: true, items, page, genre });
      }

      if (path === '/api/vip/search' && request.method === 'GET') {
        const q = url.searchParams.get('q') || '';
        const genre = url.searchParams.get('genre') || 'all';
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
        const items = await fetchCombinedVipCatalog({ query: q, genre, page, order: 'popularity' });
        return jsonRes({ ok: true, items, query: q });
      }

      if (path === '/api/vip/stream' && request.method === 'GET') {
        const id = url.searchParams.get('id') || '';
        if (!id) return jsonRes({ ok: false, error: 'Missing id' }, 400);
        const data = await extractDirectStreams(id);
        return jsonRes(data);
      }

      // ─────────────────────── AUTONOMOUS SELF-HEAL & OTA REMOTE CONFIG ───────────────────────
      if (path === '/api/self-heal/manifest' && request.method === 'GET') {
        const manifest = await getSelfHealManifest(env);
        return jsonRes({ ok: true, manifest });
      }

      if (path === '/api/self-heal/manifest' && request.method === 'POST') {
        if (!isAuthorizedSelfHealRequest(request, env)) {
          return jsonRes({ ok: false, error: 'Unauthorized' }, 401);
        }
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
          return jsonRes({ ok: false, error: 'Invalid manifest JSON' }, 400);
        }
        const saved = await saveSelfHealManifest(env, body, 'github-action');
        if (body.report) {
          await saveHealthReport(env, 'github', body.report);
        }
        return jsonRes({ ok: true, manifest: saved });
      }

      if (path === '/api/self-heal/probe-and-repair' && request.method === 'POST') {
        if (!isAuthorizedSelfHealRequest(request, env)) {
          return jsonRes({ ok: false, error: 'Unauthorized' }, 401);
        }
        const result = await probeAndRepairManifest(env, 'manual');
        return jsonRes({ ok: true, ...result });
      }

      if (path === '/api/self-heal/telemetry' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const brokenUrl = String(body?.url || '').trim().slice(0, 500);
        const category = String(body?.category || 'sports').trim().slice(0, 64);
        if (brokenUrl) {
          await recordClientBrokenTelemetry(env, brokenUrl, category);
        }
        return jsonRes({ ok: true });
      }

      if (path === '/api/self-heal/status' && request.method === 'GET') {
        const [manifest, latestReport] = await Promise.all([
          getSelfHealManifest(env),
          getLatestHealthReport(env),
        ]);
        return jsonRes({
          ok: true,
          updatedAt: manifest.updatedAt,
          version: manifest.version,
          healthyStreams: Object.keys(manifest.hlsNodes || {}).length + (manifest.extraHlsChannels?.length || 0),
          quarantinedCount: (manifest.quarantinedUrls || []).length,
          strmfreeMirrors: manifest.strmfreeMirrors,
          latestReport,
        });
      }

      // ─────────────────────── SPORTSRC FOOTBALL CACHED PROXY (120s D1 CACHE) ───────────────────────
      if (path === '/api/sports/football' && request.method === 'GET') {
        const data = await getCachedSportSrcFootball(env);
        return jsonRes(data);
      }

      if (path === '/api/sports/football/streams' && request.method === 'GET') {
        const id = (url.searchParams.get('id') || '').trim();
        if (!id) return jsonRes({ ok: false, error: 'Missing id' }, 400);
        const data = await getCachedSportSrcMatchStreams(env, id);
        return jsonRes(data);
      }

      return jsonRes({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      return jsonRes({ ok: false, error: String(err?.message || err) }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(probeAndRepairManifest(env, 'cron'));
  },
};

// ─────────────────────── SELF-HEAL & OTA CONFIG HELPERS ───────────────────────
const DEFAULT_SELF_HEAL_MANIFEST = {
  version: 1,
  updatedAt: 0,
  updatedBy: 'default',
  strmfreeMirrors: [
    'https://strmfree.st',
    'https://strmfree.pk',
    'https://streamfree.top',
  ],
  rezkaMirrors: [
    'api.kinogram.best',
    'api.namy.ws',
    'api.embess.ws',
    'api.delivembd.ws',
  ],
  hlsNodes: {
    nbcSportsNow: 'https://d4whmvwm0rdvi.cloudfront.net/10007/99993008/hls/master.m3u8?ads.xumo_channelId=99993008',
    beinXtra: 'https://bein-xtra-bein.amagi.tv/playlist.m3u8',
    beinXtraEs: 'https://dc1644a9jazgj.cloudfront.net/beIN_Sports_Xtra_Espanol.m3u8',
    cbsGolazo: 'https://dai.google.com/linear/hls/event/7f3Wv6f7QEKfQna22jHqLQ/master.m3u8',
    cbsSportsHq: 'https://jmp2.uk/plu-5e9f2c05172a0f0007db4786.m3u8',
    daznCombat: 'https://jmp2.uk/plu-64d626ac9b414d000820e2fc.m3u8',
    daznFootball: 'https://jmp2.uk/plu-64afe50c5dc16600087f3227.m3u8',
    fifaPlusUs: 'https://d2w9q46ikgrcwx.cloudfront.net/v1/master/3722c60a815c199d9c0ef36c5b73da68a62b09d1/cc-of5cbk3sav3w5/v1/sysdata_s_p_a_fifa_7/samsungheadend_us/latest/main/hls/playlist.m3u8',
    fifaPlusGlobal: 'https://d63fabad.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/UmFrdXRlblRWLWVzX0ZJRkFQbHVzU3BhbmlzaF9ITFM/playlist.m3u8',
    traceSportStars: 'https://trace-sportstars-samsungnz.amagi.tv/playlist.m3u8',
    gloryKickboxing: 'https://6f972d29.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/UmFrdXRlblRWLWV1X0dsb3J5S2lja2JveGluZ19ITFM/playlist.m3u8',
    persianaFight: 'https://fighthls.persiana.live/hls/stream.m3u8',
    aciMotorsport: 'https://webstream.multistream.it/memfs/e2cb3629-c1a2-495b-b43a-9eb386f04ed8.m3u8',
    redBullMaster: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
    redBullRakuten: 'https://3ea22335.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/UmFrdXRlblRWLWdiX1JlZEJ1bGxUVl9ITFM/playlist.m3u8',
    fastFunBox: 'https://dash3.antik.sk/live/test_fast_and_funbox_medium_atk/playlist.m3u8',
    espnOcho: 'https://d3b6q2ou5kp8ke.cloudfront.net/ESPNTheOcho.m3u8',
    eurosport1: 'https://r.eu.cdn-redge.media/livehls/oeu/mt/live/eurosport_1/live.livx/playlist.m3u8',
    eurosport2: 'https://r.eu.cdn-redge.media/livehls/oeu/mt/live/eurosport_2/live.livx/playlist.m3u8',
  },
  extraHlsChannels: [],
  quarantinedUrls: [],
  healthSummary: {
    totalChecked: 0,
    healthyCount: 0,
    repairedCount: 0,
    lastProbeIso: '',
  },
};

function isAuthorizedSelfHealRequest(request, env) {
  const secret = env.SELF_HEAL_TOKEN || env.ADMIN_SECRET || env.TELEGRAM_BOT_TOKEN || '';
  if (!secret) return false;
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const headerToken = request.headers.get('x-self-heal-token') || '';
  return bearer === secret || headerToken === secret;
}

async function ensureSelfHealTables(env) {
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS remote_config (config_key TEXT PRIMARY KEY, config_json TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT)'
  ).run();
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS health_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, total_checked INTEGER NOT NULL DEFAULT 0, healthy_count INTEGER NOT NULL DEFAULT 0, repaired_count INTEGER NOT NULL DEFAULT 0, details_json TEXT, created_at INTEGER NOT NULL)'
  ).run();
}

async function getSelfHealManifest(env) {
  try {
    await ensureSelfHealTables(env);
    const row = await env.DB.prepare('SELECT config_json, updated_at, updated_by FROM remote_config WHERE config_key = ?')
      .bind('self_heal_manifest')
      .first();
    if (row?.config_json) {
      const parsed = JSON.parse(row.config_json);
      return {
        ...DEFAULT_SELF_HEAL_MANIFEST,
        ...parsed,
        hlsNodes: { ...DEFAULT_SELF_HEAL_MANIFEST.hlsNodes, ...(parsed.hlsNodes || {}) },
        updatedAt: row.updated_at || parsed.updatedAt || 0,
        updatedBy: row.updated_by || parsed.updatedBy || 'd1',
      };
    }
  } catch {}
  return DEFAULT_SELF_HEAL_MANIFEST;
}

async function saveSelfHealManifest(env, manifestPatch, updatedBy = 'system') {
  await ensureSelfHealTables(env);
  const current = await getSelfHealManifest(env);
  const now = Date.now();
  const next = {
    ...current,
    ...manifestPatch,
    version: (Number(current.version) || 1) + 1,
    updatedAt: now,
    updatedBy,
    hlsNodes: {
      ...current.hlsNodes,
      ...(manifestPatch.hlsNodes || {}),
    },
  };
  await env.DB.prepare(
    'INSERT OR REPLACE INTO remote_config (config_key, config_json, updated_at, updated_by) VALUES (?, ?, ?, ?)'
  )
    .bind('self_heal_manifest', JSON.stringify(next), now, updatedBy)
    .run();
  return next;
}

async function saveHealthReport(env, source, report) {
  await ensureSelfHealTables(env);
  await env.DB.prepare(
    'INSERT INTO health_reports (source, total_checked, healthy_count, repaired_count, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(
      source,
      Number(report.totalChecked || 0),
      Number(report.healthyCount || 0),
      Number(report.repairedCount || 0),
      JSON.stringify(report.details || {}),
      Date.now()
    )
    .run();
}

async function getLatestHealthReport(env) {
  try {
    await ensureSelfHealTables(env);
    const row = await env.DB.prepare(
      'SELECT source, total_checked, healthy_count, repaired_count, details_json, created_at FROM health_reports ORDER BY id DESC LIMIT 1'
    ).first();
    if (!row) return null;
    return {
      source: row.source,
      totalChecked: row.total_checked,
      healthyCount: row.healthy_count,
      repairedCount: row.repaired_count,
      details: row.details_json ? JSON.parse(row.details_json) : {},
      createdAt: row.created_at,
    };
  } catch {
    return null;
  }
}

async function recordClientBrokenTelemetry(env, brokenUrl, category) {
  try {
    await saveHealthReport(env, 'client', {
      totalChecked: 1,
      healthyCount: 0,
      repairedCount: 0,
      details: { brokenUrl, category },
    });
  } catch {}
}

async function probeHlsUrlEdge(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'CinemaVault-SelfHeal-Probe/3.8.8' },
    });
    if (!res.ok) return false;
    const text = await res.text();
    return text.includes('#EXTM3U');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function probeAndRepairManifest(env, source = 'cron') {
  const current = await getSelfHealManifest(env);
  const mirrors = Array.isArray(current.strmfreeMirrors) ? current.strmfreeMirrors : DEFAULT_SELF_HEAL_MANIFEST.strmfreeMirrors;
  const healthyMirrors = [];
  for (const m of mirrors) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const r = await fetch(`${m}/streams`, { signal: ctrl.signal });
      clearTimeout(t);
      if (r.ok) {
        const j = await r.json().catch(() => null);
        if (j && j.streams) healthyMirrors.push(m);
      }
    } catch {}
  }

  const hlsEntries = Object.entries(current.hlsNodes || {});
  const quarantined = new Set();
  let healthyHls = 0;
  for (const [, hlsUrl] of hlsEntries) {
    const ok = await probeHlsUrlEdge(hlsUrl);
    if (ok) healthyHls++;
    else quarantined.add(hlsUrl);
  }

  const totalChecked = mirrors.length + hlsEntries.length;
  const healthyCount = healthyMirrors.length + healthyHls;
  const repairedCount = quarantined.size;

  const updated = await saveSelfHealManifest(
    env,
    {
      strmfreeMirrors: healthyMirrors.length > 0 ? healthyMirrors : mirrors,
      quarantinedUrls: Array.from(quarantined),
      healthSummary: {
        totalChecked,
        healthyCount,
        repairedCount,
        lastProbeIso: new Date().toISOString(),
      },
    },
    source
  );

  await saveHealthReport(env, source, {
    totalChecked,
    healthyCount,
    repairedCount,
    details: {
      healthyMirrors,
      quarantinedCount: quarantined.size,
    },
  });

  return { manifest: updated, totalChecked, healthyCount, repairedCount };
}

// ─────────────────────── SPORTSRC FOOTBALL CACHED PROXY ───────────────────────
const SPORTSRC_DEFAULT_KEY = '22411aeb3d7519b7395691458dff7d9f';
const SPORTSRC_LIST_TTL_MS = 120 * 1000;
const SPORTSRC_DETAIL_TTL_MS = 180 * 1000;

async function getSportSrcApiKey(env) {
  return env.SPORTSRC_API_KEY || (await getBotConfig(env, 'sportsrc_api_key', '')) || SPORTSRC_DEFAULT_KEY;
}

async function getCachedSportSrcFootball(env) {
  await ensureSelfHealTables(env);
  const now = Date.now();
  try {
    const row = await env.DB.prepare('SELECT config_json, updated_at FROM remote_config WHERE config_key = ?')
      .bind('sportsrc_football_cache')
      .first();
    if (row?.config_json && row.updated_at && now - row.updated_at < SPORTSRC_LIST_TTL_MS) {
      return JSON.parse(row.config_json);
    }
  } catch {}

  const apiKey = await getSportSrcApiKey(env);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5500);
  try {
    const res = await fetch('https://api.sportsrc.org/v2/?type=matches&sport=football', {
      signal: ctrl.signal,
      headers: { 'X-API-KEY': apiKey, 'User-Agent': 'CinemaVault-SportSRC-Proxy/3.8.8' },
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !Array.isArray(json.data)) {
      return { ok: false, error: json?.message || `HTTP ${res.status}`, matches: [] };
    }

    const matches = [];
    for (const group of json.data) {
      if (group?.league?.locked) continue;
      const leagueName = group?.league?.name || 'Football';
      const country = group?.league?.country || '';
      for (const m of group?.matches || []) {
        if (!m?.id || !m?.has_stream) continue;
        matches.push({
          id: m.id,
          title: m.title || '',
          timestamp: Number(m.timestamp) || 0,
          status: m.status || 'notstarted',
          statusDetail: m.status_detail || '',
          league: country ? `${leagueName} (${country})` : leagueName,
          leagueLogo: group?.league?.logo || '',
          homeName: m.teams?.home?.name || '',
          awayName: m.teams?.away?.name || '',
          homeLogo: m.teams?.home?.badge || '',
          awayLogo: m.teams?.away?.badge || '',
          homeScore: m.score?.current?.home,
          awayScore: m.score?.current?.away,
        });
      }
    }

    const payload = { ok: true, cachedAt: now, count: matches.length, matches };
    await env.DB.prepare('INSERT OR REPLACE INTO remote_config (config_key, config_json, updated_at, updated_by) VALUES (?, ?, ?, ?)')
      .bind('sportsrc_football_cache', JSON.stringify(payload), now, 'sportsrc-proxy')
      .run();
    return payload;
  } catch (err) {
    return { ok: false, error: String(err?.message || err), matches: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function getCachedSportSrcMatchStreams(env, matchId) {
  await ensureSelfHealTables(env);
  const now = Date.now();
  const cacheKey = `sportsrc_detail_${matchId.slice(0, 80)}`;
  try {
    const row = await env.DB.prepare('SELECT config_json, updated_at FROM remote_config WHERE config_key = ?')
      .bind(cacheKey)
      .first();
    if (row?.config_json && row.updated_at && now - row.updated_at < SPORTSRC_DETAIL_TTL_MS) {
      return JSON.parse(row.config_json);
    }
  } catch {}

  const apiKey = await getSportSrcApiKey(env);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`https://api.sportsrc.org/v2/?type=detail&id=${encodeURIComponent(matchId)}`, {
      signal: ctrl.signal,
      headers: { 'X-API-KEY': apiKey, 'User-Agent': 'CinemaVault-SportSRC-Proxy/3.8.8' },
    });
    const json = await res.json().catch(() => null);
    const rawSources = Array.isArray(json?.data?.sources) ? json.data.sources : [];
    const sources = rawSources
      .filter((s) => s && typeof s.embedUrl === 'string' && s.embedUrl.startsWith('http'))
      .map((s) => ({
        id: String(s.id || s.streamNo || Math.random()),
        source: String(s.source || 'HD'),
        embedUrl: s.embedUrl,
        hd: Boolean(s.hd),
        language: String(s.language || 'Unknown'),
      }));

    const payload = { ok: sources.length > 0, cachedAt: now, sources };
    await env.DB.prepare('INSERT OR REPLACE INTO remote_config (config_key, config_json, updated_at, updated_by) VALUES (?, ?, ?, ?)')
      .bind(cacheKey, JSON.stringify(payload), now, 'sportsrc-proxy')
      .run();
    return payload;
  } catch (err) {
    return { ok: false, error: String(err?.message || err), sources: [] };
  } finally {
    clearTimeout(timer);
  }
}
