import fs from 'fs';
import path from 'path';
import assert from 'assert';

console.log('==========================================================');
console.log('🎬 CinemaVault PRO v3.7.9 — Automated QA Verification Suite');
console.log('==========================================================\n');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

// 1. Dynamic Version Consistency Check across all platform configs (no stale versions!)
test('1. Dynamic version consistency across package.json, updater.ts, build.gradle, main.cjs, index.html, AuthModal, ShareModal, deepLink, authSync', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  const ver = pkg.version;
  assert(/^\d+\.\d+\.\d+$/.test(ver), `package.json version "${ver}" must be valid semver`);

  const updater = fs.readFileSync(path.resolve('src/services/updater.ts'), 'utf8');
  assert(updater.includes(`'${ver}'`) || updater.includes('__APP_VERSION__'), `updater.ts must reference ${ver}`);
  assert(!updater.includes('macOS.dmg'), 'updater.ts must not offer macOS dmg downloads');

  const gradle = fs.readFileSync(path.resolve('android/app/build.gradle'), 'utf8');
  assert(
    gradle.includes(`versionName "${ver}"`) || gradle.includes('pkgVersionName'),
    `android/app/build.gradle must sync versionName with package.json (${ver})`
  );
  assert(/versionCode\s+(3[0-9]|[4-9][0-9])/.test(gradle), `android/app/build.gradle must have valid versionCode >= 30`);

  const electronMain = fs.readFileSync(path.resolve('electron/main.cjs'), 'utf8');
  assert(electronMain.includes('PKG_VERSION'), 'electron/main.cjs must use dynamic PKG_VERSION');

  const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
  assert(indexHtml.includes(`v${ver}`), `index.html must reference v${ver}`);

  for (const rel of [
    'src/components/AuthModal.tsx',
    'src/components/ShareModal.tsx',
    'src/services/authSync.ts',
    'src/services/deepLink.ts',
  ]) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert(!content.includes('3.7.5') && !content.includes('3.7.6'), `${rel} must not contain stale 3.7.5/3.7.6 strings`);
    assert(content.includes('APP_VERSION'), `${rel} must use APP_VERSION`);
  }
});

// 2. Projector & Android TV Remote Focus & Remote Keyboard in Sync Modal
test('2. Sync Modal (AuthModal) Projector & TV Remote Keyboard auto-trigger, no focus jumping, focus ring, and D-Pad navigation', () => {
  const authModal = fs.readFileSync(path.resolve('src/components/AuthModal.tsx'), 'utf8');
  assert(authModal.includes('openKeyboardForField'), 'AuthModal must implement openKeyboardForField');
  assert(authModal.includes('triggerFieldFocus'), 'AuthModal must implement triggerFieldFocus');
  assert(authModal.includes('data-nav-row="vk-row-0"') || authModal.includes('data-nav-row={`vk-row-${rIdx}`}'), 'TvVirtualKeyboard rows must have separate data-nav-row attributes for 2D D-Pad navigation');
  assert(authModal.includes('handleInputKeyDown'), 'Inputs must handle Enter/OK key from remote to open keyboard');

  const mainActivity = fs.readFileSync(path.resolve('android/app/src/main/java/net/cinemavault/app/MainActivity.java'), 'utf8');
  const bridgeMethod = mainActivity.slice(mainActivity.indexOf('public void showKeyboard()'), mainActivity.indexOf('public void hideKeyboard()'));
  assert(!bridgeMethod.includes('webView.requestFocus'), 'CinemaJsBridge.showKeyboard() must not steal focus from DOM input via webView.requestFocus()');

  const spatialNav = fs.readFileSync(path.resolve('src/services/spatialNav.ts'), 'utf8');
  assert(spatialNav.includes("source: 'dpad-enter'"), 'spatialNav must dispatch dpad-enter source on input action');
  assert(spatialNav.includes('data-allow-arrow-caret'), 'spatialNav must not trap ArrowLeft/ArrowRight inside inputs on D-Pad remotes');

  const indexCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  assert(indexCss.includes('input:focus,') && indexCss.includes('textarea:focus,'), 'index.css must highlight focused input and textarea elements for TV remotes');
});

