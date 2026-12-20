import fs from 'fs';
import path from 'path';

const CONFIG_PATH = path.resolve('public/remote-config.json');
const WORKER_BASE = 'https://cinemavault-velvet-hub.zod4ix.workers.dev';

const CANDIDATE_STRMFREE_MIRRORS = [
  'https://strmfree.st',
  'https://strmfree.pk',
  'https://streamfree.top',
  'https://strmfree.cc',
  'https://strmfree.live',
];

async function fetchWithTimeout(url, timeoutMs = 5500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const start = Date.now();
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'CinemaVault-Daily-SelfHeal/3.8.8',
        Referer: 'https://vinegret.net/',
      },
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, ms: Date.now() - start };
  } catch (err) {
    return { ok: false, status: 0, text: '', ms: Date.now() - start, error: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function probeHls(url) {
  const res = await fetchWithTimeout(url, 5000);
  const valid = res.ok && res.text.includes('#EXTM3U');
  return { valid, status: res.status, ms: res.ms };
}

function classifySportFromTitle(title) {
  const low = title.toLowerCase();
  if (/nba|basket/i.test(low)) return 'nba';
  if (/ufc|box|fight|glory|mma|combat/i.test(low)) return 'boxing';
  if (/f1|formula|moto|racing|red bull|aci/i.test(low)) return 'f1';
  if (/tennis|atp|wta/i.test(low)) return 'tennis';
  if (/nhl|hockey/i.test(low)) return 'nhl';
  if (/nfl|gridiron/i.test(low)) return 'nfl';
  if (/fifa|bein|golazo|football|soccer|real madrid|dazn/i.test(low)) return 'football';
  return 'all';
}

async function harvestVerifiedExtraHls() {
  const m3uRes = await fetchWithTimeout('https://iptv-org.github.io/iptv/categories/sports.m3u', 7000);
  if (!m3uRes.ok || !m3uRes.text) return [];

  const lines = m3uRes.text.split(/\r?\n/);
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXTINF:')) continue;
    const name = (line.split(',').pop() || 'Sport HD').trim();
    const nextUrl = (lines[i + 1] || '').trim();
    if (
      nextUrl.startsWith('https://') &&
      nextUrl.includes('.m3u8') &&
      !/^https?:\/\/\d+\.\d+\.\d+\.\d+/.test(nextUrl) &&
      /red bull|real madrid|bein|cbs|dazn|espn|eurosport|fifa|fight|glory|nba|motor|tennis|sport/i.test(name)
    ) {
      candidates.push({ name: name.slice(0, 36), sport: classifySportFromTitle(name), url: nextUrl });
      if (candidates.length >= 24) break;
    }
  }

  const verified = [];
  const results = await Promise.all(candidates.map((c) => probeHls(c.url)));
  candidates.forEach((c, idx) => {
    if (results[idx].valid && verified.length < 12) {
      verified.push({
        id: `ota-hls-${verified.length + 1}`,
        name: `${c.name} (OTA Verified)`,
        sport: c.sport,
        url: c.url,
        quality: '1080p HD',
      });
    }
  });
  return verified;
}

async function main() {
  console.log('============================================================');
  console.log('🛡️ CinemaVault PRO — Daily Autonomous Probe & Self-Heal');
  console.log('============================================================');

  const manifest = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const allMirrorCandidates = Array.from(
    new Set([...(manifest.strmfreeMirrors || []), ...CANDIDATE_STRMFREE_MIRRORS])
  );

  // 1. Probe StreamFree mirrors
  const mirrorResults = await Promise.all(
    allMirrorCandidates.map(async (m) => {
      const r = await fetchWithTimeout(`${m}/streams`, 4500);
      let hasStreams = false;
      if (r.ok && r.text) {
        try {
          const j = JSON.parse(r.text);
          hasStreams = Boolean(j && j.streams);
        } catch {}
      }
      return { url: m, ok: hasStreams, ms: r.ms };
    })
  );

  const healthyMirrors = mirrorResults
    .filter((r) => r.ok)
    .sort((a, b) => a.ms - b.ms)
    .map((r) => r.url);

  console.log(`📡 StreamFree mirrors: ${healthyMirrors.length}/${allMirrorCandidates.length} healthy`, healthyMirrors);

  // 2. Probe Rezka movie mirrors
  const rezkaCandidates = manifest.rezkaMirrors || [];
  const rezkaResults = await Promise.all(
    rezkaCandidates.map(async (host) => {
      const r = await fetchWithTimeout(`https://${host}/`, 4000);
      return { host, ok: r.status > 0 && r.status < 500, ms: r.ms };
    })
  );
  const healthyRezka = rezkaResults
    .filter((r) => r.ok)
    .sort((a, b) => a.ms - b.ms)
    .map((r) => r.host);
  console.log(`🎬 Movie mirrors: ${healthyRezka.length}/${rezkaCandidates.length} reachable`);

  // 3. Probe all HLS nodes
  const hlsEntries = Object.entries(manifest.hlsNodes || {});
  const hlsProbes = await Promise.all(
    hlsEntries.map(async ([key, url]) => ({ key, url, ...(await probeHls(url)) }))
  );

  const quarantinedUrls = [];
  let healthyHlsCount = 0;
  for (const p of hlsProbes) {
    if (p.valid) {
      healthyHlsCount++;
    } else {
      quarantinedUrls.push(p.url);
      console.log(`⚠️ Dead HLS detected & quarantined: ${p.key} -> ${p.url} (HTTP ${p.status})`);
    }
  }

  // 4. Harvest fresh verified HTTPS sports HLS channels
  const extraHlsChannels = await harvestVerifiedExtraHls();
  console.log(`📺 Extra verified HLS channels harvested: ${extraHlsChannels.length}`);

  // 5. Probe core APIs (ESPN, Vinegret, Cloudflare Worker)
  const [cfRes, espnRes, vngRes] = await Promise.all([
    fetchWithTimeout(`${WORKER_BASE}/health`, 4000),
    fetchWithTimeout('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard', 4500),
    fetchWithTimeout('https://vinegret.net/wp-json/vng/v1/nba-live', 4500),
  ]);

  const totalChecked = allMirrorCandidates.length + hlsEntries.length + 3;
  const healthyCount =
    healthyMirrors.length +
    healthyHlsCount +
    (cfRes.ok ? 1 : 0) +
    (espnRes.ok ? 1 : 0) +
    (vngRes.ok ? 1 : 0);

  const updatedManifest = {
    ...manifest,
    version: (Number(manifest.version) || 1) + 1,
    updatedAt: Date.now(),
    updatedBy: 'github-daily-self-heal',
    strmfreeMirrors: healthyMirrors.length > 0 ? healthyMirrors : manifest.strmfreeMirrors,
    rezkaMirrors: healthyRezka.length > 0 ? healthyRezka : manifest.rezkaMirrors,
    extraHlsChannels,
    quarantinedUrls,
    healthSummary: {
      totalChecked,
      healthyCount,
      repairedCount: quarantinedUrls.length,
      lastProbeIso: new Date().toISOString(),
    },
  };

  fs.writeFileSync(CONFIG_PATH, JSON.stringify(updatedManifest, null, 2) + '\n', 'utf8');
  console.log(`✅ Updated ${CONFIG_PATH} (v${updatedManifest.version}, ${healthyCount}/${totalChecked} healthy)`);

  // 6. Push OTA manifest to Cloudflare Worker if token is configured
  const token = process.env.SELF_HEAL_TOKEN || process.env.ADMIN_SECRET || '';
  if (token) {
    try {
      const pushRes = await fetch(`${WORKER_BASE}/api/self-heal/manifest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...updatedManifest,
          report: {
            totalChecked,
            healthyCount,
            repairedCount: quarantinedUrls.length,
            details: { healthyMirrors, extraCount: extraHlsChannels.length },
          },
        }),
      });
      console.log(`☁️ Cloudflare OTA push status: ${pushRes.status}`);
    } catch (e) {
      console.warn('☁️ Cloudflare OTA push failed:', e?.message || e);
    }
  } else {
    console.log('ℹ️ SELF_HEAL_TOKEN not set — skipping Cloudflare push (GitHub Raw OTA still updated).');
  }

  // 7. Optional Telegram notification
  const tgToken = process.env.TELEGRAM_BOT_TOKEN || '';
  const tgChat = process.env.TELEGRAM_CHAT_ID || '';
  if (tgToken && tgChat) {
    const msg = [
      '🛡️ <b>CinemaVault PRO — Щоденне Самовідновлення</b>',
      `✅ Вузлів у нормі: <b>${healthyCount}/${totalChecked}</b>`,
      `📡 StreamFree дзеркала: <b>${healthyMirrors.length}</b> активних`,
      `📺 Додаткових HLS: <b>${extraHlsChannels.length}</b> перевірених`,
      `🔧 Карантин битих: <b>${quarantinedUrls.length}</b>`,
      `☁️ OTA версія: <b>v${updatedManifest.version}</b>`,
    ].join('\n');

    await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: tgChat, text: msg, parse_mode: 'HTML' }),
    }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('❌ Daily self-heal fatal error:', err);
  process.exit(1);
});
