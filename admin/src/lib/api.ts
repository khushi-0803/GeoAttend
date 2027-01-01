const TOKEN_KEY = 'geoattend.admin.session'

export type Config = { timezone: string; near_office_meters: number }
export type Session = { session_token: string; username: string }
export type Employee = { name: string; email: string }
export type AttendanceRecord = {
  id: string
  employee_name: string
  employee_email: string
  timestamp: string
  latitude: number
  longitude: number
  distance_meters: number
  attendance_status: string
  near_office: boolean
}
export type RecordsPage = { records: AttendanceRecord[]; total: number; page: number; page_size: number }
export type Filters = { from: string; to: string; employee: string }

export class RequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function loadSession(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null')
  } catch {
    return null
  }
}

export function saveSession(session: Session | null) {
  if (session) sessionStorage.setItem(TOKEN_KEY, JSON.stringify(session))
  else sessionStorage.removeItem(TOKEN_KEY)
}

async function call<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  let response: Response
  try {
    response = await fetch(path, { ...options, headers })
  } catch (error) {
    if (options.signal?.aborted) throw error
    throw new RequestError(0, 'Could not reach the server. Check your connection and try again.')
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new RequestError(response.status, body?.error?.message ?? `Request failed (HTTP ${response.status}).`)
  }
  return body as T
}

export const getConfig = () => call<Config>('/api/admin/config')

export const signIn = (username: string, password: string) =>
  call<Session>('/api/admin/login', { method: 'POST', body: JSON.stringify({ username, password }) })

export const getEmployees = (token: string, signal: AbortSignal) =>
  call<{ employees: Employee[] }>('/api/admin/employees', { signal }, token)

export function getRecords(token: string, filters: Filters, page: number, signal: AbortSignal) {
  const query = new URLSearchParams({ page: String(page) })
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value)
  return call<RecordsPage>(`/api/admin/attendance?${query}`, { signal }, token)
}
