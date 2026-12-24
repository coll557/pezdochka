import {createClient} from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()

const key = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY
)?.trim()

function validPublicKey(value: string | undefined) {
  if (!value) return false
  if (value.startsWith('sb_publishable_')) return true
  if (value.startsWith('sb_secret_')) return false

  try {
    const payload = value.split('.')[1]
      .replace(/-/g, '+')
      .replace(/_/g, '/')

    return JSON.parse(atob(payload)).role === 'anon'
  } catch {
    return false
  }
}

function validUrl(value: string | undefined) {
  try {
    const parsed = new URL(value || '')
    return parsed.protocol === 'https:' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
  } catch {
    return false
  }
}

export const configured =
  validUrl(url) && validPublicKey(key)

export const db = configured
  ? createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    })
  : null

export function explain(error: unknown): string {
  const obj = error as {
    message?: string
    code?: string
  }

  const text = String(obj?.message || '').toLowerCase()

  if (!navigator.onLine)
    return 'Нет подключения к интернету.'

  if (obj?.code === '23505')
    return 'Это имя пользователя уже занято.'

  if (text.includes('invalid login'))
    return 'Неверная электронная почта или пароль.'

  if (text.includes('email not confirmed'))
    return 'Сначала подтвердите электронную почту.'

  if (text.includes('already registered'))
    return 'Аккаунт с этой почтой уже существует.'

  if (
    text.includes('expired') ||
    text.includes('invalid token') ||
    text.includes('otp')
  ) return 'Код недействителен или истёк. Запросите новый.'

  if (
    text.includes('rate_limit') ||
    text.includes('rate limit') ||
    text.includes('seconds') ||
    text.includes('too many')
  ) return 'Слишком много запросов. Попробуйте немного позже.'

  if (text.includes('blocked'))
    return 'Отправка сообщений этому пользователю недоступна.'

  if (
    text.includes('access_denied') ||
    obj?.code === '42501'
  ) return 'Недостаточно прав для выполнения действия.'

  if (text.includes('password'))
    return 'Проверьте пароль. Используйте не менее 8 символов.'

  if (text.includes('invalid_message'))
    return 'Сообщение должно содержать от 1 до 4000 символов.'

  if (text.includes('fetch') || text.includes('network'))
    return 'Не удалось связаться с сервером.'

  return 'Не удалось выполнить действие. Попробуйте ещё раз.'
}

export type Profile = {
  id: string
  username: string
  first_name: string
  last_name: string
  bio: string
  avatar_path: string | null
}

export type Inbox = Omit<Profile, 'id'> & {
  chat_id: string
  other_id: string
  last_body: string
  last_time: string
  last_seq: number
  unread: number
}

export type Message = {
  id: string
  seq: number
  chat_id: string
  sender_id: string
  client_message_id: string
  body: string
  created_at: string
  edited_at: string | null
  deleted_at: string | null
  delivered_at: string | null
  read_at: string | null
}

export const fullName = (p: Profile) =>
  [p.first_name, p.last_name].filter(Boolean).join(' ')

export const profileLink = (p: Profile) =>
  `${window.location.origin}/u/${p.username}`

export function fromInbox(p: Inbox): Profile {
  return {
    id: p.other_id,
    first_name: p.first_name,
    last_name: p.last_name,
    username: p.username,
    bio: p.bio,
    avatar_path: p.avatar_path
  }
}
