export function formatDistance(meters: number) {
  return meters < 1000 ? `${meters.toFixed(1)} m` : `${(meters / 1000).toFixed(2)} km`
}

/** Shown in the office's time zone, wherever the administrator is. */
export function formatTimestamp(iso: string, timeZone: string) {
  const at = new Date(iso)
  return {
    date: at.toLocaleDateString('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }),
    time: at.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit', second: '2-digit' }),
  }
}

/** Calendar days travel as YYYY-MM-DD, never as a moment in time. */
export function toDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function fromDay(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date)
}

export function formatDay(day: string) {
  return fromDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

const RESULTS: Record<string, { label: string; dot: string }> = {
  present: { label: 'Marked in', dot: 'bg-moss' },
  checked_out: { label: 'Marked out', dot: 'bg-slate-blue' },
  outside_radius: { label: 'Outside office area', dot: 'bg-amber-glow' },
  low_accuracy: { label: 'Low GPS accuracy', dot: 'bg-amber-glow' },
  mock_location: { label: 'Mock location', dot: 'bg-destructive' },
}

export const resultOf = (status: string) => RESULTS[status] ?? { label: status, dot: 'bg-stone' }
