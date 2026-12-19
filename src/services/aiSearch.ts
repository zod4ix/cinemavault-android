import { SupportedLanguage } from '../i18n/translations';

export type AiProvider = 'gemini' | 'groq' | 'openrouter' | 'openai';

export interface AiSearchConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
  voiceLang: 'uk-UA' | 'en-US' | 'ru-RU';
}

export interface AiMovieSuggestion {
  englishTitle: string;
  localTitle: string;
  year?: number;
  mediaType?: 'movie' | 'tv' | 'anime' | 'cartoon';
  reason?: string;
  castHighlight?: string;
  filmingFacts?: string;
}

export interface AiFilmingHighlight {
  title: string;
  detail: string;
}

export interface AiPlotSearchResult {
  queryIntent?: string;
  suggestions: AiMovieSuggestion[];
  summary: string;
  filmingHighlights?: AiFilmingHighlight[];
  filmingDeepDive?: string;
  featuredActors?: string[];
  followUpQueries?: string[];
}

const AI_CONFIG_KEY = 'cv_ai_search_config_v1';

const GROQ_PREFERRED_MODELS = [
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'gemma2-9b-it',
  'qwen/qwen3-32b',
  'qwen/qwen3.8-27b',
  'qwen-qwq-32b',
];

const GEMINI_PREFERRED_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-1.5-flash',
];

const OPENROUTER_PREFERRED_MODELS = [
  'google/gemini-2.0-flash-exp:free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen-2.5-72b-instruct:free',
  'mistralai/mistral-small-3.1-24b-instruct:free',
  'openai/gpt-4o-mini',
];

const OPENAI_PREFERRED_MODELS = ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'];

export function detectProviderFromKey(apiKey: string): AiProvider | null {
  const k = apiKey.trim();
  if (!k) return null;
  if (k.startsWith('AIza')) return 'gemini';
  if (k.startsWith('gsk_')) return 'groq';
  if (k.startsWith('sk-or-')) return 'openrouter';
  if (k.startsWith('sk-')) return 'openai';
  return null;
}

export function getAiSearchConfig(): AiSearchConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
      const inferred = apiKey ? detectProviderFromKey(apiKey) : null;
      const validProvider: AiProvider =
        parsed.provider === 'groq' ||
        parsed.provider === 'openrouter' ||
        parsed.provider === 'openai' ||
        parsed.provider === 'gemini'
          ? parsed.provider
          : inferred || 'groq';
      return {
        provider: validProvider,
        apiKey,
        model: typeof parsed.model === 'string' ? parsed.model.trim() : '',
        voiceLang:
          parsed.voiceLang === 'en-US' || parsed.voiceLang === 'ru-RU'
            ? parsed.voiceLang
            : 'uk-UA',
      };
    }
  } catch {
    // ignore
  }
  return { provider: 'groq', apiKey: '', model: '', voiceLang: 'uk-UA' };
}

