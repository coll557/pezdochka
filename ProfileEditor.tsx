import {
  useEffect, useState, type FormEvent
} from 'react'

import {Camera, CheckCircle2} from 'lucide-react'
import {motion} from 'framer-motion'

import {db, explain, type Profile} from './supabase'
import {Avatar} from './ui'

export function ProfileEditor({
  id, current, done
}: {
  id: string
  current?: Profile
  done: (p: Profile) => void
}) {
  const [name, setName] = useState(current?.first_name || '')
  const [last, setLast] = useState(current?.last_name || '')
  const [username, setUsername] =
    useState(current?.username || '')

  const [bio, setBio] = useState(current?.bio || '')
  const [file, setFile] = useState<File | null>(null)
  const [removePhoto, setRemovePhoto] = useState(false)

  const [available, setAvailable] =
    useState<boolean | null>(null)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [completed, setCompleted] = useState<Profile | null>(null)

  const valid = /^[a-z0-9_]{3,24}$/.test(username)

  useEffect(() => {
    setAvailable(null)
    if (!valid) return

    let active = true

    const timer = setTimeout(async () => {
      const {data, error} = await db!.rpc(
        'username_available',
        {candidate: username}
      )

      if (!active) return

      if (error) setError(explain(error))
      else setAvailable(Boolean(data))
    }, 350)

    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [username, valid])

  async function submit(e: FormEvent) {
    e.preventDefault()

    if (busy || !available || !name.trim()) return

    setBusy(true)
    setError('')

    let uploaded: string | null = null

    try {
      let path = removePhoto
        ? null
        : current?.avatar_path || null

      if (file) {
        const types: Record<string,string> = {
          'image/jpeg': 'jpg',
          'image/png': 'png',
          'image/webp': 'webp'
        }

        if (!types[file.type] || file.size > 5242880) {
          setError('Выберите JPG, PNG или WEBP размером до 5 МБ.')
          return
        }

        path = `${id}/${crypto.randomUUID()}.${types[file.type]}`

        const {error} = await db!.storage
          .from('avatars')
          .upload(path, file, {
            upsert: false,
            contentType: file.type
          })

        if (error) throw error
        uploaded = path
      }

      const profile: Profile = {
        id,
        username,
        first_name: name.trim(),
        last_name: last.trim(),
        bio: bio.trim(),
        avatar_path: path
      }

      const {id: _id, ...changes} = profile

      const query = current
        ? db!.from('profiles')
            .update(changes)
            .eq('id', id)
        : db!.from('profiles')
            .insert(profile)

      const {data, error} = await query.select().single()

      if (error) throw error

      uploaded = null

      if (
        current?.avatar_path &&
        current.avatar_path !== path
      ) {
        await db!.storage
          .from('avatars')
          .remove([current.avatar_path])
      }

      if (current) done(data as Profile)
      else setCompleted(data as Profile)

    } catch (e) {
      if (uploaded) {
        await db!.storage
          .from('avatars')
          .remove([uploaded])
      }

      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }

  if (completed) return (
    <motion.div
      className="stack text-center items-center"
      initial={{opacity: 0, scale: .9}}
      animate={{opacity: 1, scale: 1}}
    >
      <CheckCircle2 size={68} color="#22c55e"/>
      <h2>
        Добро пожаловать в NEXORA, {completed.first_name}!
      </h2>
      <button className="primary" onClick={() => done(completed)}>
        Открыть мессенджер
      </button>
    </motion.div>
  )

  return (
    <form className="stack" onSubmit={submit}>
      <h2>{current ? 'Мой профиль' : 'Создание профиля'}</h2>

      {current && !removePhoto &&
        <Avatar person={current} size={78}/>
      }

      <label className="secondary cursor-pointer">
        <Camera size={18}/>
        {file ? file.name : 'Выбрать фотографию'}

        <input
          hidden
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={e => {
            setFile(e.target.files?.[0] || null)
            setRemovePhoto(false)
          }}
        />
      </label>

      {(current?.avatar_path || file) && !removePhoto &&
        <button
          type="button"
          className="link"
          onClick={() => {
            setFile(null)
            setRemovePhoto(true)
          }}
        >
          Удалить фотографию
        </button>
      }

      <label>
        Имя
        <input
          required
          maxLength={50}
          value={name}
          onChange={e => setName(e.target.value)}
        />
      </label>

      <label>
        Фамилия
        <input
          maxLength={50}
          value={last}
          onChange={e => setLast(e.target.value)}
          placeholder="Необязательно"
        />
      </label>

      <label>
        Имя пользователя

        <div className="usernameField">
          <span>@</span>

          <input
            required
            maxLength={24}
            value={username}
            autoCapitalize="none"
            onChange={e => {
              setAvailable(null)

              setUsername(
                e.target.value
                  .toLowerCase()
                  .replace(/^@/, '')
              )
            }}
            placeholder="username"
          />
        </div>
      </label>

      {!valid
        ? <small className="muted">
            3–24 символа: латинские буквы, цифры и _
          </small>
        : available === null
          ? <small className="muted">Проверяем доступность…</small>
          : available
            ? <small className="success">@{username} доступен</small>
            : <small className="error">@{username} уже занят</small>
      }

      <label>
        О себе
        <textarea
          value={bio}
          maxLength={300}
          onChange={e => setBio(e.target.value)}
          placeholder="Расскажите немного о себе"
        />
      </label>

      {error && <p className="error">{error}</p>}

      <button
        className="primary"
        disabled={busy || !available || !name.trim()}
      >
        {busy
          ? 'Сохранение…'
          : current ? 'Сохранить' : 'Завершить регистрацию'
        }
      </button>

      {!current &&
        <button
          className="link"
          type="button"
          onClick={() => db!.auth.signOut({scope: 'local'})}
        >
          Выйти
        </button>
      }
    </form>
  )
}
