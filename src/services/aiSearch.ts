import { SupportedLanguage } from '../i18n/translations';
import { MediaItem } from '../types/movie';
import { fetchNovelties } from './novelties';
import { cinemetaCatalog } from './cinemeta';
import { CURATED_CATALOG, dynamicItemsCache, httpGetJson } from './tmdb';
import { EXTRA_CATALOG } from '../data/extraCatalog';
import { ActorProfile, fetchActorFilmography, resolveActorProfile } from './actors';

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

export interface AiActorDossier {
  name: string;
  englishName: string;
  bio: string;
  residence?: string;
  latestMovie?: string;
  upcomingProject?: string;
  birthDate?: string;
  deathDate?: string;
  lifeDates?: string;
  isDeceased?: boolean;
}

export interface AiTopRecommendation {
  englishTitle: string;
  localTitle: string;
  year?: number;
  whyWatch: string;
}

export interface AiPlotSearchResult {
  queryType?: 'actor' | 'movies';
  queryIntent?: string;
  suggestions: AiMovieSuggestion[];
  summary: string;
  actorInfo?: AiActorDossier;
  topRecommendation?: AiTopRecommendation;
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
  'moonshotai/kimi-k2-instruct',
  'gemma2-9b-it',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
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
  // Year / freshness discovery queries (e.g. "фільми 2026", "новинки 2026", "Дай фільми за 2026 рік")
  if (
    /(фільм|фільми|кіно|серіал|серіали|мультик|мультфільм|аніме|новинк|найновіш|свіж|останн|movie|movies|film|films|series|latest|fresh|new|фильм|фильмы|кино|сериал|новинк|свеж)/i.test(
      q
    ) &&
    /\b(19\d{2}|20[0-3]\d)\b/.test(q)
  ) {
    return true;
  }
  if (
    /^(дай|покажи|підбери|порадь|знайди|порекомендуй|найди|подбери|посоветуй|give me|show me|recommend|хто такий|хто така|про актора|про актрису|біографія|де живе|чи живий|кто такой|кто такая|об актере|биография|who is)\b/i.test(
      q
    )
  ) {
    return true;
  }
  if (words.length >= 4) return true;
  if (
    words.length >= 3 &&
    /(фільм|фільми|фільмів|кіно|серіал|серіали|мультик|мультики|мультфільм|аніме|актор|актори|знімав|режисер|схож|порекомендуй|порадь|радиш|останн|кращ|цікав|про\s|з\s|movie|film|series|about|with|starring|actor|best|recommend|latest|фильм|фильмы|кино|сериал|мультфильм|аниме|актер|снимал|порекомендуй|советуешь|последн|лучш|похож|про\s|с\s)/i.test(
      q
    )
  ) {
    return true;
  }
  return /\b(фільм про|фільми з|фільми про|кіно з|кіно про|серіал про|серіали з|мультик про|мультфільм про|де хлопець|де дівчина|про те як|як називається|назва фільму|порекомендуй|що подивитись|що подивитися|що радиш|останні|хто знімався|як знімали|де живе|новинки кіно|свіжі фільми|нові фільми|movie about|film about|movies with|where a guy|what movie|фильм про|фильмы с|фильмы про|кино с|сериал про|мультик про|где парень|как называется)\b/i.test(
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
  validator?: (text: string) => boolean;
}): Promise<{ ok: true; text: string; model: string } | { ok: false; error: string; status: number }> {
  let lastErr = '';
  let lastStatus = 0;

  for (const model of params.models.slice(0, 8)) {
    const isReasoningModel = /gpt-oss|qwen\/qwen3|qwq/i.test(model);
    const body: Record<string, any> = {
      model,
      messages: [{ role: 'user', content: params.prompt }],
      max_tokens: isReasoningModel ? Math.max(params.maxTokens || 4096, 4500) : params.maxTokens || 2400,
      temperature: 0.2,
    };
    if (/qwen\/qwen3/i.test(model)) {
      body.reasoning_effort = 'none';
    } else if (/gpt-oss/i.test(model)) {
      body.reasoning_effort = 'low';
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
      // NEVER consume internal chain-of-thought `msg.reasoning`; only `msg.content`!
      const text = String(msg?.content || '').trim();
      if (text && (!params.validator || params.validator(text))) {
        return { ok: true, text, model };
      }
      lastErr = text ? 'Incomplete AI response' : 'Model returned empty content';
      continue;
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
        max_tokens: isReasoningModel ? 4500 : params.maxTokens || 2400,
        temperature: 0.2,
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
        const text = String(msg?.content || '').trim();
        if (text && (!params.validator || params.validator(text))) {
          return { ok: true, text, model };
        }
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

function extractJsonStringField(text: string, field: string): string {
  const re = new RegExp(`"${field}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 'i');
  const m = text.match(re);
  if (!m) return '';
  try {
    return String(JSON.parse(`"${m[1]}"`)).trim();
  } catch {
    return m[1].replace(/\\n/g, ' ').replace(/\\"/g, '"').trim();
  }
}

function extractBalancedJsonObjectsInArray(text: string, arrayKey: string): any[] {
  const keyMatch = new RegExp(`"${arrayKey}"\\s*:\\s*\\[`, 'i').exec(text);
  if (!keyMatch) return [];
  const start = keyMatch.index + keyMatch[0].length;
  const results: any[] = [];
  let inStr = false;
  let esc = false;
  let depth = 0;
  let objStart = -1;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\' && inStr) {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === ']' && depth === 0) break;
    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && objStart !== -1) {
          const slice = text.slice(objStart, i + 1).replace(/,\s*([}\]])/g, '$1');
          try {
            results.push(JSON.parse(slice));
          } catch {}
          objStart = -1;
        }
      }
    }
  }
  return results;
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
  const jsonSlice =
    firstBrace !== -1 && lastBrace > firstBrace
      ? cleaned.slice(firstBrace, lastBrace + 1).replace(/,\s*([}\]])/g, '$1')
      : cleaned;

  try {
    return JSON.parse(jsonSlice);
  } catch {
    // Salvage truncated JSON cleanly — never dump raw JSON into UI!
    const suggestions = extractBalancedJsonObjectsInArray(cleaned, 'suggestions');
    const filmingHighlights = extractBalancedJsonObjectsInArray(cleaned, 'filmingHighlights');
    const summary = extractJsonStringField(cleaned, 'summary');
    const queryIntent = extractJsonStringField(cleaned, 'queryIntent');
    const queryType = extractJsonStringField(cleaned, 'queryType');

    const actorName = extractJsonStringField(cleaned, 'name');
    const actorEnglishName = extractJsonStringField(cleaned, 'englishName');
    const actorBio = extractJsonStringField(cleaned, 'bio');
    const actorResidence = extractJsonStringField(cleaned, 'residence');
    const actorLatestMovie = extractJsonStringField(cleaned, 'latestMovie');
    const actorUpcoming = extractJsonStringField(cleaned, 'upcomingProject');

    const topWhy = extractJsonStringField(cleaned, 'whyWatch');
    let topRec: any = undefined;
    const topMatch = /"topRecommendation"\s*:\s*\{([\s\S]*?)\}/i.exec(cleaned);
    if (topMatch) {
      try {
        topRec = JSON.parse(`{${topMatch[1]}}`);
      } catch {
        const et = extractJsonStringField(topMatch[1], 'englishTitle');
        const lt = extractJsonStringField(topMatch[1], 'localTitle');
        if (et || lt) topRec = { englishTitle: et, localTitle: lt, whyWatch: topWhy };
      }
    }

    if (suggestions.length > 0 || actorBio || summary) {
      return {
        queryType: queryType === 'actor' ? 'actor' : 'movies',
        queryIntent,
        summary,
        actorInfo:
          actorBio || actorEnglishName || actorName
            ? {
                name: actorName || actorEnglishName,
                englishName: actorEnglishName || actorName,
                bio: actorBio,
                residence: actorResidence || undefined,
                latestMovie: actorLatestMovie || undefined,
                upcomingProject: actorUpcoming || undefined,
              }
            : undefined,
        topRecommendation: topRec,
        filmingHighlights,
        suggestions,
      };
    }
    throw new Error('UNPARSABLE_AI_JSON');
  }
}

function extractTargetYear(query: string): number | null {
  const m = query.match(/\b(19\d{2}|20[0-3]\d)\b/);
  if (m) return parseInt(m[1], 10);
  if (
    /(новинк|найновіш|свіж|цього\s+року|цьогоріч|останні\s+фільм|останні\s+серіал|new\s+release|latest\s+movie|fresh\s+movie|this\s+year|новинки\s+кино|свежие\s+фильм)/i.test(
      query
    )
  ) {
    return new Date().getFullYear();
  }
  return null;
}

const NUMBER_WORD_MAP: Record<string, number> = {
  один: 1, одного: 1, одну: 1, одно: 1, one: 1,
  два: 2, дві: 2, две: 2, two: 2,
  три: 3, three: 3,
  чотири: 4, четыре: 4, four: 4,
  "п'ять": 5, пять: 5, five: 5,
  шість: 6, шесть: 6, six: 6,
  сім: 7, семь: 7, seven: 7,
  вісім: 8, восемь: 8, eight: 8,
  "дев'ять": 9, девять: 9, nine: 9,
  десять: 10, ten: 10,
  дванадцять: 12, двенадцать: 12, twelve: 12,
  "п'ятнадцять": 15, пятнадцать: 15, fifteen: 15,
};

function extractRequestedCount(query: string): number | null {
  const q = query.toLowerCase();
  const topMatch = q.match(/(?:топ|top)[\s-]*(\d{1,2})\b/i);
  if (topMatch) {
    const n = parseInt(topMatch[1], 10);
    if (n >= 1 && n <= 15) return n;
  }
  const nounPattern =
    '(?:фільм(?:и|ів|а)?|кіно|серіал(?:и|ів|а|ы|ов)?|мульт(?:ик(?:и|ів)?|фільм(?:и|ів)?)|аніме|варіант(?:и|ів|а|ы|ов)?|реліз(?:и|ів)?|новин(?:ки|ок)|підбірк(?:и|у)|картин(?:и)?|штук|movie|movies|film|films|series|shows|anime|cartoons|picks|titles|фильм(?:а|ов|ы)?|кино|мультфильм(?:а|ов|ы)?|аниме)';
  const digitBeforeNoun = q.match(new RegExp(`\\b(\\d{1,2})\\s+(?:най\\w+\\s+|кращ\\w+\\s+|топ\\w*\\s+|останн\\w+\\s+|свіж\\w+\\s+|нов\\w+\\s+|best\\s+|top\\s+|latest\\s+|new\\s+|лучш\\w+\\s+|последн\\w+\\s+)?${nounPattern}\\b`, 'i'));
  if (digitBeforeNoun) {
    const n = parseInt(digitBeforeNoun[1], 10);
    if (n >= 1 && n <= 15) return n;
  }
  const wordBeforeNoun = q.match(
    new RegExp(
      `\\b(один|одного|одну|одно|два|дві|две|три|чотири|четыре|п'ять|пять|шість|шесть|сім|семь|вісім|восемь|дев'ять|девять|десять|дванадцять|двенадцать|п'ятнадцять|пятнадцать|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen)\\s+(?:най\\w+\\s+|кращ\\w+\\s+|останн\\w+\\s+|свіж\\w+\\s+|нов\\w+\\s+|best\\s+|latest\\s+|new\\s+|лучш\\w+\\s+)?${nounPattern}\\b`,
      'i'
    )
  );
  if (wordBeforeNoun) {
    const n = NUMBER_WORD_MAP[wordBeforeNoun[1].toLowerCase()];
    if (n && n >= 1 && n <= 15) return n;
  }
  return null;
}

function extractRequestedMediaType(query: string): 'movie' | 'tv' | 'anime' | 'cartoon' | null {
  const q = query.toLowerCase();
  if (/\b(аніме|аниме|anime)\b/i.test(q)) return 'anime';
  if (/\b(мультик|мультики|мультфільм|мультфільми|мультфильм|мультфильмы|cartoon|cartoons|animation)\b/i.test(q)) {
    return 'cartoon';
  }
  if (/\b(серіал|серіали|серіалів|сериал|сериалы|сериалов|series|tv show|tv shows|dorama|дорама)\b/i.test(q)) {
    return 'tv';
  }
  if (/\b(фільм|фільми|фільмів|кіно|фильм|фильмы|фильмов|movie|movies|film|films)\b/i.test(q)) {
    return 'movie';
  }
  return null;
}

function extractCandidateActorName(query: string, explicitHint?: string): string | null {
  if (explicitHint && explicitHint.trim().length >= 2) return explicitHint.trim();
  const clean = query.trim();
  // Strip common intent prefixes to isolate a potential person name
  const stripped = clean
    .replace(
      /^(хто такий|хто така|про актора|про актрису|біографія|де живе|чи живий|фільми з|фільми за участю|кіно з|останні фільми|останні \d+ фільмів|що радиш подивитися з|що подивитися з|порадь фільм з|порадь з|movies with|films with|starring|actor|about actor|who is|фильмы с|фильмы с участием|об актере|кто такой)\s+/i,
      ''
    )
    .replace(/[?!.,]+$/g, '')
    .trim();
  const words = stripped.split(/\s+/).filter(Boolean);
  const looksLikeNonActor =
    /(фільм|кіно|серіал|мультик|аніме|новинк|бойовик|комеді|трилер|жахи|фантастик|драма|рік|року|movie|film|series|year|20\d{2}|19\d{2})/i.test(
      stripped
    );
  if (!looksLikeNonActor && words.length >= 1 && words.length <= 4 && stripped.length >= 3) {
    return stripped;
  }
  return null;
}

async function gatherLiveYearContext(targetYear: number): Promise<{
  liveItems: MediaItem[];
  wikiTitles: string[];
}> {
  const withTimeout = <T,>(p: Promise<T>, ms: number, fb: T): Promise<T> =>
    Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fb), ms))]);

  const [novelties, cmMovies, cmSeries, wikiEn] = await Promise.all([
    withTimeout(fetchNovelties(), 4000, [] as MediaItem[]),
    withTimeout(cinemetaCatalog('movie', { skip: 0 }), 4000, [] as MediaItem[]),
    withTimeout(cinemetaCatalog('series', { skip: 0 }), 4000, [] as MediaItem[]),
    withTimeout(
      httpGetJson(
        `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
          `${targetYear} film`
        )}&srlimit=15&format=json&origin=*`,
        3500
      ).catch(() => null),
      3800,
      null as any
    ),
  ]);

  const pool: MediaItem[] = [
    ...novelties,
    ...cmMovies,
    ...cmSeries,
    ...CURATED_CATALOG,
    ...EXTRA_CATALOG,
    ...Array.from(dynamicItemsCache.values()),
  ];

  const seen = new Set<string>();
  const exactYear: MediaItem[] = [];
  const nearYear: MediaItem[] = [];

  for (const item of pool) {
    if (!item || !item.title) continue;
    const key = (item.imdbId || item.originalTitle || item.title).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (item.year === targetYear) {
      exactYear.push(item);
    } else if (item.year === targetYear - 1) {
      nearYear.push(item);
    }
  }

  exactYear.sort((a, b) => (b.rating || 0) - (a.rating || 0));
  nearYear.sort((a, b) => (b.rating || 0) - (a.rating || 0));

  const wikiTitles: string[] = Array.isArray(wikiEn?.query?.search)
    ? wikiEn.query.search
        .map((s: any) => String(s?.title || '').replace(/\s*\(\d{4}\s+film\)$/i, '').trim())
        .filter((t: string) => t && !/^list of/i.test(t))
        .slice(0, 12)
    : [];

  return {
    liveItems: [...exactYear, ...(exactYear.length < 8 ? nearYear : [])].slice(0, 18),
    wikiTitles,
  };
}

