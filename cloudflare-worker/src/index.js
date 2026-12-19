/**
 * CinemaVault PRO — Velvet Royale 18+ Cloudflare Worker
 * Handles:
 *  1) Subscription Key Activation, Verification & Device Binding (D1)
 *  2) Direct Full-Length 18+ Movie & Adult Animation Catalog + Stream Extraction
 *  3) Telegram VIP Payment & Key Issuance Bot Webhook (2 Card Options)
 */

const MASTER_KEY_SHA256 = '8e7f2726d07f30b311eff188461a5efc1abfca34944186244eb5d25d0a87dc6e';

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

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '').trim()));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateVipKeyCode(planId) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = (len) => {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  };
  const prefix = planId === '1y' ? 'CV-ROYAL' : 'CV-VIP';
  return `${prefix}-${rand(4)}-${rand(4)}`;
}

async function tgCall(env, method, payload) {
  if (!env.TELEGRAM_BOT_TOKEN) return null;
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => null);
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

  // 1. Check Owner Perpetual Master Key via SHA-256
  const hash = await sha256Hex(rawKey);
  if (hash === MASTER_KEY_SHA256) {
    return jsonRes({
      ok: true,
      valid: true,
      planId: 'master',
      planLabel: 'ROYAL MASTER • Вічний доступ',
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

  // Bind device (max 2 devices per key)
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
    if (count >= (row.max_devices || 2)) {
      return jsonRes(
        {
          ok: false,
          valid: false,
          error: `Ліміт пристроїв (${row.max_devices || 2}) для цього ключа вичерпано.`,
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

  // First activation sets timer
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
      error: 'Термін дії вашого VIP-ключа закінчився. Продовжіть підписку в Telegram.',
    });
  }

  const msLeft = row.is_perpetual ? 99999 * 86400000 : Math.max(0, (expiresAt || now) - now);
  const daysRemaining = Math.max(1, Math.ceil(msLeft / 86400000));

  return jsonRes({
    ok: true,
    valid: true,
    planId: row.plan_id,
    planLabel: row.plan_id === '1y' ? 'ROYAL • 1 Рік' : 'VIP • 2 Місяці',
    isPerpetual: Boolean(row.is_perpetual),
    activatedAt,
    expiresAt,
    daysRemaining,
  });
}

// ─────────────────────── DIRECT 18+ FULL-LENGTH CATALOG & STREAM EXTRACTOR ───────────────────────

const GENRE_QUERIES = {
  all: 'full movie feature',
  feature: 'full movie feature film',
  novelties: 'full movie 2025 2026',
  romance: 'romantic erotic full movie',
  hentai: 'hentai uncensored anime',
  animation3d: '3d animation hentai full',
  classic: 'classic retro full movie',
  '4k': '4k full movie',
};

function mapEpornerVideo(v, isAnimation = false) {
  const sec = Number(v.length_sec || 0);
  const min = Math.round(sec / 60);
  const title = String(v.title || 'Feature Film').trim();
  const poster =
    v.default_thumb?.src ||
    (Array.isArray(v.thumbs) && v.thumbs[0]?.src) ||
    '';
  const tags = String(v.keywords || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4);

  return {
    id: `vip-ep-${v.id}`,
    externalId: String(v.id),
    title,
    originalTitle: title,
    overview: `Повнометражна картина (${min} хв). Прямий високошвидкісний потік HD/4K без обмежень.`,
    posterPath: poster,
    backdropPath: poster,
    releaseDate: v.added ? String(v.added).slice(0, 10) : '2025-01-01',
    year: v.added ? parseInt(String(v.added).slice(0, 4), 10) : 2025,
    rating: Math.min(9.9, Math.max(7.0, Number(v.rate || 4.3) * 2)),
    voteCount: Number(v.views || 12000),
    mediaType: isAnimation ? 'anime' : 'movie',
    genres: isAnimation ? ['Анімація 18+', 'Хентай', ...tags.slice(0, 2)] : ['Повний фільм 18+', ...tags.slice(0, 2)],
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
    const minLengthSec = isAnim ? 1100 : 2400;
    const q = query.trim()
      ? isAnim
        ? `${query.trim()} hentai`
        : query.trim()
      : GENRE_QUERIES[genre] || GENRE_QUERIES.all;

    const apiOrder =
      order === 'year' ? 'latest' : order === 'rating' ? 'top-rated' : 'most-popular';

    const url = `https://www.eporner.com/api/v2/video/search/?query=${encodeURIComponent(
      q
    )}&per_page=40&page=${page}&thumbsize=big&order=${apiOrder}&gay=0&lq=0&format=json`;

    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];
    const text = await res.text();
    const data = JSON.parse(text);
    const list = Array.isArray(data?.videos) ? data.videos : [];
    return list
      .filter((v) => Number(v.length_sec || 0) >= minLengthSec)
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

function parseDurationMinutes(durStr) {
  const parts = String(durStr || '')
    .split(':')
    .map((n) => parseInt(n, 10))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 3) return parts[0] * 60 + parts[1];
  if (parts.length === 2) return parts[0];
  return 0;
}

async function fetchRedTubeFullMovies({ query = '', genre = 'all', page = 1, order = 'popularity' }) {
  try {
    const isAnim = genre === 'hentai' || genre === 'animation3d';
    const minMinutes = isAnim ? 10 : 40;
    const q = query.trim()
      ? isAnim
        ? `${query.trim()} hentai`
        : query.trim()
      : genre === 'hentai'
        ? 'hentai'
        : genre === 'animation3d'
          ? '3d hentai'
          : GENRE_QUERIES[genre] || 'full movie';
    const ordering = order === 'year' ? 'newest' : order === 'rating' ? 'rating' : 'mostviewed';
    const url = `https://api.redtube.com/?data=redtube.Videos.searchVideos&output=json&search=${encodeURIComponent(
      q
    )}&thumbsize=big&ordering=${ordering}&page=${page}`;

    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];
    const text = await res.text();
    const data = JSON.parse(text);
    const list = Array.isArray(data?.videos) ? data.videos : [];
    const out = [];
    for (const entry of list) {
      const v = entry?.video;
      if (!v || !v.video_id) continue;
      const mins = parseDurationMinutes(v.duration);
      if (mins < minMinutes) continue;
      const title = String(v.title || 'Feature Film').trim();
      const rawTags = Array.isArray(v.tags) ? v.tags.map((t) => t.tag_name).filter(Boolean).slice(0, 3) : [];
      const ratingNum = Math.min(9.9, Math.max(7.1, (Number(v.rating || 78) / 10)));
      const yearMatch = String(v.publish_date || '').match(/(\d{4})/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : 2024;
      const animFlag = isAnim || /hentai|anime|3d|cartoon/i.test(`${title} ${rawTags.join(' ')}`);

      out.push({
        id: `vip-rt-${v.video_id}`,
        externalId: `rt-${v.video_id}`,
        title,
        originalTitle: title,
        overview: `Повнометражна картина (${mins} хв) • Прямий високошвидкісний потік HD/4K без обмежень.`,
        posterPath: v.default_thumb || v.thumb || '',
        backdropPath: v.default_thumb || v.thumb || '',
        releaseDate: v.publish_date ? String(v.publish_date).slice(0, 10) : `${year}-01-01`,
        year,
        rating: Math.round(ratingNum * 10) / 10,
        voteCount: Number(v.views || 15000),
        mediaType: animFlag ? 'cartoon' : 'movie',
        genres: animFlag ? ['Анімація 18+', 'Хентай', ...rawTags.slice(0, 1)] : ['Повний фільм 18+', ...rawTags.slice(0, 2)],
        duration: mins,
        quality: /4k|2160/i.test(title) ? '4K HDR' : '1080p Ultra',
        embedUrl: v.embed_url || `https://embed.redtube.com/?id=${v.video_id}`,
        watchPageUrl: v.url || '',
        isVelvetVip: true,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchCombinedVipCatalog(opts) {
  const [rtList, epList] = await Promise.all([
    fetchRedTubeFullMovies(opts),
    fetchEpornerFullMovies(opts),
  ]);
  const seen = new Set();
  const merged = [];
  for (const item of [...epList, ...rtList]) {
    const key = String(item.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    merged.push(item);
  }
  return merged;
}

async function extractDirectStreams(videoId) {
  const rawId = String(videoId || '').trim();
  if (rawId.startsWith('rt-') || rawId.startsWith('vip-rt-')) {
    const rtId = rawId.replace(/^(vip-)?rt-/, '');
    const embedUrl = `https://embed.redtube.com/?id=${encodeURIComponent(rtId)}`;
    try {
      const embedRes = await fetch(embedUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36',
          Referer: 'https://www.redtube.com/',
        },
      });
      const html = await embedRes.text();
      const streams = [];
      const seenUrls = new Set();
      const pushStream = (rawUrl, labelHint) => {
        const clean = String(rawUrl || '').replace(/\\\//g, '/').trim();
        if (!clean.startsWith('http') || seenUrls.has(clean)) return;
        seenUrls.add(clean);
        const q = /2160|4k/i.test(clean)
          ? '4K'
          : /1080/i.test(clean)
            ? '1080p'
            : /720/i.test(clean)
              ? '720p'
              : /480/i.test(clean)
                ? '480p'
                : labelHint || 'HD';
        const isHls = clean.includes('.m3u8');
        streams.push({
          label: `Direct ${isHls ? 'HLS' : 'MP4'} ${q}`,
          url: clean,
          quality: q,
        });
      };

      const m3u8Matches = html.match(/https?:\\?\/\\?\/[^"'\s]+\.m3u8[^"'\s]*/gi) || [];
      for (const u of m3u8Matches) pushStream(u, '1080p');

      const mp4Matches = html.match(/https?:\\?\/\\?\/[^"'\s]+\.mp4[^"'\s]*/gi) || [];
      for (const u of mp4Matches) pushStream(u, '720p');

      return { ok: true, streams, embedUrl };
    } catch {
      return { ok: false, streams: [], embedUrl };
    }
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

// ─────────────────────── TELEGRAM BOT WEBHOOK ───────────────────────

async function handleTelegramUpdate(update, env) {
  const adminId = String(env.ADMIN_CHAT_ID || '420594878');

  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = String(cq.message?.chat?.id || cq.from?.id);
    const data = String(cq.data || '');

    // Answer callback spinner immediately
    await tgCall(env, 'answerCallbackQuery', { callback_query_id: cq.id });

    if (data.startsWith('plan:')) {
      const parts = data.split(':');
      const planId = parts[1] || '2m';
      const deviceId = parts[2] || '';
      const price = planId === '1y' ? '50' : '10';
      const planTitle = planId === '1y' ? '👑 ROYAL 1 Рік (365 днів)' : '💎 VIP 2 Місяці (60 днів)';

      await tgCall(env, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: [
          `<b>${planTitle} — $${price}</b>`,
          '',
          'Оберіть зручний варіант оплати карткою нижче:',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [
            [{ text: '💳 Варіант №1 (Картка UA / Monobank)', callback_data: `pay:card1:${planId}:${deviceId}` }],
            [{ text: '💳 Варіант №2 (Міжнародна / Альтернативна)', callback_data: `pay:card2:${planId}:${deviceId}` }],
            [{ text: '⬅️ Назад до тарифів', callback_data: 'menu:plans' }],
          ],
        },
      });
      return;
    }

    if (data.startsWith('pay:')) {
      const [, cardVar, planId, deviceId] = data.split(':');
      const cardText = await getBotConfig(
        env,
        cardVar === 'card2' ? 'card_2' : 'card_1',
        'Реквізити уточнюйте у адміністратора'
      );
      const price = planId === '1y' ? '50' : '10';
      const planName = planId === '1y' ? '1 Рік ($50)' : '2 Місяці ($10)';

      await tgCall(env, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: [
          `💳 <b>Реквізити для оплати (${cardVar === 'card2' ? 'Варіант №2' : 'Варіант №1'})</b>`,
          `📦 Тариф: <b>${planName}</b>`,
          '',
          `<code>${cardText}</code>`,
          '',
          '📸 <b>Після переказу просто надішліть у цей чат скріншот чека або квитанцію</b> — ви автоматично отримаєте ключ доступу!',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ Я оплатив(ла) — надіслати заявку', callback_data: `paid:${planId}:${cardVar}:${deviceId || ''}` }],
          ],
        },
      });
      return;
    }

    if (data.startsWith('paid:')) {
      const [, planId, cardVar, deviceId] = data.split(':');
      const reqId = `REQ-${Date.now().toString(36).toUpperCase()}`;
      const amount = planId === '1y' ? 50 : 10;

      if (env.DB) {
        await env.DB.prepare(
          `INSERT INTO payment_requests
            (id, tg_user_id, tg_username, tg_first_name, device_id, plan_id, amount_usd, card_variant, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
        )
          .bind(
            reqId,
            chatId,
            cq.from?.username || '',
            cq.from?.first_name || '',
            deviceId || '',
            planId,
            amount,
            cardVar || 'card1',
            Date.now(),
            Date.now()
          )
          .run();
      }

      await tgCall(env, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: `⏳ Заявку <b>#${reqId}</b> створено! Якщо ще не надіслали скрін чека — просто відправте фото сюди в чат. Очікуйте підтвердження.`,
      });

      await tgCall(env, 'sendMessage', {
        chat_id: adminId,
        parse_mode: 'HTML',
        text: [
          `🔔 <b>НОВА ЗАЯВКА НА VIP-КІМНАТУ (${reqId})</b>`,
          `👤 Клієнт: ${cq.from?.first_name || 'User'} (@${cq.from?.username || 'без_ніку'}) [<code>${chatId}</code>]`,
          `💰 Тариф: <b>${planId === '1y' ? '1 рік ($50)' : '2 місяці ($10)'}</b> (${cardVar})`,
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ Видати ключ 2 міс ($10)', callback_data: `adm_approve:${reqId}:2m:${chatId}` }],
            [{ text: '👑 Видати ключ 1 рік ($50)', callback_data: `adm_approve:${reqId}:1y:${chatId}` }],
            [{ text: '❌ Відхилити', callback_data: `adm_reject:${reqId}:${chatId}` }],
          ],
        },
      });
      return;
    }

    if (data.startsWith('adm_approve:') && chatId === adminId) {
      const [, reqId, planId, userChatId] = data.split(':');
      const { keyCode, durationDays } = await issueAccessKey(env, planId, adminId, reqId);
      if (env.DB) {
        await env.DB.prepare(
          'UPDATE payment_requests SET status = ?, issued_key = ?, updated_at = ? WHERE id = ?'
        )
          .bind('approved', keyCode, Date.now(), reqId)
          .run();
      }

      await tgCall(env, 'sendMessage', {
        chat_id: userChatId,
        parse_mode: 'HTML',
        text: [
          '🎉 <b>Оплату підтверджено! Ваш ключ доступу до Velvet Royale 18+:</b>',
          '',
          `🔑 <code>${keyCode}</code>`,
          '',
          `⏱ Термін дії: <b>${durationDays} днів</b> з моменту першої активації.`,
          '📲 Скопіюйте ключ і вставте його в кімнаті <b>Velvet Royale 18+</b> у CinemaVault PRO.',
        ].join('\n'),
      });

      await tgCall(env, 'sendMessage', {
        chat_id: adminId,
        parse_mode: 'HTML',
        text: `✅ Ключ <code>${keyCode}</code> (${durationDays} дн.) видано клієнту <code>${userChatId}</code>.`,
      });
      return;
    }

    if (data.startsWith('adm_reject:') && chatId === adminId) {
      const [, reqId, userChatId] = data.split(':');
      if (env.DB) {
        await env.DB.prepare('UPDATE payment_requests SET status = ?, updated_at = ? WHERE id = ?')
          .bind('rejected', Date.now(), reqId)
          .run();
      }
      await tgCall(env, 'sendMessage', {
        chat_id: userChatId,
        text: '❌ Оплату за заявкою не підтверджено. Якщо ви здійснили переказ, надішліть скріншот чека ще раз.',
      });
      return;
    }

    if (data === 'menu:plans') {
      await sendWelcomePlans(env, chatId, '');
      return;
    }
  }

  const msg = update.message;
  if (!msg) return;
  const chatId = String(msg.chat?.id);
  const text = String(msg.text || '').trim();

  // Admin commands
  if (chatId === adminId) {
    if (text.startsWith('/setcard1 ')) {
      const val = text.slice('/setcard1 '.length).trim();
      await setBotConfig(env, 'card_1', val);
      await tgCall(env, 'sendMessage', { chat_id: adminId, text: `✅ Варіант картки №1 оновлено:\n${val}` });
      return;
    }
    if (text.startsWith('/setcard2 ')) {
      const val = text.slice('/setcard2 '.length).trim();
      await setBotConfig(env, 'card_2', val);
      await tgCall(env, 'sendMessage', { chat_id: adminId, text: `✅ Варіант картки №2 оновлено:\n${val}` });
      return;
    }
    if (text.startsWith('/gen')) {
      const is1y = text.includes('365') || text.includes('1y');
      const { keyCode, durationDays } = await issueAccessKey(env, is1y ? '1y' : '2m', adminId, 'manual');
      await tgCall(env, 'sendMessage', {
        chat_id: adminId,
        parse_mode: 'HTML',
        text: `🔑 Згенеровано ключ на <b>${durationDays} днів</b>:\n<code>${keyCode}</code>`,
      });
      return;
    }
    if (text.startsWith('/revoke ')) {
      const k = text.slice('/revoke '.length).trim().toUpperCase();
      if (env.DB) {
        await env.DB.prepare('UPDATE access_keys SET revoked = 1 WHERE key_code = ?').bind(k).run();
      }
      await tgCall(env, 'sendMessage', { chat_id: adminId, text: `🚫 Ключ ${k} деактивовано.` });
      return;
    }
    if (text === '/stats' && env.DB) {
      const total = await env.DB.prepare('SELECT COUNT(*) as c FROM access_keys').first();
      const active = await env.DB.prepare('SELECT COUNT(*) as c FROM access_keys WHERE activated_at IS NOT NULL AND revoked = 0').first();
      await tgCall(env, 'sendMessage', {
        chat_id: adminId,
        text: `📊 Ключів усього: ${total?.c || 0}\n✅ Активованих: ${active?.c || 0}`,
      });
      return;
    }
  }

  // User sent a photo/receipt -> forward to Admin with instant approve buttons
  if (msg.photo && msg.photo.length > 0 && chatId !== adminId) {
    const fileId = msg.photo[msg.photo.length - 1].file_id;
    const reqId = `CHK-${Date.now().toString(36).toUpperCase()}`;
    await tgCall(env, 'sendPhoto', {
      chat_id: adminId,
      photo: fileId,
      parse_mode: 'HTML',
      caption: `📸 <b>Скріншот оплати (${reqId})</b>\n👤 ${msg.from?.first_name || 'User'} (@${msg.from?.username || 'без_ніку'}) [<code>${chatId}</code>]`,
      reply_markup: {
        inline_keyboard: [
          [{ text: '✅ Видати ключ 2 міс ($10)', callback_data: `adm_approve:${reqId}:2m:${chatId}` }],
          [{ text: '👑 Видати ключ 1 рік ($50)', callback_data: `adm_approve:${reqId}:1y:${chatId}` }],
          [{ text: '❌ Відхилити', callback_data: `adm_reject:${reqId}:${chatId}` }],
        ],
      },
    });
    await tgCall(env, 'sendMessage', {
      chat_id: chatId,
      text: '✅ Чек отримано і передано на перевірку! Ключ прийде сюди одразу після підтвердження.',
    });
    return;
  }

  // Default /start
  const startParam = text.startsWith('/start ') ? text.slice(7).trim() : '';
  await sendWelcomePlans(env, chatId, startParam);
}

async function sendWelcomePlans(env, chatId, startParam) {
  let deviceId = '';
  if (startParam.includes('plan_1y')) {
    deviceId = startParam.split('_').slice(2).join('_');
  } else if (startParam.includes('plan_2m')) {
    deviceId = startParam.split('_').slice(2).join('_');
  }

  await tgCall(env, 'sendMessage', {
    chat_id: chatId,
    parse_mode: 'HTML',
    text: [
      '👑 <b>Ласкаво просимо до Velvet Royale 18+ (CinemaVault PRO)</b>',
      '',
      'Закритий VIP-кінозал преміум-класу:',
      '• 🎬 Повні студійні фільми 4K / 1080p (ніяких уривків)',
      '• ⛩️ Анімація & Хентай 18+',
      '• 🔥 Щоденні новинки та пошук по базі',
      '• ⚡ Прямі швидкі потоки без реклами',
      '',
      'Оберіть тариф для отримання ключа доступу:',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [{ text: '💎 2 місяці — $10 (60 днів)', callback_data: `plan:2m:${deviceId}` }],
        [{ text: '👑 1 рік — $50 (365 днів • Вигідно)', callback_data: `plan:1y:${deviceId}` }],
      ],
    },
  });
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

      if (path === '/health' || path === '/') {
        return jsonRes({ ok: true, service: 'CinemaVault Velvet Royale Hub' });
      }

      if (path === '/api/vip/config' && request.method === 'GET') {
        const card1 = await getBotConfig(env, 'card_1', '');
        const card2 = await getBotConfig(env, 'card_2', '');
        return jsonRes({
          ok: true,
          botUsername: env.TELEGRAM_BOT_USERNAME || 'vinegret_content_assistant_bot',
          plans: [
            { id: '2m', months: 2, days: 60, priceUsd: Number(env.PLAN_2M_PRICE_USD || 10) },
            { id: '1y', months: 12, days: 365, priceUsd: Number(env.PLAN_1Y_PRICE_USD || 50) },
          ],
          hasCardsConfigured: Boolean(card1 && card2),
        });
      }

      if (path === '/api/vip/activate' && request.method === 'POST') {
        return handleActivateOrVerify(request, env, true);
      }

      if (path === '/api/vip/verify' && request.method === 'POST') {
        return handleActivateOrVerify(request, env, false);
      }

      if (path === '/api/vip/catalog' && request.method === 'GET') {
        const genre = url.searchParams.get('genre') || 'all';
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
        const order = url.searchParams.get('order') || 'popularity';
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

      if (path === '/telegram/webhook' && request.method === 'POST') {
        const update = await request.json().catch(() => null);
        if (update) {
          await handleTelegramUpdate(update, env);
        }
        return jsonRes({ ok: true });
      }

      return jsonRes({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      return jsonRes({ ok: false, error: String(err?.message || err) }, 500);
    }
  },
};
