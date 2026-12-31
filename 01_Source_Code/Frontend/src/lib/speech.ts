import type { Language } from '@nivaran/contracts'

export const speechLocaleMap: Record<Language, 'en-IN' | 'hi-IN' | 'mr-IN'> = {
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
}

export type SpeechErrorKind = 'unsupported' | 'denied' | 'noSpeech' | 'failed'

export interface BrowserSpeechResultAlternative {
  readonly transcript: string
}

export interface BrowserSpeechResult {
  readonly isFinal: boolean
  readonly 0?: BrowserSpeechResultAlternative
}

export interface BrowserSpeechResultEvent {
  readonly resultIndex: number
  readonly results: ArrayLike<BrowserSpeechResult>
}

export interface BrowserSpeechErrorEvent {
  readonly error: string
}

export interface BrowserSpeechRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: BrowserSpeechResultEvent) => void) | null
  onerror: ((event: BrowserSpeechErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

type SpeechCtor = new () => BrowserSpeechRecognition

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechCtor
  webkitSpeechRecognition?: SpeechCtor
}

export function getSpeechRecognitionCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as SpeechWindow
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export function mapSpeechError(code: string): SpeechErrorKind {
  if (code === 'not-allowed' || code === 'service-not-allowed') return 'denied'
  if (code === 'no-speech') return 'noSpeech'
  return 'failed'
}
