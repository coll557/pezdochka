import {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import type {Session} from '@supabase/supabase-js'

import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'

import './style.css'

import {configured,db,explain,type Profile} from './supabase'
import {Logo,ThemeButton} from './ui'
import {Auth} from './Auth'
import {ProfileEditor} from './ProfileEditor'
import {Messenger} from './Messenger'

function Setup() {
  return (
    <main className="welcome">
      <section className="authCard stack">
        <Logo large/>

        <h2>Подключение NEXORA</h2>

        <p className="muted">
          Сервер Supabase ещё не подключён.
          Для работы приложения необходимо настроить базу данных.
        </p>

        <ol className="list-decimal pl-5 space-y-3 muted">
          <li>Создайте проект в Supabase.</li>
          <li>Выполните файл supabase/schema.sql.</li>
          <li>Настройте подтверждение почты через OTP.</li>
          <li>Добавьте переменные окружения:</li>
        </ol>

        <code>VITE_SUPABASE_URL</code>
        <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>

        <p className="muted">
          После настройки перезапустите сборку.
          Никогда не используйте секретный серверный ключ.
        </p>

        <a
          className="primary"
          href="https://supabase.com/dashboard"
          target="_blank"
          rel="noreferrer"
        >
          Открыть Supabase
        </a>
      </section>
    </main>
  )
}

function App() {
  const [session,setSession] = useState<Session | null>(null)
  const [checking,setChecking] = useState(true)

  const [profile,setProfile] =
    useState<Profile | null | undefined>(undefined)

  const [error,setError] = useState('')
  const [retry,setRetry] = useState(0)
  const [recovery,setRecovery] = useState(false)

  useEffect(() => {
    if (!db) return

    let alive = true

    const {data:{subscription}} = db.auth.onAuthStateChange(
      (event,next) => {
        if (!alive) return

        if (
          event === 'PASSWORD_RECOVERY' ||
          sessionStorage.getItem('nexora-recovery') === '1'
        ) {
          setRecovery(Boolean(next))
        }

        if (!next) {
          setProfile(undefined)
          setRecovery(false)
        }

        setSession(next)
        setChecking(false)
      }
    )

    void db.auth.getSession().then(({data,error}) => {
      if (!alive) return

      if (error) setError(explain(error))
      setSession(data.session)
      setChecking(false)
    })

    return () => {
      alive = false
      subscription.unsubscribe()
    }
  }, [])

  const userId = session?.user.id

  useEffect(() => {
    if (!userId || !db || recovery) return

    let alive = true

    setProfile(undefined)
    setError('')

    async function load() {
      const verified = await db!.auth.getUser()

      if (!alive) return

      if (verified.error || !verified.data.user) {
        if (
          verified.error?.status === 401 ||
          verified.error?.status === 403
        ) {
          await db!.auth.signOut({scope:'local'})
        } else {
          setError('Не удалось подтвердить сессию. Проверьте интернет.')
        }

        return
      }

      const {data,error} = await db!.from('profiles')
        .select('*')
        .eq('id',userId!)
        .maybeSingle()

      if (!alive) return

      if (error) setError(explain(error))
      else setProfile((data as Profile | null) || null)
    }

    void load()

    return () => {alive = false}
  }, [userId,retry,recovery])

  if (!configured) return <Setup/>

  if (checking) return (
    <main className="welcome">
      <div className="stack items-center">
        <Logo large/>
        <p className="muted">Проверяем авторизацию…</p>
      </div>
    </main>
  )

  if (!session || recovery) return (
    <Auth
      recovery={recovery}
      finishRecovery={() => setRecovery(false)}
    />
  )

  if (error) return (
    <main className="welcome">
      <section className="authCard stack">
        <Logo/>
        <h2>Не удалось загрузить аккаунт</h2>
        <p className="error">{error}</p>

        <button
          className="primary"
          onClick={() => {
            setError('')
            setRetry(n => n+1)
          }}
        >
          Повторить
        </button>

        <button
          className="secondary"
          onClick={() => db!.auth.signOut({scope:'local'})}
        >
          Выйти
        </button>
      </section>
    </main>
  )

  if (profile === undefined) return (
    <main className="welcome">
      <p className="muted">Загрузка профиля…</p>
    </main>
  )

  if (!profile || profile.id !== session.user.id) return (
    <main className="welcome">
      <div className="themeTop"><ThemeButton/></div>

      <section className="authCard stack">
        <Logo/>

        <ProfileEditor
          id={session.user.id}
          done={setProfile}
        />
      </section>
    </main>
  )

  return (
    <Messenger
      key={profile.id}
      me={profile}
      updateMe={setProfile}
    />
  )
}

createRoot(document.getElementById('root')!).render(<App/>)
