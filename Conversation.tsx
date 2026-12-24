import {
  useCallback, useEffect, useRef, useState
} from 'react'

import {
  ArrowLeft, Send, Check, CheckCheck,
  Clock3, RefreshCw, Pencil, Trash2,
  Copy, Search, X
} from 'lucide-react'

import {
  db, explain, fullName,
  type Message, type Profile
} from './supabase'

import {Avatar} from './ui'

type Pending = {
  clientId: string
  body: string
  failed: boolean
}

export function Conversation({
  me, person, chatId, back, showProfile,
  revision, changed
}: {
  me: Profile
  person: Profile
  chatId: string
  back: () => void
  showProfile: () => void
  revision: number
  changed: () => void
}) {
  const [messages, setMessages] = useState<Message[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)

  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [find, setFind] = useState(false)
  const [term, setTerm] = useState('')

  const list = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const scrollDown = useRef(true)
  const olderBusy = useRef(false)

  const merge = useCallback((rows: Message[]) => {
    setMessages(previous => {
      const map = new Map(previous.map(m => [m.id,m]))

      for (const m of rows) {
        const old = map.get(m.id)

        if (old?.deleted_at && !m.deleted_at) continue

        map.set(m.id,{
          ...m,
          read_at: m.read_at || old?.read_at || null,
          delivered_at:
            m.delivered_at || old?.delivered_at || null
        })
      }

      return [...map.values()].sort((a,b) => a.seq - b.seq)
    })

    setPending(previous => previous.filter(
      p => !rows.some(m => m.client_message_id === p.clientId)
    ))
  }, [])

  useEffect(() => {
    let alive = true

    async function refresh() {
      const {data,error} = await db!
        .from('messages')
        .select('*')
        .eq('chat_id', chatId)
        .order('seq',{ascending:false})
        .limit(60)

      if (!alive) return

      if (error) {
        setError(explain(error))
      } else {
        const rows = (data || []) as Message[]
        merge(rows)

        if (loading) setMore(rows.length === 60)
      }

      setLoading(false)
    }

    void refresh()
    return () => {alive = false}

  }, [chatId, revision, merge, loading])

  useEffect(() => {
    if (scrollDown.current) {
      end.current?.scrollIntoView({block: 'end'})
    }
  }, [messages, pending])

  useEffect(() => {
    const received = messages.filter(m =>
      m.sender_id !== me.id &&
      !m.delivered_at &&
      !m.deleted_at
    ).slice(0, 200)

    if (!received.length) return

    void db!.rpc('ack_messages',{
      message_ids: received.map(m => m.id),
      mark_read: false
    })

  }, [messages, me.id])

  useEffect(() => {
    if (!list.current) return

    let queue = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined

    function submitReads() {
      if (
        document.visibilityState !== 'visible' ||
        !document.hasFocus()
      ) return

      const ids = [...queue].slice(0,200)
      if (!ids.length) return

      queue = new Set()

      void db!.rpc('ack_messages',{
        message_ids: ids,
        mark_read: true
      }).then(({error}) => {
        if (!error) changed()
      })
    }

    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.readId
        if (!id) continue

        if (entry.isIntersecting) queue.add(id)
        else queue.delete(id)
      }

      clearTimeout(timer)
      timer = setTimeout(submitReads, 150)
    }, {root: list.current, threshold: 0.1})

    list.current.querySelectorAll('[data-read-id]')
      .forEach(el => observer.observe(el))

    window.addEventListener('focus',submitReads)
    document.addEventListener('visibilitychange',submitReads)

    return () => {
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('focus',submitReads)
      document.removeEventListener('visibilitychange',submitReads)
    }
  }, [messages, me.id, term, changed])

  async function older() {
    if (olderBusy.current || !messages.length) return

    olderBusy.current = true

    const node = list.current
    const height = node?.scrollHeight || 0

    const {data,error} = await db!
      .from('messages')
      .select('*')
      .eq('chat_id',chatId)
      .lt('seq',messages[0].seq)
      .order('seq',{ascending:false})
      .limit(60)

    if (error) setError(explain(error))
    else {
      const rows = (data || []) as Message[]
      scrollDown.current = false
      merge(rows)
      setMore(rows.length === 60)

      requestAnimationFrame(() => {
        if (node) node.scrollTop += node.scrollHeight - height
      })
    }

    olderBusy.current = false
  }

  async function send(item?: Pending) {
    const body = item?.body || text.trim()
    if (!body) return

    const clientId = item?.clientId || crypto.randomUUID()

    setError('')
    scrollDown.current = true

    if (!item) setText('')

    setPending(old => [
      ...old.filter(p => p.clientId !== clientId),
      {clientId,body,failed:false}
    ])

    try {
      const {data,error} = await db!.rpc('send_message',{
        target_chat: chatId,
        message_body: body,
        client_id: clientId
      })

      if (error) throw error

      const saved = Array.isArray(data) ? data[0] : data

      if (!saved?.id) throw new Error('missing_message')

      merge([saved as Message])
      changed()

    } catch (e) {
      setError(explain(e))

      setPending(old => old.map(p =>
        p.clientId === clientId ? {...p,failed:true} : p
      ))
    }
  }

  async function edit(m: Message) {
    const next = window.prompt('Редактировать сообщение', m.body)

    if (!next?.trim() || next === m.body) return

    const {error} = await db!.rpc('edit_message',{
      target_message: m.id,
      new_body: next.trim()
    })

    if (error) setError(explain(error))
    else {
      setMessages(old => old.map(row =>
        row.id === m.id ? {...row, body: next.trim()} : row
      ))
      changed()
    }
  }

  async function remove(m: Message) {
    if (!confirm('Удалить сообщение у всех?')) return

    const {error} = await db!.rpc('delete_message',{
      target_message: m.id
    })

    if (error) setError(explain(error))
    else {
      setMessages(old => old.map(row =>
        row.id === m.id
          ? {...row, body:'', deleted_at:new Date().toISOString()}
          : row
      ))
      changed()
    }
  }

  const visible = messages.filter(m =>
    !term || m.body.toLowerCase().includes(term.toLowerCase())
  )

  return (
    <section className="conversation">
      <header className="chatHeader">
        <button
          className="icon mobileBack"
          aria-label="Назад"
          onClick={back}
        >
          <ArrowLeft size={21}/>
        </button>

        <button className="personHeader" onClick={showProfile}>
          <Avatar person={person} size={42}/>

          <div>
            <strong>{fullName(person)}</strong>
            <small>@{person.username}</small>
          </div>
        </button>

        <button
          className="icon"
          title="Поиск в загруженной истории"
          onClick={() => {
            setFind(v => !v)
            setTerm('')
          }}
        >
          {find ? <X size={20}/> : <Search size={20}/>}
        </button>
      </header>

      {find &&
        <div className="chatSearch">
          <input
            autoFocus
            value={term}
            placeholder="Поиск в загруженной истории"
            onChange={e => setTerm(e.target.value)}
          />
        </div>
      }

      <div
        className="messageList"
        ref={list}
        onScroll={e => {
          const el = e.currentTarget

          scrollDown.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 100
        }}
      >
        {more &&
          <button className="link mx-auto block" onClick={older}>
            Загрузить предыдущие сообщения
          </button>
        }

        {loading &&
          <p className="text-center muted">Загрузка истории…</p>
        }

        {!loading && !visible.length && !pending.length &&
          <div className="chatEmpty">
            {term
              ? 'Ничего не найдено'
              : 'Сообщений пока нет. Начните разговор!'
            }
          </div>
        }

        {visible.map(m => {
          const own = m.sender_id === me.id

          return (
            <div
              key={m.id}
              className={`messageRow ${own ? 'own' : ''}`}
              data-read-id={
                !own && !m.read_at && !m.deleted_at
                  ? m.id
                  : undefined
              }
            >
              <div className="bubble">
                <p className={m.deleted_at ? 'deleted' : ''}>
                  {m.deleted_at ? 'Сообщение удалено' : m.body}
                </p>

                <div className="messageMeta">
                  {m.edited_at && !m.deleted_at && 'изменено'}
                  {' '}

                  {new Date(m.created_at)
                    .toLocaleString('ru-RU',{
                      day:'2-digit',
                      month:'2-digit',
                      hour:'2-digit',
                      minute:'2-digit'
                    })
                  }

                  {own && !m.deleted_at && (
                    m.read_at
                      ? <CheckCheck size={16} color="#75f4c5"/>
                      : m.delivered_at
                        ? <CheckCheck size={16}/>
                        : <Check size={16}/>
                  )}
                </div>

                {!m.deleted_at &&
                  <div className="messageTools">
                    <button
                      title="Копировать"
                      onClick={() =>
                        navigator.clipboard.writeText(m.body)
                          .catch(() => setError(
                            'Не удалось скопировать сообщение.'
                          ))
                      }
                    >
                      <Copy size={14}/>
                    </button>

                    {own && <>
                      <button
                        title="Редактировать"
                        onClick={() => edit(m)}
                      >
                        <Pencil size={14}/>
                      </button>

                      <button
                        title="Удалить у всех"
                        onClick={() => remove(m)}
                      >
                        <Trash2 size={14}/>
                      </button>
                    </>}
                  </div>
                }
              </div>
            </div>
          )
        })}

        {pending.map(p =>
          <div key={p.clientId} className="messageRow own">
            <div className="bubble">
              <p>{p.body}</p>

              <div className="messageMeta">
                {p.failed
                  ? <button
                      className="retry"
                      onClick={() => send(p)}
                    >
                      <RefreshCw size={15}/> Повторить
                    </button>
                  : <Clock3 size={15}/>
                }
              </div>
            </div>
          </div>
        )}

        <div ref={end}/>
      </div>

      {error && <div className="error chatError">{error}</div>}

      <footer className="composer">
        <textarea
          value={text}
          rows={1}
          maxLength={4000}
          placeholder="Напишите сообщение…"
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              window.matchMedia('(pointer:fine)').matches
            ) {
              e.preventDefault()
              void send()
            }
          }}
        />

        <button
          className="sendButton"
          aria-label="Отправить сообщение"
          disabled={!text.trim()}
          onClick={() => send()}
        >
          <Send size={20}/>
        </button>
      </footer>
    </section>
  )
}