export function saveAiSearchConfig(partial: Partial<AiSearchConfig>): AiSearchConfig {
  const next = { ...getAiSearchConfig(), ...partial };
  try {
    localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function hasConfiguredAiKey(): boolean {
  return getAiSearchConfig().apiKey.length >= 12;
}

export function mapAppLangToSpeechCode(lang: SupportedLanguage): 'uk-UA' | 'en-US' | 'ru-RU' {
  if (lang === 'en') return 'en-US';
  if (lang === 'ru') return 'ru-RU';
  return 'uk-UA';
}

export function looksLikePlotDescription(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length >= 4) return true;
  if (
    words.length >= 3 &&
    /(фільм|фільми|фільмів|кіно|серіал|серіали|мультик|мультики|мультфільм|аніме|актор|актори|знімав|режисер|схож|порекомендуй|порадь|кращ|цікав|про\s|з\s|movie|film|series|about|with|starring|actor|best|recommend|фильм|фильмы|кино|сериал|мультфильм|аниме|актер|снимал|порекомендуй|лучш|похож|про\s|с\s)/i.test(
      q
    )
  ) {
    return true;
  }
  return /\b(фільм про|фільми з|фільми про|кіно з|кіно про|серіал про|серіали з|мультик про|мультфільм про|де хлопець|де дівчина|про те як|як називається|назва фільму|порекомендуй|що подивитись|що подивитися|хто знімався|як знімали|movie about|film about|movies with|where a guy|what movie|фильм про|фильмы с|фильмы про|кино с|сериал про|мультик про|где парень|как называется)\b/i.test(
    q
  );
}

async function discoverGroqChatModels(key: string): Promise<string[]> {
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return GROQ_PREFERRED_MODELS;
    const json = await res.json().catch(() => null);
    const ids: string[] = Array.isArray(json?.data)
      ? json.data
          .map((m: any) => String(m?.id || ''))
          .filter(
            (id: string) =>
              id &&
              !/whisper|guard|tts|safeguard|orpheus|playai|embedding|moderation|prompt-guard|allam/i.test(id)
          )
      : [];
    if (ids.length === 0) return GROQ_PREFERRED_MODELS;

    const prioritized = [
      ...GROQ_PREFERRED_MODELS.filter((m) => ids.includes(m)),
      ...ids.filter((m) => !GROQ_PREFERRED_MODELS.includes(m)),
    ];
    return prioritized;
  } catch {
    return GROQ_PREFERRED_MODELS;
  }
}

async function discoverGeminiChatModels(key: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`
    );
    if (!res.ok) return GEMINI_PREFERRED_MODELS;
    const json = await res.json().catch(() => null);
    const names: string[] = Array.isArray(json?.models)
      ? json.models
          .filter(
            (m: any) =>
              Array.isArray(m?.supportedGenerationMethods) &&
              m.supportedGenerationMethods.includes('generateContent')
          )
          .map((m: any) => String(m?.name || '').replace(/^models\//, ''))
          .filter((id: string) => id.includes('gemini') && !/embedding|aqa|vision-only/i.test(id))
      : [];
    if (names.length === 0) return GEMINI_PREFERRED_MODELS;

    return [
      ...GEMINI_PREFERRED_MODELS.filter((m) => names.includes(m)),
      ...names.filter((m) => !GEMINI_PREFERRED_MODELS.includes(m)),
    ];
  } catch {
    return GEMINI_PREFERRED_MODELS;
  }
}

function formatFriendlyAiError(rawMsg: string, provider: AiProvider, status: number): string {
  const low = rawMsg.toLowerCase();
  if (
    low.includes('prepayment credits are depleted') ||
    low.includes('billing') ||
    low.includes('resource_exhausted')
  ) {
    return 'На цьому проєкті Google AI Studio вичерпано білінг/ліміт. Створіть ключ у новому безкоштовному проєкті Google AI Studio або використайте Groq / OpenRouter (працюють без картки).';
  }
  if (status === 401 || low.includes('invalid api key') || low.includes('api key not valid')) {
    return 'Невірний API ключ. Перевірте, що скопіювали ключ повністю без зайвих пробілів.';
  }
  if (low.includes('does not exist') || low.includes('do not have access')) {
    return 'У вашому акаунті обмежено доступні моделі. Перевірте ліміти проєкту або спробуйте інший безкоштовний ключ (Groq / OpenRouter).';
  }
  return rawMsg || `Помилка ${provider.toUpperCase()} API (HTTP ${status})`;
}

async function callOpenAiCompatibleChat(params: {
  endpoint: string;
  apiKey: string;
  models: string[];
  prompt: string;
  maxTokens?: number;
  jsonMode?: boolean;
  extraHeaders?: Record<string, string>;
}): Promise<{ ok: true; text: string; model: string } | { ok: false; error: string; status: number }> {
  let lastErr = '';
  let lastStatus = 0;

  for (const model of params.models.slice(0, 8)) {
    const body: Record<string, any> = {
      model,
      messages: [{ role: 'user', content: params.prompt }],
      max_tokens: params.maxTokens || 2200,
      temperature: 0.2,
    };
    if (/qwen\/qwen3/i.test(model)) {
      // Prevent Qwen3 reasoning models from burning output tokens on <think> blocks during JSON tasks
      body.reasoning_effort = 'none';
    }
    if (params.jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(params.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
        ...(params.extraHeaders || {}),
      },
      body: JSON.stringify(body),
    });

    if (res.ok) {
      const json = await res.json().catch(() => null);
      const msg = json?.choices?.[0]?.message || {};
      const text = String(msg?.content || msg?.reasoning || '').trim();
      if (text) return { ok: true, text, model };
    }

    lastStatus = res.status;
    const errJson = await res.json().catch(() => null);
    lastErr = String(errJson?.error?.message || `HTTP ${res.status}`);

    // If key itself is invalid (401), stop trying further models
    if (res.status === 401) break;
    // If json_mode or reasoning_effort is unsupported by a specific model, retry once cleanly
    if (
      res.status === 400 &&
      /response_format|json|reasoning_effort|reasoning/i.test(lastErr)
    ) {
      const retryBody: Record<string, any> = {
        model,
        messages: [{ role: 'user', content: params.prompt }],
        max_tokens: params.maxTokens || 2200,
        temperature: 0.35,
      };
      const retryRes = await fetch(params.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`,
          ...(params.extraHeaders || {}),
        },
        body: JSON.stringify(retryBody),
      });
      if (retryRes.ok) {
        const json = await retryRes.json().catch(() => null);
        const msg = json?.choices?.[0]?.message || {};
        const text = String(msg?.content || msg?.reasoning || '').trim();
        if (text) return { ok: true, text, model };
      }
    }
  }

  return { ok: false, error: lastErr, status: lastStatus };
}

