import { useEffect, useRef, useState } from 'react'
import { Filters, NO_FILTERS } from '@/components/filters'
import { MapDialog } from '@/components/map-dialog'
import { RecordsList, RecordsSkeleton, RecordsTable } from '@/components/records'
import { Wordmark } from '@/components/wordmark'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  getEmployees, getRecords, RequestError,
  type AttendanceRecord, type Config, type Employee, type Filters as FilterValues, type RecordsPage, type Session,
} from '@/lib/api'

type Props = { config: Config; session: Session; onSignOut: (reason?: string) => void }

export function Dashboard({ config, session, onSignOut }: Props) {
  const token = session.session_token
  const [query, setQuery] = useState<{ filters: FilterValues; page: number }>({ filters: NO_FILTERS, page: 1 })
  const [employees, setEmployees] = useState<Employee[]>([])
  const [data, setData] = useState<RecordsPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [mapRecord, setMapRecord] = useState<AttendanceRecord | null>(null)

  // Kept in a ref so that a new callback from the parent does not reload the data.
  const signOut = useRef(onSignOut)
  useEffect(() => {
    signOut.current = onSignOut
  })

  useEffect(() => {
    const request = new AbortController()
    getEmployees(token, request.signal).then(
      (result) => setEmployees(result.employees),
      (reason) => !request.signal.aborted && fail(reason),
    )
    return () => request.abort()
  }, [token])

  useEffect(() => {
    const request = new AbortController()
    getRecords(token, query.filters, query.page, request.signal).then(
      (result) => {
        if (request.signal.aborted) return
        setData(result)
        setLoading(false)
      },
      (reason) => {
        if (request.signal.aborted) return
        setData(null)
        setLoading(false)
        fail(reason)
      },
    )
    return () => request.abort() // a newer filter change replaces this request
  }, [token, query])

  function fail(reason: unknown) {
    const message = reason instanceof Error ? reason.message : 'Something went wrong.'
    if (reason instanceof RequestError && reason.status === 401) signOut.current(message)
    else setError(message)
  }

  function load(filters: FilterValues, page: number) {
    setLoading(true)
    setError('')
    setQuery({ filters, page })
  }

  const { filters, page } = query
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  const filtered = Boolean(filters.from || filters.employee)

  return (
    <div className="min-h-dvh pb-16">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-14 max-w-[1200px] items-center justify-between gap-4 px-4">
          <Wordmark />
          <div className="flex min-w-0 items-center gap-3 text-sm">
            <span className="hidden truncate text-muted-foreground sm:block">{session.username}</span>
            <Button variant="outline" className="h-9 bg-card px-3" onClick={() => onSignOut()}>Sign out</Button>
          </div>
        </div>
      </header>
      <div className="signal-strip h-1.5" />

      <main className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 pt-10">
        <h1 className="text-4xl leading-[1.13] font-light tracking-[-0.36px]">
          Attendance <span className="text-iris">records</span>
        </h1>

        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <Filters value={filters} employees={employees} onChange={(next) => load(next, 1)} />
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {data && (
              <>
                <span className="font-mono font-medium text-foreground">{data.total.toLocaleString('en-US')}</span>{' '}
                {data.total === 1 ? 'record' : 'records'}
              </>
            )}
          </p>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-destructive">
              {error}
              <Button variant="outline" className="h-9 bg-card px-3 text-foreground" onClick={() => load(filters, page)}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {(data || loading) && (
          <Card className="gap-0 border py-0 ring-0" aria-busy={loading}>
            {!data ? (
              <RecordsSkeleton />
            ) : data.records.length === 0 ? (
              <div className="flex flex-col items-center gap-4 px-6 py-16 text-base text-muted-foreground">
                {filtered ? 'No records match these filters.' : 'No attendance records yet.'}
                {filtered && (
                  <Button variant="outline" className="h-10 px-4 text-foreground" onClick={() => load(NO_FILTERS, 1)}>
                    Show all records
                  </Button>
                )}
              </div>
            ) : (
              <div className={loading ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
                <div className="hidden lg:block">
                  <RecordsTable records={data.records} config={config} onOpenMap={setMapRecord} />
                </div>
                <div className="lg:hidden">
                  <RecordsList records={data.records} config={config} onOpenMap={setMapRecord} />
                </div>
              </div>
            )}
          </Card>
        )}

        {data && pages > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-center gap-4 text-sm">
            <Button variant="outline" className="h-10 bg-card px-4" disabled={page <= 1} onClick={() => load(filters, page - 1)}>
              Newer
            </Button>
            <span>Page {page} of {pages}</span>
            <Button variant="outline" className="h-10 bg-card px-4" disabled={page >= pages} onClick={() => load(filters, page + 1)}>
              Older
            </Button>
          </nav>
        )}
      </main>

      <MapDialog record={mapRecord} timezone={config.timezone} onClose={() => setMapRecord(null)} />
    </div>
  )
}
