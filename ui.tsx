import {
  useEffect, useState, type ReactNode
} from 'react'

import {motion} from 'framer-motion'
import {Moon, Sun, X, Copy, Share2} from 'lucide-react'
import {QRCodeSVG} from 'qrcode.react'

import {db, type Profile, profileLink} from './supabase'

export function Logo({large = false}: {large?: boolean}) {
  return (
    <motion.div
      className={large ? 'logo large' : 'logo'}
      initial={{scale: .8, opacity: 0}}
      animate={{scale: 1, opacity: 1}}
      transition={{duration: .3}}
    >
      <svg viewBox="0 0 64 64" fill="none">
        <path
          d="M16 47V17L48 47V17"
          stroke="white"
          strokeWidth="7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M29 11H43"
          stroke="#d8ceff"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
    </motion.div>
  )
}

export function ThemeButton() {
  const [light, setLight] = useState(
    () => localStorage.getItem('nexora-theme') === 'light'
  )

  useEffect(() => {
    document.documentElement.dataset.theme =
      light ? 'light' : 'dark'

    localStorage.setItem(
      'nexora-theme',
      light ? 'light' : 'dark'
    )
  }, [light])

  return (
    <button
      className="icon"
      aria-label="Переключить тему"
      title="Переключить тему"
      onClick={() => setLight(v => !v)}
    >
      {light ? <Moon size={20}/> : <Sun size={20}/>}
    </button>
  )
}

export function Avatar({
  person, size = 44
}: {
  person: Profile
  size?: number
}) {
  const [url, setUrl] = useState('')

  useEffect(() => {
    let alive = true
    setUrl('')

    const path = person.avatar_path
    if (!path) return

    async function load() {
      const {data} = await db!.storage
        .from('avatars')
        .createSignedUrl(path!, 600)

      if (alive && data) setUrl(data.signedUrl)
    }

    void load()

    const timer = window.setInterval(load, 540000)

    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [person.avatar_path])

  return (
    <div
      className="avatar"
      style={{
        width: size,
        height: size,
        fontSize: size * .37
      }}
    >
      {url
        ? <img src={url} alt="" onError={() => setUrl('')}/>
        : person.first_name.slice(0, 1).toUpperCase()
      }
    </div>
  )
}

export function Modal({
  children, close
}: {
  children: ReactNode
  close: () => void
}) {
  return (
    <div className="overlay" onClick={close}>
      <motion.section
        className="modal"
        role="dialog"
        aria-modal="true"
        initial={{opacity: 0, y: 15}}
        animate={{opacity: 1, y: 0}}
        onClick={e => e.stopPropagation()}
      >
        <button
          className="icon close"
          onClick={close}
          aria-label="Закрыть"
        >
          <X size={20}/>
        </button>

        {children}
      </motion.section>
    </div>
  )
}

export function ShareProfile({person}: {person: Profile}) {
  const url = profileLink(person)
  const [notice, setNotice] = useState('')

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setNotice('Ссылка скопирована')
    } catch {
      setNotice('Скопируйте ссылку вручную из поля выше.')
    }
  }

  return (
    <div className="stack">
      <div className="qr">
        <QRCodeSVG value={url} size={150}/>
      </div>

      <input
        readOnly
        value={url}
        onFocus={e => e.target.select()}
      />

      <button className="secondary" onClick={copy}>
        <Copy size={17}/> Скопировать ссылку
      </button>

      {typeof navigator.share === 'function' &&
        <button
          className="primary"
          onClick={() => {
            navigator.share({
              title: 'NEXORA',
              text: 'Давай общаться в NEXORA!',
              url
            }).catch(() => {})
          }}
        >
          <Share2 size={18}/> Поделиться
        </button>
      }

      {notice && <p className="muted">{notice}</p>}
    </div>
  )
}