/**
 * Tests any AI API key (Groq, Gemini, OpenRouter, OpenAI), automatically discovers available working models,
 * and returns the exact verified model name (like VoxFlow Engine).
 */
export async function testAiConnection(
  providerHint: AiProvider,
  apiKey: string
): Promise<{ ok: boolean; provider: AiProvider; model?: string; message: string }> {
  const key = apiKey.trim();
  const provider = detectProviderFromKey(key) || providerHint;

  if (!key || key.length < 12) {
    return { ok: false, provider, message: 'Введіть коректний API ключ.' };
  }

  try {
    if (provider === 'gemini') {
      const models = await discoverGeminiChatModels(key);
      let lastErr = '';
      let lastStatus = 0;

      for (const m of models.slice(0, 6)) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            m
          )}:generateContent?key=${encodeURIComponent(key)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: 'Reply with OK' }] }],
              generationConfig: { maxOutputTokens: 10 },
            }),
          }
        );
        if (res.ok) {
          return {
            ok: true,
            provider: 'gemini',
            model: m,
            message: `Успішно підключено: Google Gemini (${m})`,
          };
        }
        lastStatus = res.status;
        const err = await res.json().catch(() => ({}));
        lastErr = String(err?.error?.message || `HTTP ${res.status}`);
        if (res.status === 400 && /api key not valid/i.test(lastErr)) break;
      }
      return {
        ok: false,
        provider: 'gemini',
        message: formatFriendlyAiError(lastErr, 'gemini', lastStatus),
      };
    }

    if (provider === 'groq') {
      const models = await discoverGroqChatModels(key);
      const res = await callOpenAiCompatibleChat({
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: key,
        models,
        prompt: 'Reply with OK',
        maxTokens: 16,
      });
      if (res.ok) {
        return {
          ok: true,
          provider: 'groq',
          model: res.model,
          message: `Успішно підключено: Groq (${res.model} + Whisper)`,
        };
      }
      return {
        ok: false,
        provider: 'groq',
        message: formatFriendlyAiError(res.error, 'groq', res.status),
      };
    }

    if (provider === 'openrouter') {
      const res = await callOpenAiCompatibleChat({
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: key,
        models: OPENROUTER_PREFERRED_MODELS,
        prompt: 'Reply with OK',
        maxTokens: 16,
        extraHeaders: {
          'HTTP-Referer': 'https://vinegret.net',
          'X-Title': 'CinemaVault PRO',
        },
      });
      if (res.ok) {
        return {
          ok: true,
          provider: 'openrouter',
          model: res.model,
          message: `Успішно підключено: OpenRouter (${res.model})`,
        };
      }
      return {
        ok: false,
        provider: 'openrouter',
        message: formatFriendlyAiError(res.error, 'openrouter', res.status),
      };
    }

    // OpenAI
    const res = await callOpenAiCompatibleChat({
      endpoint: 'https://api.openai.com/v1/chat/completions',
      apiKey: key,
      models: OPENAI_PREFERRED_MODELS,
      prompt: 'Reply with OK',
      maxTokens: 16,
    });
    if (res.ok) {
      return {
        ok: true,
        provider: 'openai',
        model: res.model,
        message: `Успішно підключено: OpenAI (${res.model} + Whisper)`,
      };
    }
    return {
      ok: false,
      provider: 'openai',
      message: formatFriendlyAiError(res.error, 'openai', res.status),
    };
  } catch (e: any) {
    return {
      ok: false,
      provider,
      message: e?.message || 'Помилка мережі при перевірці ключа.',
    };
  }
}

