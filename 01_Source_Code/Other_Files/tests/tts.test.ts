import { describe, expect, it } from 'vitest'
import {
  detectSpeechLocale,
  sanitizeSpeechText,
  selectBestVoice,
  type SpeechVoiceLike,
} from '../../Frontend/src/lib/tts.js'

const sampleVoices: SpeechVoiceLike[] = [
  { name: 'Microsoft David', lang: 'en-US', default: true },
  { name: 'Google UK English Female', lang: 'en-GB' },
  { name: 'Google हिन्दी', lang: 'hi-IN' },
  { name: 'Microsoft Heera - English (India)', lang: 'en-IN' },
  { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN' },
  { name: 'Microsoft Aarohi Online (Natural) - Marathi (India)', lang: 'mr-IN' },
]

describe('tts helpers', () => {
  describe('sanitizeSpeechText', () => {
    it('strips raw JSON objects and arrays completely', () => {
      expect(sanitizeSpeechText('{"draftVersion": 2, "status": "OPEN"}')).toBe('')
      expect(sanitizeSpeechText('[{"id": "1"}]')).toBe('')
    })

    it('removes code blocks, URLs, UUIDs, inline JSON, markdown, and metadata lines', () => {
      const input = [
        '**Thank you** for sharing that.',
        'requestId: 123e4567-e89b-12d3-a456-426614174000',
        '```json\n{"draftVersion": 3}\n```',
        'Please confirm your locality {"location": null}.',
        'More info at https://example.com/help [DRAFT_VERSION: 2]',
      ].join('\n')
      const cleaned = sanitizeSpeechText(input)
      expect(cleaned).toContain('Thank you for sharing that.')
      expect(cleaned).toContain('Please confirm your locality')
      expect(cleaned).not.toContain('requestId')
      expect(cleaned).not.toContain('123e4567')
      expect(cleaned).not.toContain('draftVersion')
      expect(cleaned).not.toContain('DRAFT_VERSION')
      expect(cleaned).not.toContain('https://')
      expect(cleaned).not.toContain('**')
      expect(cleaned).not.toContain('{')
    })

    it('preserves Hindi and Marathi conversational responses', () => {
      const hi = 'कृपया अपने क्षेत्र का नाम और तात्कालिकता बताएँ।'
      const mr = 'कृपया तुमच्या परिसराचे नाव आणि तातडी सांगा.'
      expect(sanitizeSpeechText(hi)).toBe(hi)
      expect(sanitizeSpeechText(mr)).toBe(mr)
    })

    it('returns empty string when only metadata or punctuation remains', () => {
      expect(sanitizeSpeechText('draftVersion: 4\npolicyVersion: abcdef1234567890abcdef123456')).toBe('')
      expect(sanitizeSpeechText('   ...  ---  ')).toBe('')
    })

    it('truncates long responses at a sentence boundary', () => {
      const text = 'First sentence here. ' + 'Second sentence has details. '.repeat(60)
      const result = sanitizeSpeechText(text, 120)
      expect(result.length).toBeLessThanOrEqual(120)
      expect(result.endsWith('.')).toBe(true)
    })
  })

  describe('detectSpeechLocale', () => {
    it('maps preferred languages to Indian locales', () => {
      expect(detectSpeechLocale('Hello, please confirm.', 'en')).toBe('en-IN')
      expect(detectSpeechLocale('कृपया स्थान बताएँ।', 'hi')).toBe('hi-IN')
      expect(detectSpeechLocale('कृपया ठिकाण सांगा.', 'mr')).toBe('mr-IN')
    })

    it('switches to hi-IN when UI is English but reply is Hindi Devanagari, and mr-IN for Marathi Devanagari', () => {
      expect(detectSpeechLocale('कृपया समस्या बताएं।', 'en')).toBe('hi-IN')
      expect(detectSpeechLocale('कृपया तुमच्या परिसराचे नाव सांगा.', 'en')).toBe('mr-IN')
      expect(detectSpeechLocale('Please confirm your broad location.', 'mr')).toBe('en-IN')
    })
  })

  describe('selectBestVoice', () => {
    it('selects exact matching voice and prefers natural voices', () => {
      const en = selectBestVoice(sampleVoices, 'en-IN')
      expect(en.matchKind).toBe('exact')
      expect(en.voice?.name).toContain('Neerja')

      const hi = selectBestVoice(sampleVoices, 'hi-IN')
      expect(hi.matchKind).toBe('exact')
      expect(hi.voice?.lang).toBe('hi-IN')

      const mr = selectBestVoice(sampleVoices, 'mr-IN')
      expect(mr.matchKind).toBe('exact')
      expect(mr.voice?.lang).toBe('mr-IN')
    })

    it('falls back to same base language when exact locale is missing', () => {
      const enOnly: SpeechVoiceLike[] = [
        { name: 'English US', lang: 'en-US' },
        { name: 'English GB', lang: 'en-GB' },
      ]
      const res = selectBestVoice(enOnly, 'en-IN')
      expect(res.matchKind).toBe('language')
      expect(res.voice).not.toBeNull()
    })

    it('does not substitute an English or Hindi voice for missing Marathi voice', () => {
      const noMarathi = sampleVoices.filter(v => v.lang !== 'mr-IN')
      const res = selectBestVoice(noMarathi, 'mr-IN')
      expect(res.matchKind).toBe('none')
      expect(res.voice).toBeNull()
    })

    it('reports unloaded when browser voice list is still empty', () => {
      const res = selectBestVoice([], 'mr-IN')
      expect(res.matchKind).toBe('unloaded')
      expect(res.voice).toBeNull()
    })
  })
})
