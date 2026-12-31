import { GoogleGenAI } from '@google/genai'
import { createClient } from '@supabase/supabase-js'
import type { Settings } from '../../config/env.js'

// Construct configured clients only. No provider calls or application authorization here.
export function createClients(config: Settings) {
  return {
    gemini: config.GEMINI_API_KEY
      ? new GoogleGenAI({ apiKey: config.GEMINI_API_KEY, apiVersion: 'v1beta' })
      : undefined,
    supabase: config.SUPABASE_URL && config.SUPABASE_ANON_KEY
      ? createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        })
      : undefined,
  }
}