function parseJsonFromAiText(text: string): any {
  let cleaned = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  cleaned = cleaned.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(cleaned);
}

/**
 * Resolves any user cinema query (actor filmography, plot description, movie trivia, genre mood,
 * or specific movie inquiry) into verified titles + rich behind-the-scenes facts and cast highlights.
 */
export async function resolveMoviesByDescription(
  description: string,
  appLanguage: SupportedLanguage = 'uk'
): Promise<AiPlotSearchResult> {
  const cfg = getAiSearchConfig();
  if (!cfg.apiKey) {
    throw new Error('AI_KEY_MISSING');
  }

  const uiLangName =
    appLanguage === 'en' ? 'English' : appLanguage === 'ru' ? 'Russian' : 'Ukrainian';

  const prompt = `You are CinemaVault PRO's luxury concierge film historian and casting encyclopedia.
User request (Ukrainian, English, or Russian):
"${description.trim()}"

Strict rules for 100% factual accuracy & luxury editorial style:
1. Identify 6 to 8 real, verified films/series/cartoons/anime matching the user's request. Every "englishTitle" MUST be the exact official IMDb/TMDB English title so catalog matching works 100%.
2. NEVER hallucinate or mix up actors/directors between films (e.g. Kevin Spacey is in Se7en, NOT Benjamin Button; Tarantino's Inglourious Basterds in Ukrainian is "Безславні виродки", NOT "Бессмертні"). Double-check every title, year, cast member, and director.
3. Write "queryIntent", "summary", "filmingHighlights", "localTitle", "reason", "castHighlight", "filmingFacts", and "followUpQueries" in fluent, natural ${uiLangName}.
4. Keep "summary" crisp and executive (1 to 2 sentences, max 220 characters — NO long paragraph!).
5. Break behind-the-scenes knowledge into 4 to 5 concise, high-impact "filmingHighlights" cards (each with a short bold "title" + 1-2 crisp factual sentences about how scenes were filmed, real sets/stunts, casting, or awards — NO wall of text!).
6. For "featuredActors", provide 3-6 real actor or director names in English (e.g. "Brad Pitt", "Leonardo DiCaprio", "David Fincher").

Return ONLY valid raw JSON (no markdown fences, no commentary):
{
  "queryIntent": "Short 3-6 word headline",
  "summary": "Crisp 1-2 sentence executive overview",
  "filmingHighlights": [
    {
      "title": "Short movie/topic label (e.g. Бійцівський клуб (1999) • Локації)",
      "detail": "1-2 crisp factual behind-the-scenes sentences."
    }
  ],
  "featuredActors": ["Actor One", "Actor Two"],
  "followUpQueries": ["Short related query 1", "Short related query 2", "Short related query 3"],
  "suggestions": [
    {
      "englishTitle": "Exact official IMDb English title",
      "localTitle": "Official title in ${uiLangName}",
      "year": 1999,
      "mediaType": "movie",
      "reason": "1 concise sentence why this matches",
      "castHighlight": "2-3 key stars in this film",
      "filmingFacts": "1 crisp behind-the-scenes fact about THIS exact movie"
    }
  ]
}
Where mediaType is strictly one of: "movie", "tv", "cartoon", "anime".`;

  let rawText = '';

  if (cfg.provider === 'gemini') {
    const models = [
      ...(cfg.model ? [cfg.model] : []),
      ...(await discoverGeminiChatModels(cfg.apiKey)),
    ];
    let succeeded = false;
    for (const m of [...new Set(models)].slice(0, 5)) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          m
        )}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.35,
              maxOutputTokens: 2400,
              responseMimeType: 'application/json',
            },
          }),
        }
      );
      if (res.ok) {
        const json = await res.json();
        rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (m !== cfg.model) saveAiSearchConfig({ model: m });
        succeeded = true;
        break;
      }
    }
    if (!succeeded) throw new Error('Gemini API unavailable');
  } else if (cfg.provider === 'groq') {
    const discovered = await discoverGroqChatModels(cfg.apiKey);
    const models = [...new Set([...(cfg.model ? [cfg.model] : []), ...discovered])];
    const res = await callOpenAiCompatibleChat({
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: cfg.apiKey,
      models,
      prompt,
      maxTokens: 2400,
      jsonMode: true,
    });
    if (!res.ok) throw new Error(res.error || 'Groq API error');
    rawText = res.text;
    if (res.model !== cfg.model) saveAiSearchConfig({ model: res.model });
  } else if (cfg.provider === 'openrouter') {
    const models = [...new Set([...(cfg.model ? [cfg.model] : []), ...OPENROUTER_PREFERRED_MODELS])];
    const res = await callOpenAiCompatibleChat({
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: cfg.apiKey,
      models,
      prompt,
      maxTokens: 2400,
      jsonMode: true,
      extraHeaders: {
        'HTTP-Referer': 'https://vinegret.net',
        'X-Title': 'CinemaVault PRO',
      },
    });
    if (!res.ok) throw new Error(res.error || 'OpenRouter API error');
    rawText = res.text;
    if (res.model !== cfg.model) saveAiSearchConfig({ model: res.model });
  } else {
    const models = [...new Set([...(cfg.model ? [cfg.model] : []), ...OPENAI_PREFERRED_MODELS])];
    const res = await callOpenAiCompatibleChat({
      endpoint: 'https://api.openai.com/v1/chat/completions',
      apiKey: cfg.apiKey,
      models,
      prompt,
      maxTokens: 2400,
      jsonMode: true,
    });
    if (!res.ok) throw new Error(res.error || 'OpenAI API error');
    rawText = res.text;
    if (res.model !== cfg.model) saveAiSearchConfig({ model: res.model });
  }

  let parsed: any = null;
  try {
    parsed = parseJsonFromAiText(rawText);
  } catch {
    // Graceful text fallback if a model answered in plain text instead of strict JSON
    const cleanText = String(rawText || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim();
    return {
      queryIntent: description.trim(),
      summary: cleanText.slice(0, 500) || `Результати за запитом «${description.trim()}»`,
      filmingDeepDive: cleanText.length > 160 ? cleanText : '',
      featuredActors: [],
      followUpQueries: [],
      suggestions: [{ englishTitle: description.trim(), localTitle: description.trim() }],
    };
  }

  const suggestions: AiMovieSuggestion[] = Array.isArray(parsed?.suggestions)
    ? parsed.suggestions
        .filter((s: any) => s && (s.englishTitle || s.localTitle))
        .slice(0, 8)
        .map((s: any) => ({
          englishTitle: String(s.englishTitle || s.localTitle || '').trim(),
          localTitle: String(s.localTitle || s.englishTitle || '').trim(),
          year: Number(s.year) > 1900 ? Number(s.year) : undefined,
          mediaType:
            s.mediaType === 'tv' || s.mediaType === 'anime' || s.mediaType === 'cartoon'
              ? s.mediaType
              : 'movie',
          reason: String(s.reason || '').trim() || undefined,
          castHighlight: String(s.castHighlight || '').trim() || undefined,
          filmingFacts: String(s.filmingFacts || '').trim() || undefined,
        }))
    : [];

  const filmingHighlights: AiFilmingHighlight[] = Array.isArray(parsed?.filmingHighlights)
    ? parsed.filmingHighlights
        .filter((h: any) => h && (h.title || h.detail))
        .slice(0, 6)
        .map((h: any) => ({
          title: String(h.title || 'Цікавий факт').trim(),
          detail: String(h.detail || '').trim(),
        }))
        .filter((h: AiFilmingHighlight) => h.detail.length > 0)
    : [];

  return {
    queryIntent: String(parsed?.queryIntent || '').trim() || undefined,
    suggestions,
    summary: String(parsed?.summary || '').trim(),
    filmingHighlights: filmingHighlights.length > 0 ? filmingHighlights : undefined,
    filmingDeepDive: String(parsed?.filmingDeepDive || '').trim() || undefined,
    featuredActors: Array.isArray(parsed?.featuredActors)
      ? parsed.featuredActors.map((a: any) => String(a || '').trim()).filter(Boolean).slice(0, 8)
      : [],
    followUpQueries: Array.isArray(parsed?.followUpQueries)
      ? parsed.followUpQueries.map((q: any) => String(q || '').trim()).filter(Boolean).slice(0, 4)
      : [],
  };
}

