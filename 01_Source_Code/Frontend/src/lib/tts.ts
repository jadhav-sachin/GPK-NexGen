import type { Language } from '@nivaran/contracts'
import { speechLocaleMap } from './speech.js'

export type SpeechLocaleTag = (typeof speechLocaleMap)[Language]

export interface SpeechVoiceLike {
  readonly name: string
  readonly lang: string
  readonly default?: boolean
  readonly localService?: boolean
}

export type VoiceMatchResult<T extends SpeechVoiceLike = SpeechVoiceLike> = {
  readonly voice: T | null
  readonly matchKind: 'exact' | 'language' | 'scriptFallback' | 'unloaded' | 'none'
}

const TTS_MUTE_STORAGE_KEY = 'nivaran.tts.muted'
const DEVANAGARI_RE = /[\u0900-\u097F]/
const LATIN_WORD_RE = /[A-Za-z]{2,}/g
const MARATHI_CUE_RE = /ळ|आहे|आहेत|नाही|तुमच|माझ|कृपया[^.?!]*सांग|तक्रार|मसुदा|तातडी|पुष्टी|कराव|झाल/
const HINDI_CUE_RE = /है|हैं|नहीं|कृपया[^.?!]*बता|आपक|शिकायत|तात्कालिक|पुष्टि|ड्राफ्ट|ड्राफ़्ट|करें/
const ROMAN_MARATHI_RE = /\b(?:ahe|aahe|aahet|nahi|majha|maza|mazya|tumcha|tumchya|krupaya|takrar|sanga|jhal[aei]|zhal[aei]|karav[ae]|madhe|ithee|tithe)\b/i
const ROMAN_HINDI_RE = /\b(?:hai|hain|nahin|mera|meri|mere|aapka|aapki|kripya|shikayat|batao|batayein|bataiye|kripya|kaise|kahan|bahut|jyada|paani|bijli|sadak)\b/i
const FENCED_CODE_RE = /```[\s\S]*?```/g
const INLINE_CODE_RE = /`([^`]+)`/g
const URL_RE = /\bhttps?:\/\/\S+/gi
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const LONG_HEX_RE = /\b[0-9a-f]{24,}\b/gi
const INLINE_JSON_OBJ_RE = /\{[^{}]*"[^"]+"\s*:[^{}]*\}/g
const META_BRACKET_RE = /\[(?:draft_?version|request_?id|policy_?version|trace_?id|run_?id|grievance_?id|conversation_?id|metadata|debug|system|json)[^\]]*\]/gi
const META_LINE_RE = /^\s*(?:draftVersion|expectedVersion|requestId|policyVersion|traceId|runId|grievanceId|conversationId|idempotencyKey|confidence|model|tool|errorCode|statusCode)\s*[:=].*$/gim
const MARKDOWN_HEADING_RE = /^\s{0,3}#{1,6}\s+/gm
const MARKDOWN_BULLET_RE = /^\s*[-*•]\s+/gm
const MARKDOWN_EMPHASIS_RE = /(\*\*|__|\*|_)/g

export function isTtsSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function'
  )
}

export function normalizeBcp47(tag: string): string {
  return tag.trim().replace(/_/g, '-').toLowerCase()
}

export function detectSpeechLocale(text: string, preferredLanguage: Language): SpeechLocaleTag {
  if (DEVANAGARI_RE.test(text)) {
    const hasMarathiCue = MARATHI_CUE_RE.test(text)
    const hasHindiCue = HINDI_CUE_RE.test(text)
    if (hasMarathiCue && !hasHindiCue) return 'mr-IN'
    if (hasHindiCue && !hasMarathiCue) return 'hi-IN'
    if (preferredLanguage === 'mr' || preferredLanguage === 'hi') {
      return speechLocaleMap[preferredLanguage]
    }
    return 'hi-IN'
  }
  const hasRomanMarathi = ROMAN_MARATHI_RE.test(text)
  const hasRomanHindi = ROMAN_HINDI_RE.test(text)
  if (hasRomanMarathi && !hasRomanHindi) return 'mr-IN'
  if (hasRomanHindi && !hasRomanMarathi) return 'hi-IN'
  const latinWords = text.match(LATIN_WORD_RE)
  if (latinWords && latinWords.length >= 2) {
    return 'en-IN'
  }
  return speechLocaleMap[preferredLanguage]
}

export function localeTagToLanguage(tag: SpeechLocaleTag): Language {
  if (tag === 'mr-IN') return 'mr'
  if (tag === 'hi-IN') return 'hi'
  return 'en'
}

function voiceQualityScore(voice: SpeechVoiceLike): number {
  let score = 0
  const lower = voice.name.toLowerCase()
  if (lower.includes('natural') || lower.includes('neural')) score += 4
  if (lower.includes('google')) score += 3
  if (lower.includes('microsoft')) score += 2
  if (voice.default) score += 1
  return score
}

export function selectBestVoice<T extends SpeechVoiceLike>(
  voices: readonly T[],
  targetLocale: SpeechLocaleTag,
): VoiceMatchResult<T> {
  if (voices.length === 0) {
    return { voice: null, matchKind: 'unloaded' }
  }

  const normalizedTarget = normalizeBcp47(targetLocale)
  const baseLang = normalizedTarget.split('-')[0] ?? normalizedTarget

  const exactMatches = voices.filter(v => normalizeBcp47(v.lang) === normalizedTarget)
  if (exactMatches.length > 0) {
    const best = [...exactMatches].sort((a, b) => voiceQualityScore(b) - voiceQualityScore(a))[0]!
    return { voice: best, matchKind: 'exact' }
  }

  const langMatches = voices.filter(v => {
    const norm = normalizeBcp47(v.lang)
    return norm === baseLang || norm.startsWith(`${baseLang}-`)
  })
  if (langMatches.length > 0) {
    const best = [...langMatches].sort((a, b) => {
      const aNorm = normalizeBcp47(a.lang)
      const bNorm = normalizeBcp47(b.lang)
      const aRegionBoost = aNorm === 'en-gb' || aNorm === 'en-us' ? 1 : 0
      const bRegionBoost = bNorm === 'en-gb' || bNorm === 'en-us' ? 1 : 0
      if (aRegionBoost !== bRegionBoost) return bRegionBoost - aRegionBoost
      return voiceQualityScore(b) - voiceQualityScore(a)
    })[0]!
    return { voice: best, matchKind: 'language' }
  }

  // Cross-script fallback for Devanagari languages: if no native Marathi (mr-IN) voice
  // is installed on the OS/browser, use a Hindi (hi-IN) Devanagari voice (and vice versa)
  // so citizens still hear natural Devanagari pronunciation instead of silence.
  if (baseLang === 'mr' || baseLang === 'hi') {
    const siblingLang = baseLang === 'mr' ? 'hi' : 'mr'
    const siblingMatches = voices.filter(v => {
      const norm = normalizeBcp47(v.lang)
      return norm === siblingLang || norm.startsWith(`${siblingLang}-`)
    })
    if (siblingMatches.length > 0) {
      const best = [...siblingMatches].sort((a, b) => voiceQualityScore(b) - voiceQualityScore(a))[0]!
      return { voice: best, matchKind: 'scriptFallback' }
    }
    // Also allow any en-IN Indian-accent voice as a last resort before going silent.
    const indianMatches = voices.filter(v => normalizeBcp47(v.lang) === 'en-in')
    if (indianMatches.length > 0) {
      const best = [...indianMatches].sort((a, b) => voiceQualityScore(b) - voiceQualityScore(a))[0]!
      return { voice: best, matchKind: 'scriptFallback' }
    }
  }

  // Do not silently substitute an unrelated language voice.
  return { voice: null, matchKind: 'none' }
}

function isWholeJsonPayload(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  const first = trimmed[0]
  const last = trimmed[trimmed.length - 1]
  if ((first === '{' && last === '}') || (first === '[' && last === ']')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      return typeof parsed === 'object' && parsed !== null
    } catch {
      return false
    }
  }
  return false
}

function truncateAtBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const slice = text.slice(0, maxChars)
  const lastSentenceEnd = Math.max(
    slice.lastIndexOf('.'),
    slice.lastIndexOf('?'),
    slice.lastIndexOf('!'),
    slice.lastIndexOf('।'),
  )
  if (lastSentenceEnd >= Math.floor(maxChars * 0.5)) {
    return slice.slice(0, lastSentenceEnd + 1).trim()
  }
  const lastSpace = slice.lastIndexOf(' ')
  return (lastSpace > 0 ? slice.slice(0, lastSpace) : slice).trim()
}

export function sanitizeSpeechText(raw: string, maxChars = 1200): string {
  const initial = raw.trim()
  if (!initial || isWholeJsonPayload(initial)) return ''

  let cleaned = initial
    .replace(FENCED_CODE_RE, ' ')
    .replace(INLINE_JSON_OBJ_RE, ' ')
    .replace(META_BRACKET_RE, ' ')
    .replace(META_LINE_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(UUID_RE, ' ')
    .replace(LONG_HEX_RE, ' ')
    .replace(INLINE_CODE_RE, '$1')
    .replace(MARKDOWN_HEADING_RE, '')
    .replace(MARKDOWN_BULLET_RE, '')
    .replace(MARKDOWN_EMPHASIS_RE, '')
    .replace(/[ \t]*\n+[ \t]*/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim()

  // Remove stray punctuation-only artifacts after stripping technical blocks.
  cleaned = cleaned.replace(/^[.,;:\s-]+/, '').trim()
  if (!cleaned || !/[\p{L}\p{N}]/u.test(cleaned)) return ''

  return truncateAtBoundary(cleaned, maxChars)
}

export function readTtsMuted(): boolean {
  try {
    return localStorage.getItem(TTS_MUTE_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function writeTtsMuted(muted: boolean): void {
  try {
    localStorage.setItem(TTS_MUTE_STORAGE_KEY, muted ? 'true' : 'false')
  } catch {
    // Ignore storage failures
  }
}