function sanitizeUpcomingText(text: string | undefined, currentYear: number, isDeceased?: boolean): string | undefined {
  if (isDeceased) return undefined;
  const clean = (text || '').trim();
  if (!clean) return undefined;
  if (/^(none|null|n\/a|немає|нет|—|-)$/i.test(clean)) return undefined;
  // Guard against stale LLM claims like "вийде у 2025 році" / "will release in 2024" when it's already 2026+
  const yearMatches = clean.match(/\b(20\d{2})\b/g);
  if (yearMatches && yearMatches.every((y) => parseInt(y, 10) < currentYear)) {
    if (/(вийде|очікується|запланован|will\s+release|coming|upcoming|выйдет|ожидается)/i.test(clean)) {
      return undefined;
    }
  }
  return clean;
}

/**
 * Resolves any user cinema query (actor bio+filmography+latest/upcoming, plot description,
 * or curated movie picks) into verified structured results strictly in the active app language.
 */
export async function resolveMoviesByDescription(
  description: string,
  appLanguage: SupportedLanguage = 'uk',
  options?: { actorHint?: string }
): Promise<AiPlotSearchResult> {
  const cfg = getAiSearchConfig();
  if (!cfg.apiKey) {
    throw new Error('AI_KEY_MISSING');
  }

  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const currentYear = now.getFullYear();

  const uiLangName =
    appLanguage === 'en' ? 'English' : appLanguage === 'ru' ? 'Russian' : 'Ukrainian';

  const targetYear = extractTargetYear(description);
  const requestedCount = extractRequestedCount(description);
  const requestedMediaType = extractRequestedMediaType(description);
  const actorCandidate = extractCandidateActorName(description, options?.actorHint);

  // Pre-LLM Live Grounding: fetch real-world facts in parallel (max ~4.5s)
  const [liveYearCtx, liveActorCtx] = await Promise.all([
    targetYear ? gatherLiveYearContext(targetYear) : Promise.resolve(null),
    actorCandidate
      ? Promise.race([
          fetchActorFilmography(actorCandidate).catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), 4500)),
        ])
      : Promise.resolve(null),
  ]);

  const liveProfile: ActorProfile | undefined = liveActorCtx?.profile;
  const liveActorMovies: MediaItem[] = (liveActorCtx?.movies || [])
    .slice()
    .sort((a, b) => (b.year || 0) - (a.year || 0));

  const groundingBlocks: string[] = [
    `CURRENT REAL-WORLD DATE: ${todayIso} (Current year is ${currentYear}).`,
    `TEMPORAL REALITY RULE: Years 2023, 2024, 2025, and earlier in ${currentYear} are IN THE PAST. NEVER claim a 2024 or 2025 movie "will be released in 2025" or is "upcoming". Only projects confirmed for late ${currentYear} or ${currentYear + 1}+ may be called upcoming.`,
  ];

  if (liveProfile) {
    const actorFactsLines = [
      `VERIFIED LIVE PERSON FACTS (from Wikidata / Wikipedia / IMDb — treat as ground truth!):`,
      `- Name: ${liveProfile.name} (English: ${liveProfile.englishName})`,
      liveProfile.birthDate ? `- Birth date: ${liveProfile.birthDate}` : '',
      liveProfile.deathDate
        ? `- Death date: ${liveProfile.deathDate} (DECEASED! STRICTLY FORBIDDEN to say they are alive, currently filming, or have upcoming projects. Set "upcomingProject" to null and mention their passing accurately in bio.)`
        : `- Status: Living (no death record on Wikidata)`,
      liveProfile.lifeDates ? `- Life dates: ${liveProfile.lifeDates}` : '',
      liveProfile.residence ? `- Place/Residence: ${liveProfile.residence}` : '',
      liveProfile.bio ? `- Wikipedia summary: ${liveProfile.bio}` : '',
      liveActorMovies.length > 0
        ? `- Verified recent credits (newest first): ${liveActorMovies
            .slice(0, 10)
            .map((m) => `${m.originalTitle || m.title} (${m.year || '?'})`)
            .join('; ')}`
        : '',
    ].filter(Boolean);
    groundingBlocks.push(actorFactsLines.join('\n'));
  }

  if (targetYear && liveYearCtx) {
    const yearLines = [
      `USER REQUESTED YEAR / FRESHNESS FOCUS: ${targetYear}.`,
      `STRICT YEAR ACCURACY: Prioritize verified ${targetYear} releases. Do NOT return old 2010-2023 movies when the user asked for ${targetYear}!`,
      liveYearCtx.liveItems.length > 0
        ? `VERIFIED LIVE ${targetYear} CATALOG TITLES: ${liveYearCtx.liveItems
            .map((m) => `${m.originalTitle || m.title} [${m.mediaType}, ${m.year}]`)
            .join('; ')}`
        : '',
      liveYearCtx.wikiTitles.length > 0
        ? `VERIFIED WIKIPEDIA ${targetYear} FILMS: ${liveYearCtx.wikiTitles.join('; ')}`
        : '',
    ].filter(Boolean);
    groundingBlocks.push(yearLines.join('\n'));
  }

  if (requestedCount || requestedMediaType) {
    const constraintLines: string[] = ['STRICT USER REQUEST CONSTRAINTS (MUST OBEY 100%):'];
    if (requestedCount) {
      constraintLines.push(
        `- EXACT COUNT: The user explicitly requested EXACTLY ${requestedCount} item(s). Return EXACTLY ${requestedCount} unique items in "suggestions" (never ${requestedCount + 1}, never ${Math.max(1, requestedCount - 1)}).`
      );
    }
    if (requestedMediaType) {
      constraintLines.push(
        `- EXACT FORMAT: The user specifically asked for "${requestedMediaType}". Prioritize "${requestedMediaType}" items and set "mediaType": "${requestedMediaType}".`
      );
    }
    groundingBlocks.push(constraintLines.join('\n'));
  }

  const desiredCountLabel = requestedCount
    ? `EXACTLY ${requestedCount}`
    : '6 to 8';
  const desiredCountShort = requestedCount
    ? `EXACTLY ${requestedCount} items`
    : '6-8 items';

  const prompt = `You are CinemaVault PRO's luxury concierge film encyclopedia.
${groundingBlocks.join('\n\n')}

User query: "${description.trim()}"

Determine if the user is asking about a PERSON/ACTOR/DIRECTOR ("actor") or MOVIE RECOMMENDATIONS/PLOT ("movies"):
- For "actor" queries (e.g. "Сільвестр Сталлоне", "Ален Делон", "фільми з Арманом Ассанте", "останні 5 фільмів Скарлетт Йоханссон"):
  1) Fill "actorInfo" strictly using verified facts above: localized "name", exact official IMDb English "englishName", concise 2-sentence "bio" (reflecting whether they are living or deceased!), "residence" (or null if deceased), "latestMovie" (most recent released film/series + year), "upcomingProject" (ONLY if living AND genuinely in production for ${currentYear}+; set to null if deceased or no confirmed future project).
  2) Fill "suggestions" with ${desiredCountLabel} verified real films/series featuring them (if user asked for latest N films, sort newest first!).
  3) Fill "topRecommendation" with the single best must-watch film first + why to watch it.
- For "movies" queries (e.g. "Дай 5 фільмів за 2026 рік", "фільм про Титанік", "підбери трилер"):
  1) Set "queryType": "movies", "actorInfo": null.
  2) Fill "topRecommendation" + ${desiredCountLabel} exact real titles in "suggestions" matching EVERY detail of the user's requested count, year, format, genre, and plot. If the user asked for ${targetYear || currentYear}, use verified ${targetYear || currentYear} releases from the live context above!

STRICT ACCURACY & LANGUAGE RULES:
- Every "englishTitle" MUST be the exact official IMDb/TMDB English title (never invent titles or mix up casts/years).
- Write ALL descriptive text ("queryIntent", "summary", "actorInfo.name/bio/residence/latestMovie/upcomingProject", "topRecommendation.localTitle/whyWatch", "filmingHighlights[].title/detail", "suggestions[].localTitle/reason/castHighlight/filmingFacts", "followUpQueries") STRICTLY in ${uiLangName}. ZERO English paragraphs when ${uiLangName} is Ukrainian or Russian!
- Keep every field crisp & concise so JSON never truncates. Do not wrap JSON in markdown.

Return ONLY valid JSON:
{
  "queryType": "actor",
  "queryIntent": "Short 3-6 word headline",
  "summary": "Crisp 1-2 sentence executive answer in ${uiLangName}",
  "actorInfo": {
    "name": "Actor name in ${uiLangName}",
    "englishName": "Exact IMDb English name",
    "bio": "2 concise sentences about career and current/historical status",
    "residence": "City/region where they live (or null if deceased)",
    "latestMovie": "Latest released film (Year)",
    "upcomingProject": "Confirmed ${currentYear}+ project in production, or null if none/deceased"
  },
  "topRecommendation": {
    "englishTitle": "Exact English title",
    "localTitle": "Title in ${uiLangName}",
    "year": ${targetYear || currentYear},
    "whyWatch": "1-2 crisp sentences why to watch this first"
  },
  "filmingHighlights": [
    {
      "title": "Short movie/topic label",
      "detail": "1-2 concise verified behind-the-scenes sentences"
    }
  ],
  "featuredActors": ["English Actor Name 1", "English Actor Name 2"],
  "followUpQueries": ["Short query 1 in ${uiLangName}", "Short query 2", "Short query 3"],
  "suggestions": [
    {
      "englishTitle": "Exact official IMDb English title",
      "localTitle": "Official title in ${uiLangName}",
      "year": ${targetYear || currentYear},
      "mediaType": "movie",
      "reason": "1 short sentence",
      "castHighlight": "2-3 key stars",
      "filmingFacts": "1 short filming fact"
    }
  ]
}
Keep "filmingHighlights" to 3 items and "suggestions" to ${desiredCountShort}. mediaType must be "movie", "tv", "cartoon", or "anime".`;

  let rawText = '';
  const validateJsonOut = (txt: string) => {
    try {
      const p = parseJsonFromAiText(txt);
      return Boolean(p && (p.suggestions?.length > 0 || p.actorInfo || p.summary));
    } catch {
      return false;
    }
  };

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
              temperature: 0.2,
              maxOutputTokens: 3200,
              responseMimeType: 'application/json',
            },
          }),
        }
      );
      if (res.ok) {
        const json = await res.json();
        const candidateText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (validateJsonOut(candidateText)) {
          rawText = candidateText;
          if (m !== cfg.model) saveAiSearchConfig({ model: m });
          succeeded = true;
          break;
        }
      }
    }
    if (!succeeded) throw new Error('Gemini API не повернув валідну відповідь. Спробуйте ще раз.');
  } else if (cfg.provider === 'groq') {
    const discovered = await discoverGroqChatModels(cfg.apiKey);
    // Prioritize non-reasoning instruction models over gpt-oss/qwen3 so responses are fast & never truncate!
    const nonReasoning = discovered.filter((m) => !/gpt-oss|qwen\/qwen3|qwq/i.test(m));
    const reasoning = discovered.filter((m) => /gpt-oss|qwen\/qwen3|qwq/i.test(m));
    const ordered = [...new Set([...nonReasoning, ...(cfg.model ? [cfg.model] : []), ...reasoning])];
    const res = await callOpenAiCompatibleChat({
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: cfg.apiKey,
      models: ordered,
      prompt,
      maxTokens: 3200,
      jsonMode: true,
      validator: validateJsonOut,
    });
    if (!res.ok) throw new Error(formatFriendlyAiError(res.error, 'groq', res.status));
    rawText = res.text;
    if (res.model !== cfg.model) saveAiSearchConfig({ model: res.model });
  } else if (cfg.provider === 'openrouter') {
    const models = [...new Set([...(cfg.model ? [cfg.model] : []), ...OPENROUTER_PREFERRED_MODELS])];
    const res = await callOpenAiCompatibleChat({
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: cfg.apiKey,
      models,
      prompt,
      maxTokens: 3200,
      jsonMode: true,
      validator: validateJsonOut,
      extraHeaders: {
        'HTTP-Referer': 'https://vinegret.net',
        'X-Title': 'CinemaVault PRO',
      },
    });
    if (!res.ok) throw new Error(formatFriendlyAiError(res.error, 'openrouter', res.status));
    rawText = res.text;
    if (res.model !== cfg.model) saveAiSearchConfig({ model: res.model });
  } else {
    const models = [...new Set([...(cfg.model ? [cfg.model] : []), ...OPENAI_PREFERRED_MODELS])];
    const res = await callOpenAiCompatibleChat({
      endpoint: 'https://api.openai.com/v1/chat/completions',
      apiKey: cfg.apiKey,
      models,
      prompt,
      maxTokens: 3200,
      jsonMode: true,
      validator: validateJsonOut,
    });
    if (!res.ok) throw new Error(formatFriendlyAiError(res.error, 'openai', res.status));
    rawText = res.text;
    if (res.model !== cfg.model) saveAiSearchConfig({ model: res.model });
  }

  const parsed = parseJsonFromAiText(rawText);

  const maxSuggestions = requestedCount || 8;
  const rawSuggestions: AiMovieSuggestion[] = Array.isArray(parsed?.suggestions)
    ? parsed.suggestions
        .filter((s: any) => s && (s.englishTitle || s.localTitle))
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

  // Deduplicate by English title while preserving order
  const dedupedSuggestions: AiMovieSuggestion[] = [];
  const seenSug = new Set<string>();
  for (const s of rawSuggestions) {
    const key = s.englishTitle.toLowerCase();
    if (!key || seenSug.has(key)) continue;
    seenSug.add(key);
    dedupedSuggestions.push(s);
  }
  let suggestions: AiMovieSuggestion[] = dedupedSuggestions.slice(0, maxSuggestions);

  // Post-LLM Year Reality Verification: if user explicitly requested a year (e.g. 2026),
  // ensure we prioritize that year and supplement from verified live catalog hits if LLM returned old titles.
  if (targetYear && liveYearCtx && liveYearCtx.liveItems.length > 0) {
    const exactSuggestions = suggestions.filter((s) => s.year === targetYear);
    const minNeeded = requestedCount ? Math.min(requestedCount, 4) : 4;
    if (exactSuggestions.length < minNeeded || exactSuggestions.length < (requestedCount || 0)) {
      const seenEn = new Set(exactSuggestions.map((s) => s.englishTitle.toLowerCase()));
      const supplemented: AiMovieSuggestion[] = [...exactSuggestions];
      const sortedLive = requestedMediaType
        ? [
            ...liveYearCtx.liveItems.filter((i) => i.mediaType === requestedMediaType),
            ...liveYearCtx.liveItems.filter((i) => i.mediaType !== requestedMediaType),
          ]
        : liveYearCtx.liveItems;
      for (const item of sortedLive) {
        if (item.year !== targetYear) continue;
        if (supplemented.length >= maxSuggestions) break;
        const enTitle = (item.originalTitle || item.title).trim();
        if (seenEn.has(enTitle.toLowerCase())) continue;
        seenEn.add(enTitle.toLowerCase());
        supplemented.push({
          englishTitle: enTitle,
          localTitle: item.title,
          year: item.year,
          mediaType: item.mediaType,
          reason:
            appLanguage === 'en'
              ? `Verified ${targetYear} release`
              : appLanguage === 'ru'
                ? `Проверенный релиз ${targetYear} года`
                : `Перевірений реліз ${targetYear} року`,
        });
      }
      if (supplemented.length >= minNeeded) {
        suggestions = supplemented.slice(0, maxSuggestions);
      } else {
        const rest = suggestions.filter((s) => s.year !== targetYear);
        suggestions = [...supplemented, ...rest].slice(0, maxSuggestions);
      }
    }
  }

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

  const rawActor = parsed?.actorInfo;
  let actorInfo: AiActorDossier | undefined =
    rawActor && (rawActor.bio || rawActor.englishName || rawActor.name)
      ? {
          name: String(rawActor.name || rawActor.englishName || '').trim(),
          englishName: String(rawActor.englishName || rawActor.name || '').trim(),
          bio: String(rawActor.bio || '').trim(),
          residence: String(rawActor.residence || '').trim() || undefined,
          latestMovie: String(rawActor.latestMovie || '').trim() || undefined,
          upcomingProject: String(rawActor.upcomingProject || '').trim() || undefined,
        }
      : undefined;

  // Post-LLM Person Reality Verification: verify birth/death dates & block "currently filming" hallucinations
  if (actorInfo) {
    let verifiedProfile = liveProfile;
    if (!verifiedProfile && (actorInfo.englishName || actorInfo.name)) {
      verifiedProfile = await Promise.race([
        resolveActorProfile(actorInfo.name, actorInfo.englishName).catch(() => undefined),
        new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000)),
      ]);
    }
    if (verifiedProfile) {
      actorInfo.birthDate = verifiedProfile.birthDate;
      actorInfo.deathDate = verifiedProfile.deathDate;
      actorInfo.lifeDates = verifiedProfile.lifeDates;
      actorInfo.isDeceased = Boolean(verifiedProfile.isDeceased);
      if (verifiedProfile.residence && !actorInfo.residence) {
        actorInfo.residence = verifiedProfile.residence;
      }
      if (verifiedProfile.isDeceased) {
        // Never allow "currently filming / upcoming movie" for a deceased actor
        actorInfo.upcomingProject = undefined;
        if (actorInfo.residence && /^(null|none|—|-)$/i.test(actorInfo.residence)) {
          actorInfo.residence = undefined;
        }
      } else {
        actorInfo.upcomingProject = sanitizeUpcomingText(
          actorInfo.upcomingProject,
          currentYear,
          false
        );
      }
    } else {
      actorInfo.upcomingProject = sanitizeUpcomingText(
        actorInfo.upcomingProject,
        currentYear,
        false
      );
    }
  }

  const rawTop = parsed?.topRecommendation;
  const topRecommendation: AiTopRecommendation | undefined =
    rawTop && (rawTop.englishTitle || rawTop.localTitle)
      ? {
          englishTitle: String(rawTop.englishTitle || rawTop.localTitle || '').trim(),
          localTitle: String(rawTop.localTitle || rawTop.englishTitle || '').trim(),
          year: Number(rawTop.year) > 1900 ? Number(rawTop.year) : undefined,
          whyWatch: String(rawTop.whyWatch || '').trim(),
        }
      : undefined;

  const featuredActors = Array.isArray(parsed?.featuredActors)
    ? parsed.featuredActors.map((a: any) => String(a || '').trim()).filter(Boolean).slice(0, 8)
    : actorInfo?.englishName
      ? [actorInfo.englishName]
      : [];

  return {
    queryType: parsed?.queryType === 'actor' || Boolean(actorInfo) ? 'actor' : 'movies',
    queryIntent: String(parsed?.queryIntent || '').trim() || undefined,
    suggestions,
    summary: String(parsed?.summary || '').trim(),
    actorInfo,
    topRecommendation,
    filmingHighlights: filmingHighlights.length > 0 ? filmingHighlights : undefined,
    featuredActors,
    followUpQueries: Array.isArray(parsed?.followUpQueries)
      ? parsed.followUpQueries.map((q: any) => String(q || '').trim()).filter(Boolean).slice(0, 4)
      : [],
  };
}

