import { useCallback, useEffect, useState } from 'react'
import { Dashboard } from '@/components/dashboard'
import { SignIn } from '@/components/sign-in'
import { getConfig, loadSession, saveSession, type Config, type Session } from '@/lib/api'

export default function App() {
  const [config, setConfig] = useState<Config | null>(null)
  const [session, setSession] = useState<Session | null>(loadSession)
  const [message, setMessage] = useState('')

  useEffect(() => {
    getConfig().then(setConfig, (error: Error) => setMessage(error.message))
  }, [])

  const changeSession = useCallback((next: Session | null, reason = '') => {
    saveSession(next)
    setSession(next)
    setMessage(reason)
  }, [])

  if (config && session) return <Dashboard config={config} session={session} onSignOut={(why) => changeSession(null, why)} />
  if (session && !message) return null // settings are still loading; don't flash the sign-in form
  return <SignIn message={message} onSignIn={changeSession} onError={setMessage} />
}
