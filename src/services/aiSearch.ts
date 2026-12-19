import { SupportedLanguage } from '../i18n/translations';

export type AiProvider = 'gemini' | 'groq';

export interface AiSearchConfig {
  provider: AiProvider;
  apiKey: string;
  voiceLang: 'uk-UA' | 'en-US' | 'ru-RU';
}

export interface AiMovieSuggestion {
  englishTitle: string;
  localTitle: string;
  year?: number;
  mediaType?: 'movie' | 'tv' | 'anime' | 'cartoon';
}

export interface AiPlotSearchResult {
  suggestions: AiMovieSuggestion[];
  summary: string;
}

const AI_CONFIG_KEY = 'cv_ai_search_config_v1';

export function getAiSearchConfig(): AiSearchConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        provider: parsed.provider === 'groq' ? 'groq' : 'gemini',
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
        voiceLang:
          parsed.voiceLang === 'en-US' || parsed.voiceLang === 'ru-RU'
            ? parsed.voiceLang
            : 'uk-UA',
      };
    }
  } catch {
    // ignore
  }
  return { provider: 'gemini', apiKey: '', voiceLang: 'uk-UA' };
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
  if (words.length >= 5) return true;
  return /\b(фільм про|серіал про|мультик про|мультфільм про|де хлопець|де дівчина|про те як|як називається|назва фільму|movie about|film about|where a guy|what movie|фильм про|сериал про|мультик про|где парень|как называется)\b/i.test(
    q
  );
}

/**
 * Tests whether a Gemini or Groq API key works.
 */
export async function testAiConnection(
  provider: AiProvider,
  apiKey: string
): Promise<{ ok: boolean; message: string }> {
  const key = apiKey.trim();
  if (!key || key.length < 12) {
    return { ok: false, message: 'Введіть коректний API ключ.' };
  }

  try {
    if (provider === 'gemini') {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Reply with OK' }] }],
            generationConfig: { maxOutputTokens: 10 },
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return {
          ok: false,
          message: err?.error?.message || `Помилка Gemini API (HTTP ${res.status})`,
        };
      }
      return { ok: true, message: 'Google Gemini підключено успішно!' };
    }

    // Groq
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'Reply with OK' }],
        max_tokens: 10,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        ok: false,
        message: err?.error?.message || `Помилка Groq API (HTTP ${res.status})`,
      };
    }
    return { ok: true, message: 'Groq AI (Whisper + Llama) підключено успішно!' };
  } catch (e: any) {
    return { ok: false, message: e?.message || 'Помилка мережі при перевірці ключа.' };
  }
}

function parseJsonFromAiText(text: string): any {
  const cleaned = text
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (match) {
    return JSON.parse(match[0]);
  }
  return JSON.parse(cleaned);
}

/**
 * Resolves a plot description or vague spoken query into exact movie/series titles using AI.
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

  const prompt = `You are a cinema encyclopedia assistant inside CinemaVault PRO.
The user described a movie, TV series, cartoon, or anime in Ukrainian, English, or Russian:
"${description.trim()}"

Identify the most likely matching titles (up to 5).
Return ONLY valid JSON matching this schema:
{
  "summary": "Short 1-sentence answer in ${uiLangName} naming the best match",
  "suggestions": [
    {
      "englishTitle": "Exact official English title",
      "localTitle": "Official title in ${uiLangName}",
      "year": 2010,
      "mediaType": "movie"
    }
  ]
}
Where mediaType is one of: "movie", "tv", "cartoon", "anime".`;

  let rawText = '';

  if (cfg.provider === 'gemini') {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
      }
    );
    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}`);
    }
    const json = await res.json();
    rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  } else {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        response_format: { type: 'json_object' },
      }),
    });
    if (!res.ok) {
      throw new Error(`Groq API HTTP ${res.status}`);
    }
    const json = await res.json();
    rawText = json?.choices?.[0]?.message?.content || '';
  }

  const parsed = parseJsonFromAiText(rawText);
  const suggestions: AiMovieSuggestion[] = Array.isArray(parsed?.suggestions)
    ? parsed.suggestions
        .filter((s: any) => s && (s.englishTitle || s.localTitle))
        .slice(0, 5)
    : [];

  return {
    suggestions,
    summary: String(parsed?.summary || ''),
  };
}

/**
 * Transcribes an audio Blob using Gemini or Groq Whisper (supports UK, EN, RU seamlessly).
 */
export async function transcribeAudioWithAi(
  audioBlob: Blob,
  langHint: 'uk-UA' | 'en-US' | 'ru-RU' = 'uk-UA'
): Promise<string> {
  const cfg = getAiSearchConfig();
  if (!cfg.apiKey) throw new Error('AI_KEY_MISSING');

  if (cfg.provider === 'groq') {
    const form = new FormData();
    const ext = audioBlob.type.includes('mp4') ? 'm4a' : 'webm';
    form.append('file', audioBlob, `voice.${ext}`);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('language', langHint.slice(0, 2));

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      body: form,
    });
    if (!res.ok) throw new Error(`Groq Whisper HTTP ${res.status}`);
    const data = await res.json();
    return String(data?.text || '').trim();
  }

  // Gemini inline audio transcription
  const arrayBuffer = await audioBlob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64Audio = btoa(binary);
  const mimeType = audioBlob.type || 'audio/webm';

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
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
  if (!res.ok) throw new Error(`Gemini Audio HTTP ${res.status}`);
  const data = await res.json();
  return String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
}

export function isWebSpeechAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}