const actorDossierCache = new Map<string, { dossier?: AiActorDossier; topRec?: AiTopRecommendation }>();

/**
 * Fetches rich actor dossier (bio, residence, latest movie, currently filming + what to watch)
 * using the configured AI key, cached per actor + language.
 */
export async function fetchAiActorDossier(
  actorName: string,
  appLanguage: SupportedLanguage = 'uk'
): Promise<{ dossier?: AiActorDossier; topRec?: AiTopRecommendation }> {
  const clean = actorName.trim();
  if (!clean || !hasConfiguredAiKey()) return {};
  const cacheKey = `${appLanguage}:${clean.toLowerCase()}`;
  const cached = actorDossierCache.get(cacheKey);
  if (cached) return cached;

  try {
    const res = await resolveMoviesByDescription(
      appLanguage === 'en'
        ? `Actor profile, bio, residence, latest & current movies and best recommendation for ${clean}`
        : appLanguage === 'ru'
          ? `Информация об актере ${clean}, где живет, последний фильм, где сейчас снимается и что посмотреть`
          : `Про актора ${clean}: коротка біографія, де живе, останній фільм, в якому зараз знімається, фільмографія та рекомендація що подивитись`,
      appLanguage,
      { actorHint: clean }
    );
    const out = {
      dossier: res.actorInfo,
      topRec: res.topRecommendation,
    };
    if (out.dossier) actorDossierCache.set(cacheKey, out);
    return out;
  } catch {
    return {};
  }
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