// 3. UAKino Player Integration right after HDRezka
test('3. UAKino player integration right after HDRezka in servers.ts and kinobox-player.html', () => {
  const servers = fs.readFileSync(path.resolve('src/services/servers.ts'), 'utf8');
  const providersSection = servers.slice(servers.indexOf('const PROVIDERS: ProviderDef[] = ['));
  const rezkaIdx = providersSection.indexOf("id: 'rezka-embess'");
  const uakinoIdx = providersSection.indexOf("id: 'ua-ashdi'");
  const vidlinkIdx = providersSection.indexOf("id: 'vidlink'");
  assert(rezkaIdx !== -1 && uakinoIdx !== -1 && vidlinkIdx !== -1, 'All primary providers must exist in PROVIDERS');
  assert(uakinoIdx > rezkaIdx && uakinoIdx < vidlinkIdx, 'UAKino (ua-ashdi) must be positioned right after HDRezka and before English providers');
  assert(servers.includes('🇺🇦 UAKino • Український дубляж (Ashdi VIP 1080p)'), 'UAKino provider must display clear UAKino Ukrainian dubbing title');

  const kbHtml = fs.readFileSync(path.resolve('public/kinobox-player.html'), 'utf8');
  assert(kbHtml.includes('resolveUakinoOrAshdi'), 'kinobox-player.html must dynamically resolve UAKino/Ashdi streams via Kinobox API');
});

// 4. Real-Time Cross-Device Ecosystem Synchronization
test('4. Real-Time Ecosystem Synchronization (SSE, playback actions, tombstone favorites, connected devices management)', () => {
  const authSync = fs.readFileSync(path.resolve('src/services/authSync.ts'), 'utf8');
  assert(authSync.includes('EventSource'), 'authSync.ts must implement real-time EventSource (SSE) subscription');
  assert(authSync.includes('broadcastPlaybackAction'), 'authSync.ts must implement broadcastPlaybackAction');
  assert(authSync.includes('disconnectDevice'), 'authSync.ts must support disconnecting devices from the account');
  assert(authSync.includes('revokedDeviceIds'), 'authSync.ts must protect sync against revoked devices');

  const storage = fs.readFileSync(path.resolve('src/services/storage.ts'), 'utf8');
  assert(storage.includes('DELETED_FAVORITES_KEY'), 'storage.ts must track deleted favorite tombstones so removed items do not reappear on merge');

  const videoPlayer = fs.readFileSync(path.resolve('src/components/VideoPlayer.tsx'), 'utf8');
  assert(videoPlayer.includes('broadcastPlaybackAction'), 'VideoPlayer.tsx must broadcast open/play/pause/seek actions');
  assert(videoPlayer.includes('subscribeRemoteActions'), 'VideoPlayer.tsx must subscribe to remote playback actions');
});

