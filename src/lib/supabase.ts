import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()

function isValidHttpUrl(value: string | undefined): value is string {
  if (!value) return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function getConfigError(): string | null {
  const missing: string[] = []
  if (!supabaseUrl) missing.push('VITE_SUPABASE_URL')
  if (!supabaseAnonKey) missing.push('VITE_SUPABASE_ANON_KEY')

  if (missing.length > 0) {
    return `Variáveis de ambiente ausentes no arquivo .env.local: ${missing.join(', ')}.`
  }

  if (!isValidHttpUrl(supabaseUrl)) {
    return 'VITE_SUPABASE_URL precisa ser uma URL HTTP ou HTTPS válida (ex.: https://seu-projeto.supabase.co).'
  }

  return null
}

export const supabaseConfigError = getConfigError()
export const isSupabaseConfigured = supabaseConfigError === null

export const supabase: SupabaseClient | null =
  isValidHttpUrl(supabaseUrl) && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null
