import {
  useCallback, useEffect, useRef, useState
} from 'react'

import {
  MessageCircle, Search, Settings, LogOut,
  UserRoundPlus, Share2, X, ShieldBan,
  MessagesSquare, Pencil, RefreshCw
} from 'lucide-react'

import {
  db, explain, fullName, fromInbox,
  type Inbox, type Profile, type Message
} from './supabase'

import {
  Avatar, Logo, ThemeButton, Modal, ShareProfile
} from './ui'

import {ProfileEditor} from './ProfileEditor'
import {Conversation} from './Conversation'

type Active = {
  id: string
  person: Profile
}

function normalizeQuery(value: string) {
  let result = value.trim()

  try {
    const url = new URL(result)
    const match = url.pathname.match(/^\/u\/([a-z0-9_]+)\/?$/i)
    if (match) result = match[1]
  } catch {
    // Обычное имя или username.
  }

  return result.replace(/^@/, '')
}

export function Messenger({
  me, updateMe
}: {
  me: Profile
  updateMe: (p: Profile) => void
}) {
  const [inbox,setInbox] = useState<Inbox[]>([])
  const [loading,setLoading] = useState(true)
  const [active,setActive] = useState<Active | null>(null)

  const [query,setQuery] = useState('')
  const [results,setResults] = useState<Profile[]>([])
  const [searching,setSearching] = useState(false)
  const [page,setPage] = useState(0)

  const [profile,setProfile] = useState<Profile | null>(null)
  const [edit,setEdit] = useState(false)
  const [share,setShare] = useState(false)

  const [blocks,setBlocks] = useState<string[]>([])
  const [showBlocks,setShowBlocks] = useState(false)

  const [error,setError] = useState('')
  const [revision,setRevision] = useState(0)

  const [connected,setConnected] = useState(false)
  const [offline,setOffline] = useState(!navigator.onLine)

  const searchRef = useRef<HTMLInputElement>(null)
  const request = useRef(0)

  const loadInbox = useCallback(async () => {
    const number = ++request.current

    const {data,error} = await db!.rpc('get_inbox')

    if (number !== request.current) return

    if (error) setError(explain(error))
    else setInbox((data || []) as Inbox[])

    setLoading(false)
  }, [])

  const refresh = useCallback(() => {
    void loadInbox()
    setRevision(v => v + 1)
  }, [loadInbox])

  useEffect(() => {
    let alive = true

    const match = location.pathname.match(
      /^\/u\/([a-z0-9_]{3,24})\/?$/i
    )

    if (match) {
      void db!.from('profiles')
        .select('*')
        .eq('username',match[1].toLowerCase())
        .maybeSingle()
        .then(({data,error}) => {
          if (!alive) return

          if (error) setError(explain(error))
          else if (data) setProfile(data as Profile)
          else setError('Профиль не найден или недоступен.')

          history.replaceState({}, '', '/')
        })
    }

    return () => {alive = false}
  }, [])

  useEffect(() => {
    void loadInbox()

    const channel = db!
      .channel(`nexora:${me.id}:${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        {
          event:'INSERT',
          schema:'public',
          table:'messages'
        },
        payload => {
          const m = payload.new as Message

          if (m.sender_id !== me.id) {
            void db!.rpc('ack_messages',{
              message_ids:[m.id],
              mark_read:false
            })
          }

          refresh()
        }
      )
      .on(
        'postgres_changes',
        {
          event:'UPDATE',
          schema:'public',
          table:'messages'
        },
        () => refresh()
      )
      .subscribe(status => {
        setConnected(status === 'SUBSCRIBED')

        if (status === 'SUBSCRIBED') refresh()
      })

    const online = () => {
      setOffline(false)
      refresh()
    }

    const offlineHandler = () => {
      setOffline(true)
      setConnected(false)
    }

    const resume = () => {
      if (document.visibilityState === 'visible') refresh()
    }

    window.addEventListener('online',online)
    window.addEventListener('offline',offlineHandler)
    document.addEventListener('visibilitychange',resume)

    const timer = window.setInterval(() => {
      if (
        navigator.onLine &&
        document.visibilityState === 'visible'
      ) refresh()
    }, 30000)

    return () => {
      clearInterval(timer)
      window.removeEventListener('online',online)
      window.removeEventListener('offline',offlineHandler)
      document.removeEventListener('visibilitychange',resume)
      void db!.removeChannel(channel)
    }
  }, [me.id,loadInbox,refresh])

  useEffect(() => {
    const clean = normalizeQuery(query)

    if (!clean) {
      setResults([])
      setSearching(false)
      return
    }

    setSearching(true)

    const controller = new AbortController()
    let alive = true

    const timer = setTimeout(async () => {
      try {
        const {data,error} = await db!
          .rpc('search_profiles',{
            query_text: clean,
            page_number: page
          })
          .abortSignal(controller.signal)

        if (!alive) return

        if (error) setError(explain(error))
        else setResults((data || []) as Profile[])
      } finally {
        if (alive) setSearching(false)
      }
    }, 320)

    return () => {
      alive = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [query,page])

  async function open(person: Profile) {
    const {data,error} = await db!.rpc('open_direct_chat',{
      other_user: person.id
    })

    if (error) {
      setError(explain(error))
      return
    }

    setActive({id:data as string,person})
    setProfile(null)
    setQuery('')
  }

  async function block(person: Profile) {
    if (!confirm(`Заблокировать @${person.username}?`)) return

    const {error} = await db!.from('blocked_users').insert({
      owner_id:me.id,
      blocked_id:person.id
    })

    if (error) {
      setError(explain(error))
      return
    }

    setProfile(null)
    setQuery('')
    setActive(null)
    refresh()
  }

  async function loadBlocks() {
    const {data,error} = await db!.from('blocked_users')
      .select('blocked_id')
      .eq('owner_id',me.id)

    if (error) {
      setError(explain(error))
      return
    }

    setBlocks((data || []).map(row => row.blocked_id))
    setShowBlocks(true)
  }

  async function unblock(id:string) {
    const {error} = await db!.from('blocked_users')
      .delete()
      .eq('owner_id',me.id)
      .eq('blocked_id',id)

    if (error) setError(explain(error))
    else {
      setBlocks(old => old.filter(v => v !== id))
      refresh()
    }
  }

  async function logout() {
    const {error} = await db!.auth.signOut({scope:'local'})

    if (error) setError(explain(error))
  }

  function focusSearch() {
    setActive(null)
    setTimeout(() => searchRef.current?.focus(),50)
  }

  return (
    <main className={`workspace ${active ? 'opened' : ''}`}>
      <nav className="rail">
        <Logo/>

        <button
          className="icon selected"
          title="Сообщения"
          onClick={() => {
            setQuery('')
            setActive(null)
          }}
        >
          <MessageCircle size={23}/>
        </button>

        <button
          className="icon"
          title="Найти пользователя"
          onClick={focusSearch}
        >
          <UserRoundPlus size={22}/>
        </button>

        <button
          className="icon"
          title="Пригласить друга"
          onClick={() => setShare(true)}
        >
          <Share2 size={21}/>
        </button>

        <div className="railBottom">
          <ThemeButton/>

          <button
            className="icon"
            title="Настройки"
            onClick={() => setProfile(me)}
          >
            <Settings size={22}/>
          </button>

          <button
            title="Мой профиль"
            onClick={() => setProfile(me)}
          >
            <Avatar person={me} size={38}/>
          </button>
        </div>
      </nav>

      <aside className="sidebar">
        <header className="sideHeader">
          <div>
            <small className="wordmark">NEXORA</small>
            <h2>Сообщения</h2>
          </div>

          <button
            className="icon selected"
            title="Начать диалог"
            onClick={focusSearch}
          >
            <Pencil size={19}/>
          </button>
        </header>

        <div className="searchBox">
          <Search size={19}/>

          <input
            ref={searchRef}
            value={query}
            placeholder="Поиск по имени или @username"
            maxLength={180}
            onChange={e => {
              setPage(0)
              setQuery(e.target.value)
            }}
          />

          {query &&
            <button
              className="icon"
              aria-label="Очистить поиск"
              onClick={() => setQuery('')}
            >
              <X size={17}/>
            </button>
          }
        </div>

        {offline
          ? <div className="network">Нет подключения к интернету</div>
          : !connected &&
            <div className="network">
              Подключение к Realtime…
            </div>
        }

        <div className="inbox">
          {normalizeQuery(query) ? <>
            {searching
              ? <p className="emptyNote">Поиск пользователей…</p>
              : <>
                {results.map(p =>
                  <button
                    key={p.id}
                    className="chatItem"
                    onClick={() => setProfile(p)}
                  >
                    <Avatar person={p}/>

                    <div className="chatText">
                      <strong>{fullName(p)}</strong>
                      <small>@{p.username}</small>
                      {p.bio && <small>{p.bio}</small>}
                    </div>
                  </button>
                )}

                {!results.length &&
                  <p className="emptyNote">
                    Пользователь не найден.
                    Проверьте правильность введённого username.
                  </p>
                }

                <div className="flex justify-center gap-4 p-3">
                  {page > 0 &&
                    <button
                      className="link"
                      onClick={() => setPage(p => p-1)}
                    >
                      Назад
                    </button>
                  }

                  {results.length === 20 &&
                    <button
                      className="link"
                      onClick={() => setPage(p => p+1)}
                    >
                      Далее
                    </button>
                  }
                </div>
              </>
            }
          </> : loading
            ? <p className="emptyNote">Загрузка диалогов…</p>
            : inbox.length ? inbox.map(row => {
              const p = fromInbox(row)

              return (
                <button
                  key={row.chat_id}
                  className={
                    'chatItem ' +
                    (active?.id === row.chat_id ? 'current' : '')
                  }
                  onClick={() =>
                    setActive({id:row.chat_id,person:p})
                  }
                >
                  <Avatar person={p} size={48}/>

                  <div className="chatText">
                    <strong>{fullName(p)}</strong>
                    <small>{row.last_body}</small>
                  </div>

                  <div className="chatExtra">
                    <small>
                      {new Date(row.last_time).toLocaleTimeString(
                        'ru-RU',
                        {hour:'2-digit',minute:'2-digit'}
                      )}
                    </small>

                    {Number(row.unread) > 0 &&
                      <b>{row.unread}</b>
                    }
                  </div>
                </button>
              )
            }) : (
              <div className="emptyState">
                <div className="illustration">
                  <MessagesSquare size={34}/>
                </div>

                <h3>Здесь пока нет чатов</h3>

                <p className="muted">
                  Найдите друзей по имени пользователя
                  или пригласите их в NEXORA.
                </p>

                <button className="primary" onClick={focusSearch}>
                  <Search size={17}/> Найти пользователя
                </button>

                <button
                  className="secondary"
                  onClick={() => setShare(true)}
                >
                  <Share2 size={17}/> Пригласить друга
                </button>
              </div>
            )
          }
        </div>
      </aside>

      <div className="mainPanel">
        {active
          ? <Conversation
              key={active.id}
              me={me}
              person={active.person}
              chatId={active.id}
              back={() => setActive(null)}
              showProfile={() => setProfile(active.person)}
              revision={revision}
              changed={refresh}
            />
          : <div className="mainEmpty">
              <Logo large/>

              <h2>Добро пожаловать в NEXORA</h2>

              <p className="muted">
                Выберите чат или начните новый диалог.
              </p>

              <button className="primary" onClick={focusSearch}>
                <Pencil size={18}/> Новый диалог
              </button>
            </div>
        }
      </div>

      {error &&
        <div className="toast" role="alert">
          <span>{error}</span>

          <button
            className="icon"
            title="Повторить загрузку"
            onClick={() => {
              setError('')
              refresh()
            }}
          >
            <RefreshCw size={17}/>
          </button>

          <button
            className="icon"
            title="Закрыть"
            onClick={() => setError('')}
          >
            <X size={17}/>
          </button>
        </div>
      }

      {profile &&
        <Modal close={() => setProfile(null)}>
          <div className="stack items-center text-center">
            <Avatar person={profile} size={96}/>

            <h2>{fullName(profile)}</h2>

            <p className="accent">@{profile.username}</p>

            {profile.bio &&
              <p className="muted whitespace-pre-wrap">
                {profile.bio}
              </p>
            }

            {profile.id === me.id ? <>
              <button
                className="primary"
                onClick={() => {
                  setProfile(null)
                  setEdit(true)
                }}
              >
                <Pencil size={17}/> Изменить профиль
              </button>

              <button
                className="secondary"
                onClick={() => {
                  setProfile(null)
                  setShare(true)
                }}
              >
                <Share2 size={17}/> Поделиться профилем
              </button>

              <button
                className="secondary"
                onClick={() => {
                  setProfile(null)
                  void loadBlocks()
                }}
              >
                <ShieldBan size={17}/> Заблокированные
              </button>

              <button className="danger" onClick={logout}>
                <LogOut size={17}/> Выйти из аккаунта
              </button>
            </> : <>
              <button
                className="primary"
                onClick={() => open(profile)}
              >
                <MessageCircle size={18}/> Написать
              </button>

              <button
                className="danger"
                onClick={() => block(profile)}
              >
                <ShieldBan size={17}/> Заблокировать
              </button>
            </>}
          </div>
        </Modal>
      }

      {edit &&
        <Modal close={() => setEdit(false)}>
          <ProfileEditor
            id={me.id}
            current={me}
            done={p => {
              updateMe(p)
              setEdit(false)
            }}
          />
        </Modal>
      }

      {share &&
        <Modal close={() => setShare(false)}>
          <h2 className="mb-5">Пригласить друга</h2>
          <ShareProfile person={me}/>
        </Modal>
      }

      {showBlocks &&
        <Modal close={() => setShowBlocks(false)}>
          <div className="stack">
            <h2>Заблокированные</h2>

            {!blocks.length &&
              <p className="muted">
                Вы никого не заблокировали.
              </p>
            }

            {blocks.map(id =>
              <div key={id} className="stack">
                <small className="muted break-all">{id}</small>

                <button
                  className="secondary"
                  onClick={() => unblock(id)}
                >
                  Разблокировать
                </button>
              </div>
            )}
          </div>
        </Modal>
      }
    </main>
  )
}