// 5. Share Movie & Universal Deep Links
test('5. Share Movie button, deep link parser/resolver, Android App Links, Electron protocol handler, and portal landing card', () => {
  const deepLink = fs.readFileSync(path.resolve('src/services/deepLink.ts'), 'utf8');
  assert(deepLink.includes('buildShareMovieUrl'), 'deepLink.ts must export buildShareMovieUrl');
  assert(deepLink.includes('parseDeepLinkUrl'), 'deepLink.ts must export parseDeepLinkUrl');
  assert(deepLink.includes('resolveDeepLinkMedia'), 'deepLink.ts must export resolveDeepLinkMedia');

  const mediaModal = fs.readFileSync(path.resolve('src/components/MediaModal.tsx'), 'utf8');
  assert(mediaModal.includes('handleShareMovie') && mediaModal.includes('Поділитися'), 'MediaModal.tsx must render the Share Movie button');

  const manifest = fs.readFileSync(path.resolve('android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert(manifest.includes('android:scheme="cinemavault"'), 'AndroidManifest.xml must register cinemavault:// scheme');
  assert(manifest.includes('android:host="vinegret.net"'), 'AndroidManifest.xml must register vinegret.net HTTPS App Link');

  const electronMain = fs.readFileSync(path.resolve('electron/main.cjs'), 'utf8');
  assert(electronMain.includes("setAsDefaultProtocolClient('cinemavault'"), 'electron/main.cjs must register cinemavault:// protocol client');

  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  const ver = pkg.version;
  for (const pageFile of ['new_page_ru.html', 'new_page_uk.html', 'new_page_en.html']) {
    const html = fs.readFileSync(path.resolve(pageFile), 'utf8');
    assert(html.includes('vng-shared-movie-landing'), `${pageFile} must include dynamic shared movie landing card`);
    assert(html.includes(`v${ver}`), `${pageFile} must be updated to v${ver}`);
    assert(!html.includes('v3.7.7') && !html.includes('v3.7.6') && !html.includes('v3.7.5') && !html.includes('macOS.dmg'), `${pageFile} must not contain outdated v3.7.7/v3.7.6/v3.7.5 or macOS.dmg links`);
  }
});

// 6. Windows NSIS & Native Android Media3 ExoPlayer + Sports Guarantees
test('6. Windows NSIS, Native Android Media3 ExoPlayer, Direct Stream Extractor & Sports 1080p', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert(pkg.author.name.includes('Vinegret.Net'), 'package.json author must specify Vinegret.Net');
  assert(pkg.build.protocols && pkg.build.protocols[0].schemes.includes('cinemavault'), 'electron-builder must register cinemavault protocol');
  assert(pkg.build.win.legalTrademarks.includes('CinemaVault PRO'), 'Windows build must configure legalTrademarks metadata');

  assert(fs.existsSync(path.resolve('src/services/streamExtractor.ts')), 'streamExtractor.ts must exist');
  assert(fs.existsSync(path.resolve('android/app/src/main/java/net/cinemavault/app/NativeVideoOverlay.java')), 'NativeVideoOverlay.java must exist');

  const mainActivity = fs.readFileSync(path.resolve('android/app/src/main/java/net/cinemavault/app/MainActivity.java'), 'utf8');
  assert(mainActivity.includes('playNativeStream'), 'MainActivity must expose playNativeStream bridge');

  const sports = fs.readFileSync(path.resolve('src/services/sports.ts'), 'utf8');
  assert(!sports.includes('1080p2`'), 'sports.ts must not hardcode inactive 1080p2 stream suffix');
});

// 7. Friend ID In-App Sharing & Social Viber Deep Linking
test('7. In-App Friend ID Sharing, Quick Code Generator & Viber sharing fix', () => {
  const deepLink = fs.readFileSync(path.resolve('src/services/deepLink.ts'), 'utf8');
  assert(deepLink.includes('getMovieQuickCode'), 'deepLink.ts must export getMovieQuickCode');
  assert(deepLink.includes('3papi.viber.com/forward'), 'deepLink.ts must provide web API fallback for Viber sharing');

  const authSync = fs.readFileSync(path.resolve('src/services/authSync.ts'), 'utf8');
  assert(authSync.includes('getPersonalFriendId'), 'authSync.ts must export getPersonalFriendId');
  assert(authSync.includes('sendMovieToFriend'), 'authSync.ts must export sendMovieToFriend');

  const shareModal = fs.readFileSync(path.resolve('src/components/ShareModal.tsx'), 'utf8');
  assert(shareModal.includes('sendMovieToFriend'), 'ShareModal must allow sending content via friend ID');
  assert(shareModal.includes('shareData.movieCode') || shareModal.includes('handleCopyMovieCode'), 'ShareModal must display quick movie code');
});

// 8. Multi-Language Audio Track Matching, App-Language Server Sorting & Clean 3-Language Setup (UK / EN / RU)
test('8. Multi-Language Audio Track Selection, Clean 3-Language UI (UK/EN/RU) & App-Language Sorting', () => {
  const extractor = fs.readFileSync(path.resolve('src/services/streamExtractor.ts'), 'utf8');
  assert(extractor.includes('selectPreferredAudioIndex'), 'streamExtractor.ts must export selectPreferredAudioIndex');
  assert(extractor.includes('withLanguagePreference'), 'streamExtractor.ts must export withLanguagePreference');
  assert(!/UKR_VOICE_REGEX\s*=\s*[^;]*\|дубляж\|/i.test(extractor), 'UKR_VOICE_REGEX must not match bare Russian дубляж');

  const translations = fs.readFileSync(path.resolve('src/i18n/translations.ts'), 'utf8');
  assert(
    translations.includes("export type SupportedLanguage = 'uk' | 'en' | 'ru';"),
    'translations.ts must keep only uk, en, ru languages'
  );
  assert(!translations.includes("code: 'pl'") && !translations.includes("code: 'es'"), 'translations.ts must not expose pl/es languages');

  const servers = fs.readFileSync(path.resolve('src/services/servers.ts'), 'utf8');
  assert(servers.includes('hierarchyTierForLanguage'), 'servers.ts must sort servers by active appLanguage');
  assert(!servers.includes("'pl-vidlink'") && !servers.includes("'es-vidlink'"), 'servers.ts must not include removed pl/es providers');

  const torrent = fs.readFileSync(path.resolve('src/services/torrent.ts'), 'utf8');
  assert(torrent.includes('api.knaben.org/v1'), 'torrent.ts must include Knaben JSON search');
  assert(torrent.includes('matchesTorrentFilter'), 'torrent.ts must export matchesTorrentFilter');

  const videoPlayer = fs.readFileSync(path.resolve('src/components/VideoPlayer.tsx'), 'utf8');
  assert(videoPlayer.includes('resolveHlsAudioTrackIndex'), 'VideoPlayer.tsx must match HLS tracks by language/label');
  assert(videoPlayer.includes('setPreferredAudioLanguage'), 'VideoPlayer.tsx must pass app language to Android native player');

  const overlay = fs.readFileSync(path.resolve('android/app/src/main/java/net/cinemavault/app/NativeVideoOverlay.java'), 'utf8');
  assert(overlay.includes('setPreferredAudioLang'), 'NativeVideoOverlay must support dynamic preferredAudioLang');
  assert(overlay.includes('langMatches'), 'NativeVideoOverlay must verify track language before selecting');
});

// 9. Projector Stability, Pre-Watch Quality Selector & In-Player Native Quality/Server Menus
test('9. Projector ExoPlayer stability (no forced tunneling, silent hide, back guard) & Quality selectors', () => {
  const overlay = fs.readFileSync(path.resolve('android/app/src/main/java/net/cinemavault/app/NativeVideoOverlay.java'), 'utf8');
  assert(!overlay.includes('setTunnelingEnabled(true)'), 'NativeVideoOverlay must NOT force setTunnelingEnabled(true) on projectors/TV');
  assert(overlay.includes('hideSilently'), 'NativeVideoOverlay must implement hideSilently to prevent stopNativeStream race close');
  assert(overlay.includes('showQualityDialog'), 'NativeVideoOverlay must expose in-player quality selector');
  assert(overlay.includes('showServerDialog'), 'NativeVideoOverlay must expose in-player server switcher');

  const mainActivity = fs.readFileSync(path.resolve('android/app/src/main/java/net/cinemavault/app/MainActivity.java'), 'utf8');
  assert(mainActivity.includes('isTvOrProjectorDevice'), 'MainActivity must detect TV/Projector devices');
  assert(mainActivity.includes('onSilentHide'), 'MainActivity must wire onSilentHide');

  const mediaModal = fs.readFileSync(path.resolve('src/components/MediaModal.tsx'), 'utf8');
  assert(mediaModal.includes('modal-quality-row'), 'MediaModal must render pre-watch quality selector');
});

// 10. v3.7.8/v3.7.9 Non-Jitter Home Nav, Native Vector Icons, Movie Menu Back Flow & Windows Upgrades
test('10. Zero-Jitter Home Nav, Native Vector Icons, Movie Menu Back Flow & Windows Upgrades', () => {
  assert(fs.existsSync(path.resolve('src/services/deviceProfile.ts')), 'deviceProfile.ts must exist');

  const app = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert(!app.includes('DeviceSettingsModal') && app.includes('isSuspended={Boolean(activePlayback)}'), 'App.tsx must preserve MediaModal state while player is open and avoid heavy DeviceSettingsModal clutter');

  const indexCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  assert(!/\[data-nav-row="media-row"\]\s*\{[^}]*content-visibility:\s*auto/i.test(indexCss), 'index.css must NOT apply content-visibility: auto to variable-height media rows (prevents start page jitter)');

  const spatialNav = fs.readFileSync(path.resolve('src/services/spatialNav.ts'), 'utf8');
  assert(spatialNav.includes('animateWindowScrollTop') && spatialNav.includes('data-dpad-skip') && spatialNav.includes('lastFocusedCoords'), 'spatialNav.ts must use single-owner rAF scroll, skip micro-buttons, and restore nearest focus instead of jumping to #1');

  const overlay = fs.readFileSync(path.resolve('android/app/src/main/java/net/cinemavault/app/NativeVideoOverlay.java'), 'utf8');
  assert(overlay.includes('createVectorIcon') && overlay.includes('showQuickMenuDialog') && overlay.includes('movieMenuBtn'), 'NativeVideoOverlay must use Canvas vector icons and custom TV HUD with Movie Menu button');
  assert(!overlay.includes('🖵') && !overlay.includes('🗖') && !overlay.includes('🗗'), 'NativeVideoOverlay must not use broken U+1F5B5/1F5D6/1F5D7 glyphs');

  const videoPlayer = fs.readFileSync(path.resolve('src/components/VideoPlayer.tsx'), 'utf8');
  assert(!videoPlayer.includes('🖵') && !videoPlayer.includes('🗖') && !videoPlayer.includes('🗗'), 'VideoPlayer.tsx must not use broken U+1F5B5/1F5D6/1F5D7 glyphs');
  assert(videoPlayer.includes('shouldUseNativeExoPlayer'), 'VideoPlayer.tsx must check device player engine setting');

  const extractor = fs.readFileSync(path.resolve('src/services/streamExtractor.ts'), 'utf8');
  assert(extractor.includes('deadMirrorHosts') && extractor.includes('fastPairWinner') && extractor.includes('getRuntimeUserAgent'), 'streamExtractor.ts must match runtime User-Agent and race top mirrors cleanly');

  const electronMain = fs.readFileSync(path.resolve('electron/main.cjs'), 'utf8');
  assert(electronMain.includes('powerSaveBlocker') && electronMain.includes('window-state.json') && electronMain.includes('PlatformHEVCDecoderSupport'), 'electron/main.cjs must include display sleep blocker, window state persistence, and hardware video decode');
});

// 11. v3.7.9 Unified Browser Player UX, Working Controls, Back-to-Menu, Auto-Hide & Channel Priority
test('11. v3.7.9 Unified Browser Menu, Cursor Back Flow, Auto-Hide, GainNode & HDRezka -> UAKino Priority', () => {
  const deviceProfile = fs.readFileSync(path.resolve('src/services/deviceProfile.ts'), 'utf8');
  assert(deviceProfile.includes("androidPlayerEngine === 'native'"), 'WebView browser player must be primary by default so Cursor and full controls appear everywhere');

  const vp = fs.readFileSync(path.resolve('src/components/VideoPlayer.tsx'), 'utf8');
  assert(vp.includes('switchHlsAudioLang') && vp.includes('audioCtxRef') && vp.includes('cursorBtnRef'), 'VideoPlayer must wire live HLS language switching, Web Audio GainNode boost, and Cursor ref');
  assert(vp.includes('startupWatchdog') && vp.includes('handlePlayerBack'), 'VideoPlayer must guard stalled HLS streams with instant embed fallback and open browser controls on 1 Back press when hidden');

  const servers = fs.readFileSync(path.resolve('src/services/servers.ts'), 'utf8');
  const providersSection = servers.slice(servers.indexOf('const PROVIDERS'));
  assert(
    providersSection.indexOf("id: 'rezka-kinogram'") > -1 &&
      providersSection.indexOf("id: 'rezka-kinogram'") < providersSection.indexOf("id: 'ua-ashdi'"),
    'HDRezka must rank above UAKino in default provider order'
  );
});

// 12. Velvet Royale 18+ VIP Room, Cloudflare Worker + Telegram Bot, Voice/AI Search, Actors & Strict Similar Movies
test('12. Velvet Royale 18+, Cloudflare Worker, Voice/AI Search, Actors Filmography & Strict Similarity', () => {
  for (const rel of [
    'src/services/velvetService.ts',
    'src/components/VelvetPaywallModal.tsx',
    'src/components/VelvetRoomHub.tsx',
    'src/services/aiSearch.ts',
    'src/components/AiSetupModal.tsx',
    'src/components/AiResultsModal.tsx',
    'src/services/actors.ts',
    'src/components/ActorsSpotlightSection.tsx',
    'src/components/ActorModal.tsx',
    'cloudflare-worker/src/index.js',
    'cloudflare-worker/schema.sql',
    'cloudflare-worker/wrangler.toml',
  ]) {
    assert(fs.existsSync(path.resolve(rel)), `${rel} must exist`);
  }

  const velvet = fs.readFileSync(path.resolve('src/services/velvetService.ts'), 'utf8');
  assert(!velvet.includes('38911983MarY') && !velvet.includes('51111211115'), 'Frontend velvetService.ts must NOT contain plaintext VIP keys');
  assert(!velvet.includes('vinegret_content_assistant_bot'), 'Frontend velvetService.ts must NOT expose personal admin bot');
  assert(velvet.includes('8e7f2726d07f30b311eff188461a5efc1abfca34944186244eb5d25d0a87dc6e'), 'velvetService.ts must verify master key via SHA-256 hash');
  assert(velvet.includes('751bee34db35b449b713670575844fe1189462bf13d30476d4f3360fe46c56ed'), 'velvetService.ts must verify friend test key via SHA-256 hash');

  const paywall = fs.readFileSync(path.resolve('src/components/VelvetPaywallModal.tsx'), 'utf8');
  assert(!/казіно|casino/i.test(paywall), 'VelvetPaywallModal must use VIP Кінозал branding without casino wording');

  const worker = fs.readFileSync(path.resolve('cloudflare-worker/src/index.js'), 'utf8');
  assert(!worker.includes('38911983MarY') && !worker.includes('51111211115'), 'Worker must NOT contain plaintext VIP keys');
  assert(worker.includes('/api/vip/activate') && worker.includes('/api/vip/request-key') && worker.includes('/admin/action'), 'Worker must expose VIP activate, request-key and admin approval routes');

  const searchSvc = fs.readFileSync(path.resolve('src/services/search.ts'), 'utf8');
  assert(searchSvc.includes('resolveAiSuggestionsToMedia'), 'search.ts must export resolveAiSuggestionsToMedia for 100% AI card resolution');

  const headerSrc = fs.readFileSync(path.resolve('src/components/Header.tsx'), 'utf8');
  assert(headerSrc.includes('rec.continuous = true') && headerSrc.includes('stopVoiceCapture(false)'), 'Header.tsx must support continuous pause-tolerant voice recognition');

  const aiSrc = fs.readFileSync(path.resolve('src/services/aiSearch.ts'), 'utf8');
  assert(!aiSrc.includes('msg?.reasoning'), 'aiSearch.ts must NEVER leak internal msg?.reasoning thinking into UI');
  assert(aiSrc.includes('extractBalancedJsonObjectsInArray') && aiSrc.includes('fetchAiActorDossier'), 'aiSearch.ts must support truncated JSON salvage and actor dossiers');

  const actorModalSrc = fs.readFileSync(path.resolve('src/components/ActorModal.tsx'), 'utf8');
  assert(actorModalSrc.includes('Де живе') && actorModalSrc.includes('Останній фільм') && actorModalSrc.includes('Рекомендація'), 'ActorModal.tsx must show actor bio, residence, latest movie, filmography & recommendation');

  const recs = fs.readFileSync(path.resolve('src/services/recommendations.ts'), 'utf8');
  assert(recs.includes('hasRealAffinity') && recs.includes('GENERIC_GENRES'), 'recommendations.ts must enforce strict genre/cast/director affinity and ignore generic wrapper tags');

  const manifest = fs.readFileSync(path.resolve('android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert(manifest.includes('android:permission.RECORD_AUDIO') || manifest.includes('RECORD_AUDIO'), 'AndroidManifest.xml must declare RECORD_AUDIO for voice search');
});

// 11. Autonomous Self-Healing, OTA Remote Config & Daily Probe Pipeline (v3.8.8)
test('11. Autonomous Self-Healing OTA Remote Config, Worker Cron, GitHub Daily Probe & Sports Quarantine', () => {
  for (const rel of [
    'src/services/remoteConfig.ts',
    'public/remote-config.json',
    'scripts/daily_self_heal.mjs',
    '.github/workflows/daily-self-heal.yml',
  ]) {
    assert(fs.existsSync(path.resolve(rel)), `${rel} must exist`);
  }

  const remoteCfg = fs.readFileSync(path.resolve('src/services/remoteConfig.ts'), 'utf8');
  assert(
    remoteCfg.includes('/api/self-heal/manifest') && remoteCfg.includes('isUrlQuarantined'),
    'remoteConfig.ts must sync Cloudflare OTA manifest and support stream quarantine'
  );

  const sportsTs = fs.readFileSync(path.resolve('src/services/sports.ts'), 'utf8');
  assert(
    sportsTs.includes('remoteConfigService') && sportsTs.includes('getHlsUrl'),
    'sports.ts must resolve HLS nodes and quarantine via remoteConfigService'
  );

  const extractorTs = fs.readFileSync(path.resolve('src/services/streamExtractor.ts'), 'utf8');
  assert(
    extractorTs.includes('getEffectiveStrmFreeMirrors') && extractorTs.includes('getEffectiveRezkaMirrors'),
    'streamExtractor.ts must dynamically resolve StreamFree & Rezka mirrors from OTA remoteConfig'
  );

  const workerJs = fs.readFileSync(path.resolve('cloudflare-worker/src/index.js'), 'utf8');
  assert(
    workerJs.includes('/api/self-heal/manifest') &&
      workerJs.includes('probeAndRepairManifest') &&
      workerJs.includes('async scheduled('),
    'Cloudflare Worker must expose OTA self-heal endpoints and scheduled cron probe'
  );

  const selfHealTs = fs.readFileSync(path.resolve('src/services/selfHeal.ts'), 'utf8');
  assert(
    selfHealTs.includes('runFullDiagnosticAndHeal'),
    'selfHeal.ts must implement runFullDiagnosticAndHeal'
  );
});

// 12. AI Live Grounding, Temporal Reality Check, 2026 Releases & Actor Life Dates (v3.8.9)
test('12. AI Live Grounding, Temporal Reality Check, Year Discovery & Actor Life Dates (v3.8.9)', () => {
  const actorsTs = fs.readFileSync(path.resolve('src/services/actors.ts'), 'utf8');
  assert(
    actorsTs.includes('P569') && actorsTs.includes('P570') && actorsTs.includes('isDeceased') && actorsTs.includes('lifeDates'),
    'actors.ts must resolve birthDate (P569), deathDate (P570), isDeceased and lifeDates from Wikidata'
  );

  const aiTs = fs.readFileSync(path.resolve('src/services/aiSearch.ts'), 'utf8');
  assert(
    aiTs.includes('extractTargetYear') &&
      aiTs.includes('gatherLiveYearContext') &&
      aiTs.includes('sanitizeUpcomingText') &&
      aiTs.includes('CURRENT REAL-WORLD DATE'),
    'aiSearch.ts must inject current date, live year releases and sanitize deceased/stale upcoming claims'
  );

  const aiModal = fs.readFileSync(path.resolve('src/components/AiResultsModal.tsx'), 'utf8');
  const actorModal = fs.readFileSync(path.resolve('src/components/ActorModal.tsx'), 'utf8');
  assert(
    aiModal.includes('lifeDates') && aiModal.includes('isDeceased'),
    'AiResultsModal.tsx must display actor lifeDates and hide filming badge when deceased'
  );
  assert(
    actorModal.includes('lifeDates') && actorModal.includes('isDeceased'),
    'ActorModal.tsx must display actor lifeDates and hide filming badge when deceased'
  );
});

console.log(`\n==========================================================`);
console.log(`📊 QA Test Summary: ${passed} Passed, ${failed} Failed`);
console.log(`==========================================================`);

if (failed > 0) {
  process.exit(1);
}
