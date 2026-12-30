import { useCallback, useEffect, useRef, useState } from 'react'
import type { Language } from '@nivaran/contracts'
import {
  detectSpeechLocale,
  isTtsSupported,
  readTtsMuted,
  sanitizeSpeechText,
  selectBestVoice,
  writeTtsMuted,
  type SpeechLocaleTag,
} from './tts.js'

export type TtsStatusKind =
  | 'idle'
  | 'speaking'
  | 'stopped'
  | 'unsupported'
  | 'voiceUnavailable'
  | 'error'

export interface SpeakOptions {
  readonly id: string
  readonly preferredLanguage: Language
  readonly bypassMute?: boolean
  readonly delayMs?: number
}

export interface TtsController {
  readonly supported: boolean
  readonly muted: boolean
  readonly speakingId: string | null
  readonly statusKind: TtsStatusKind
  readonly unavailableLocale: SpeechLocaleTag | null
  readonly speak: (rawText: string, options: SpeakOptions) => boolean
  readonly stop: (announce?: boolean) => void
  readonly toggleMute: () => void
  readonly isVoiceAvailable: (preferredLanguage: Language, sampleText?: string) => boolean
}

export function useSpeechSynthesis(isRecording: boolean): TtsController {
  const supported = isTtsSupported()
  const [muted, setMuted] = useState<boolean>(() => readTtsMuted())
  const [speakingId, setSpeakingId] = useState<string | null>(null)
  const [statusKind, setStatusKind] = useState<TtsStatusKind>(() => (supported ? 'idle' : 'unsupported'))
  const [unavailableLocale, setUnavailableLocale] = useState<SpeechLocaleTag | null>(null)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => {
    if (!supported) return []
    try {
      return window.speechSynthesis.getVoices()
    } catch {
      return []
    }
  })

  const seqRef = useRef(0)
  const delayTimerRef = useRef<number | null>(null)
  const isRecordingRef = useRef(isRecording)
  const mutedRef = useRef(muted)
  const voicesRef = useRef(voices)

  useEffect(() => {
    isRecordingRef.current = isRecording
  }, [isRecording])

  useEffect(() => {
    mutedRef.current = muted
  }, [muted])

  useEffect(() => {
    voicesRef.current = voices
  }, [voices])

  const clearPendingTimer = useCallback(() => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current)
      delayTimerRef.current = null
    }
  }, [])

  const stop = useCallback((announce = false) => {
    seqRef.current += 1
    clearPendingTimer()
    if (supported) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // Ignore browser synthesis cancel errors
      }
    }
    setSpeakingId(null)
    setStatusKind(prev => {
      if (!supported) return 'unsupported'
      if (announce && prev === 'speaking') return 'stopped'
      if (prev === 'speaking') return 'idle'
      return prev
    })
  }, [supported, clearPendingTimer])

  // Keep voice list synced as browsers populate voices asynchronously.
  useEffect(() => {
    if (!supported) return
    const synth = window.speechSynthesis
    const syncVoices = () => {
      try {
        setVoices(synth.getVoices())
      } catch {
        // Ignore
      }
    }
    syncVoices()
    synth.addEventListener?.('voiceschanged', syncVoices)
    return () => {
      synth.removeEventListener?.('voiceschanged', syncVoices)
    }
  }, [supported])

  // Cancel speech on unmount, tab hide/unload, or navigation away.
  useEffect(() => {
    if (!supported) return
    const handleUnload = () => {
      seqRef.current += 1
      clearPendingTimer()
      try {
        window.speechSynthesis.cancel()
      } catch {
        // Ignore
      }
    }
    window.addEventListener('pagehide', handleUnload)
    window.addEventListener('beforeunload', handleUnload)
    return () => {
      window.removeEventListener('pagehide', handleUnload)
      window.removeEventListener('beforeunload', handleUnload)
      handleUnload()
    }
  }, [supported, clearPendingTimer])

  // Never allow TTS to keep playing while microphone is recording.
  useEffect(() => {
    if (isRecording) {
      stop(false)
    }
  }, [isRecording, stop])

  const isVoiceAvailable = useCallback((preferredLanguage: Language, sampleText = ''): boolean => {
    if (!supported) return false
    const locale = detectSpeechLocale(sampleText, preferredLanguage)
    const match = selectBestVoice(voicesRef.current, locale)
    return match.matchKind !== 'none'
  }, [supported])

  const speak = useCallback((rawText: string, options: SpeakOptions): boolean => {
    if (!supported) {
      setStatusKind('unsupported')
      return false
    }
    if (isRecordingRef.current) return false
    if (mutedRef.current && !options.bypassMute) return false

    const cleaned = sanitizeSpeechText(rawText)
    if (!cleaned) return false

    // Prevent overlapping utterances.
    stop(false)

    const synth = window.speechSynthesis
    let currentVoices = voicesRef.current
    if (currentVoices.length === 0) {
      try {
        currentVoices = synth.getVoices()
        if (currentVoices.length > 0) {
          setVoices(currentVoices)
          voicesRef.current = currentVoices
        }
      } catch {
        // Ignore
      }
    }

    const locale = detectSpeechLocale(cleaned, options.preferredLanguage)
    const match = selectBestVoice(currentVoices, locale)
    if (match.matchKind === 'none') {
      setUnavailableLocale(locale)
      setStatusKind('voiceUnavailable')
      setSpeakingId(null)
      return false
    }

    const seq = seqRef.current
    setUnavailableLocale(null)

    const startUtterance = () => {
      if (seqRef.current !== seq) return
      if (isRecordingRef.current) return
      if (mutedRef.current && !options.bypassMute) return

      try {
        const utterance = new window.SpeechSynthesisUtterance(cleaned)
        utterance.lang = match.voice?.lang ?? locale
        if (match.voice) utterance.voice = match.voice
        utterance.rate = 0.98
        utterance.pitch = 1

        utterance.onstart = () => {
          if (seqRef.current !== seq) return
          setSpeakingId(options.id)
          setStatusKind('speaking')
        }

        utterance.onend = () => {
          if (seqRef.current !== seq) return
          setSpeakingId(null)
          setStatusKind('idle')
        }

        utterance.onerror = event => {
          if (seqRef.current !== seq) return
          setSpeakingId(null)
          if (event.error === 'canceled' || event.error === 'interrupted') {
            setStatusKind('idle')
          } else {
            setStatusKind('error')
          }
        }

        setSpeakingId(options.id)
        setStatusKind('speaking')
        synth.speak(utterance)
      } catch {
        if (seqRef.current !== seq) return
        setSpeakingId(null)
        setStatusKind('error')
      }
    }

    const delayMs = options.delayMs ?? 0
    if (delayMs > 0) {
      delayTimerRef.current = window.setTimeout(() => {
        delayTimerRef.current = null
        startUtterance()
      }, delayMs)
    } else {
      startUtterance()
    }
    return true
  }, [supported, stop])

  const toggleMute = useCallback(() => {
    setMuted(prev => {
      const next = !prev
      mutedRef.current = next
      writeTtsMuted(next)
      if (next) {
        stop(false)
      }
      return next
    })
  }, [stop])

  return {
    supported,
    muted,
    speakingId,
    statusKind,
    unavailableLocale,
    speak,
    stop,
    toggleMute,
    isVoiceAvailable,
  }
}
