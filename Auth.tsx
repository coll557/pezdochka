import {useEffect, useState, type FormEvent} from 'react'
import {motion} from 'framer-motion'

import {
  ArrowLeft, ArrowRight, Eye, EyeOff, Mail, ShieldCheck
} from 'lucide-react'

import {db, explain} from './supabase'
import {Logo, ThemeButton} from './ui'

type Step =
  'welcome' | 'signup' | 'login' |
  'verify' | 'forgot' | 'recovery' | 'newpass'

export function Auth({
  recovery = false,
  finishRecovery
}: {
  recovery?: boolean
  finishRecovery: () => void
}) {
  const storedEmail = sessionStorage.getItem('nexora-email')

  const [step, setStep] = useState<Step>(
    recovery
      ? 'newpass'
      : storedEmail ? 'verify' : 'welcome'
  )

  const [email, setEmail] = useState(storedEmail || '')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [token, setToken] = useState('')
  const [show, setShow] = useState(false)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    if (seconds <= 0) return

    const timer = setTimeout(
      () => setSeconds(v => v - 1),
      1000
    )

    return () => clearTimeout(timer)
  }, [seconds])

  function go(next: Step) {
    setError('')
    setInfo('')
    setToken('')
    setPassword('')
    setRepeat('')
    setStep(next)

    if (next !== 'verify')
      sessionStorage.removeItem('nexora-email')
  }

  async function resend() {
    if (busy || seconds > 0) return

    setBusy(true)
    setError('')

    try {
      const result = step === 'recovery'
        ? await db!.auth.resetPasswordForEmail(email.trim())
        : await db!.auth.resend({
            type: 'signup',
            email: email.trim()
          })

      if (result.error) throw result.error

      setInfo('Запрос отправлен. Проверьте почту и папку «Спам».')
      setSeconds(60)
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return

    setBusy(true)
    setError('')
    setInfo('')

    try {
      const cleanEmail = email.trim().toLowerCase()

      if (step === 'signup' || step === 'newpass') {
        if (password.length < 8) {
          setError('Пароль должен содержать не менее 8 символов.')
          return
        }

        if (password !== repeat) {
          setError('Пароли не совпадают.')
          return
        }
      }

      if (step === 'signup') {
        if (!agree) {
          setError('Подтвердите согласие с условиями.')
          return
        }

        const {data, error} = await db!.auth.signUp({
          email: cleanEmail,
          password
        })

        if (error) throw error

        if (!data.session) {
          sessionStorage.setItem('nexora-email', cleanEmail)

          setEmail(cleanEmail)
          setPassword('')
          setRepeat('')
          setStep('verify')
          setSeconds(60)

          setInfo(
            'Если адрес доступен для регистрации, ' +
            'на него отправлен код. Если аккаунт уже существует, ' +
            'воспользуйтесь входом.'
          )
        }

      } else if (step === 'verify') {
        const {error} = await db!.auth.verifyOtp({
          email: cleanEmail,
          token: token.trim(),
          type: 'signup'
        })

        if (error) throw error
        sessionStorage.removeItem('nexora-email')

      } else if (step === 'login') {
        const {error} = await db!.auth.signInWithPassword({
          email: cleanEmail,
          password
        })

        if (error) throw error

      } else if (step === 'forgot') {
        const {error} = await db!.auth.resetPasswordForEmail(
          cleanEmail
        )

        if (error) throw error

        setEmail(cleanEmail)
        setStep('recovery')
        setSeconds(60)
        setInfo('Если аккаунт существует, на почту отправлен код.')

      } else if (step === 'recovery') {
        sessionStorage.setItem('nexora-recovery', '1')

        const {error} = await db!.auth.verifyOtp({
          email: cleanEmail,
          token: token.trim(),
          type: 'recovery'
        })

        if (error) {
          sessionStorage.removeItem('nexora-recovery')
          throw error
        }

        go('newpass')

      } else if (step === 'newpass') {
        const {error} = await db!.auth.updateUser({password})

        if (error) throw error

        sessionStorage.removeItem('nexora-recovery')
        finishRecovery()
      }
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }

  const strength = [
    password.length >= 8,
    password.length >= 12,
    /[A-ZА-Я]/.test(password),
    /[0-9]/.test(password),
    /[^a-zA-Zа-яА-Я0-9]/.test(password)
  ].filter(Boolean).length

  const title: Record<Step, string> = {
    welcome: 'NEXORA',
    signup: 'Создать аккаунт',
    login: 'С возвращением',
    verify: 'Подтвердите почту',
    forgot: 'Восстановление',
    recovery: 'Введите код',
    newpass: 'Новый пароль'
  }

  return (
    <main className="welcome">
      <div className="themeTop"><ThemeButton/></div>

      <motion.section
        key={step}
        initial={{opacity: 0, y: 16}}
        animate={{opacity: 1, y: 0}}
        transition={{duration: .23}}
        className="authCard stack"
      >
        {step === 'welcome' ? <>
          <Logo large/>

          <h1 className="brand">NEXORA</h1>

          <p className="tagline">Общение без границ</p>

          <button
            className="primary"
            onClick={() => go('signup')}
          >
            Создать аккаунт <ArrowRight size={19}/>
          </button>

          <button
            className="secondary"
            onClick={() => go('login')}
          >
            Войти
          </button>

          <p className="muted text-center mt-4">
            Быстро. Просто. Удобно.
          </p>

        </> : <>
          {step !== 'newpass' &&
            <button
              className="icon self-start"
              onClick={() => go('welcome')}
              aria-label="Назад"
            >
              <ArrowLeft size={20}/>
            </button>
          }

          <Logo/>

          <h2>{title[step]}</h2>

          <form className="stack" onSubmit={submit}>
            {['signup','login','forgot'].includes(step) &&
              <label>
                Электронная почта
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="Введите адрес почты"
                />
              </label>
            }

            {['signup','login','newpass'].includes(step) &&
              <label>
                Пароль

                <div className="passwordField">
                  <input
                    type={show ? 'text' : 'password'}
                    required
                    minLength={step === 'login' ? 1 : 8}
                    autoComplete={
                      step === 'login'
                        ? 'current-password'
                        : 'new-password'
                    }
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                  />

                  <button
                    type="button"
                    className="icon"
                    aria-label="Показать или скрыть пароль"
                    onClick={() => setShow(v => !v)}
                  >
                    {show ? <EyeOff size={18}/> : <Eye size={18}/>}
                  </button>
                </div>
              </label>
            }

            {['signup','newpass'].includes(step) && <>
              <div className="strength">
                {[1,2,3,4,5].map(n =>
                  <i
                    key={n}
                    style={{
                      background: strength >= n
                        ? strength >= 4
                          ? '#22c55e'
                          : '#8264ff'
                        : 'var(--line)'
                    }}
                  />
                )}
              </div>

              <label>
                Повторите пароль
                <input
                  required
                  type={show ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={repeat}
                  onChange={e => setRepeat(e.target.value)}
                />
              </label>
            </>}

            {step === 'signup' && <>
              <details>
                <summary>Условия использования</summary>
                <p className="muted mt-2">
                  Не используйте сервис для спама,
                  незаконных действий и преследования.
                  Профиль доступен зарегистрированным пользователям.
                  Переписка хранится на сервере.
                  Сквозное шифрование не реализовано.
                </p>
              </details>

              <label className="check">
                <input
                  type="checkbox"
                  required
                  checked={agree}
                  onChange={e => setAgree(e.target.checked)}
                />
                Я принимаю условия использования
              </label>
            </>}

            {['verify','recovery'].includes(step) && <>
              <p className="muted">
                <Mail size={18} className="inline mr-2"/>
                {email}
              </p>

              <label>
                Код из письма
                <input
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={token}
                  onChange={e => setToken(
                    e.target.value.replace(/\D/g, '')
                  )}
                  maxLength={10}
                  placeholder="Введите код"
                />
              </label>

              <button
                type="button"
                className="link"
                disabled={busy || seconds > 0}
                onClick={resend}
              >
                {seconds > 0
                  ? `Повторная отправка через ${seconds} с`
                  : 'Отправить код повторно'
                }
              </button>

              <button
                type="button"
                className="link"
                onClick={() =>
                  go(step === 'verify' ? 'signup' : 'forgot')
                }
              >
                Изменить электронную почту
              </button>
            </>}

            {error && <p className="error">{error}</p>}
            {info && <p className="muted">{info}</p>}

            <button className="primary" disabled={busy}>
              <ShieldCheck size={18}/>
              {busy
                ? 'Подождите…'
                : step === 'login'
                  ? 'Войти'
                  : step === 'newpass'
                    ? 'Сохранить пароль'
                    : 'Продолжить'
              }
            </button>
          </form>

          {step === 'login' && <>
            <button className="link" onClick={() => go('forgot')}>
              Забыли пароль?
            </button>
            <button className="link" onClick={() => go('signup')}>
              Создать аккаунт
            </button>
          </>}

          {step === 'verify' &&
            <button className="link" onClick={() => go('login')}>
              Уже зарегистрированы? Войти
            </button>
          }
        </>}
      </motion.section>
    </main>
  )
}