/**
 * Transcribes an audio Blob using Gemini or Groq/OpenAI Whisper (supports UK, EN, RU seamlessly).
 */
export async function transcribeAudioWithAi(
  audioBlob: Blob,
  langHint: 'uk-UA' | 'en-US' | 'ru-RU' = 'uk-UA'
): Promise<string> {
  const cfg = getAiSearchConfig();
  if (!cfg.apiKey) throw new Error('AI_KEY_MISSING');

  if (cfg.provider === 'groq') {
    const ext = audioBlob.type.includes('mp4') ? 'm4a' : 'webm';
    for (const whisperModel of ['whisper-large-v3-turbo', 'whisper-large-v3']) {
      const form = new FormData();
      form.append('file', audioBlob, `voice.${ext}`);
      form.append('model', whisperModel);
      form.append('language', langHint.slice(0, 2));

      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        body: form,
      });
      if (res.ok) {
        const data = await res.json();
        return String(data?.text || '').trim();
      }
    }
    throw new Error('Groq Whisper error');
  }

  if (cfg.provider === 'openai') {
    const ext = audioBlob.type.includes('mp4') ? 'm4a' : 'webm';
    const form = new FormData();
    form.append('file', audioBlob, `voice.${ext}`);
    form.append('model', 'gpt-4o-mini-transcribe');
    form.append('language', langHint.slice(0, 2));

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      body: form,
    });
    if (!res.ok) throw new Error(`OpenAI Whisper HTTP ${res.status}`);
    const data = await res.json();
    return String(data?.text || '').trim();
  }

  // Gemini inline audio transcription (works for both Gemini key and fallback)
  if (cfg.provider === 'gemini') {
    const arrayBuffer = await audioBlob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const base64Audio = btoa(binary);
    const mimeType = audioBlob.type || 'audio/webm';
    const geminiModels = [...new Set([...(cfg.model ? [cfg.model] : []), ...GEMINI_PREFERRED_MODELS])];

    for (const gm of geminiModels.slice(0, 3)) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          gm
        )}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `Transcribe this spoken movie search query accurately. The speaker may speak Ukrainian, English, or Russian (preferred language hint: ${langHint}). Return ONLY the transcribed text without quotes or extra commentary.`,
                  },
                  {
                    inlineData: {
                      mimeType,
                      data: base64Audio,
                    },
                  },
                ],
              },
            ],
          }),
        }
      );
      if (res.ok) {
        const data = await res.json();
        return String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      }
    }
  }

  throw new Error('Audio transcription unavailable for current AI provider');
}

export function isWebSpeechAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}
