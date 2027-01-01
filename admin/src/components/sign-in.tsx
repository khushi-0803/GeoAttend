import { useState, type SubmitEvent } from 'react'
import { Wordmark } from '@/components/wordmark'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { signIn, type Session } from '@/lib/api'

type Props = {
  message: string
  onSignIn: (session: Session) => void
  onError: (message: string) => void
}

export function SignIn({ message, onSignIn, onError }: Props) {
  const [busy, setBusy] = useState(false)

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    onError('')
    try {
      onSignIn(await signIn(String(form.get('username')), String(form.get('password'))))
    } catch (error) {
      onError((error as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <div className="signal-strip h-1.5" />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pb-24">
        <Card className="[--card-spacing:--spacing(8)]">
          <CardContent className="flex flex-col gap-6">
            <Wordmark />
            <h1 className="text-4xl leading-[1.13] font-light tracking-[-0.36px]">
              Sign in to see <span className="text-iris">attendance</span>
            </h1>
            <form onSubmit={submit} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Username
                <Input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required className="h-11 px-3 font-normal md:text-base" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Password
                <Input name="password" type="password" autoComplete="current-password" required className="h-11 px-3 font-normal md:text-base" />
              </label>
              {message && (
                <Alert variant="destructive">
                  <AlertDescription className="text-destructive">{message}</AlertDescription>
                </Alert>
              )}
              <Button type="submit" disabled={busy} className="mt-2 h-11 text-base">
                {busy ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
