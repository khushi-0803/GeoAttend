import { ExternalLinkIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { AttendanceRecord } from '@/lib/api'
import { formatDistance, formatTimestamp, resultOf } from '@/lib/format'

type Props = { record: AttendanceRecord | null; timezone: string; onClose: () => void }

export function MapDialog({ record, timezone, onClose }: Props) {
  return (
    <Dialog open={record !== null} onOpenChange={(open) => !open && onClose()}>
      {record && <MapContent record={record} timezone={timezone} />}
    </Dialog>
  )
}

function MapContent({ record, timezone }: { record: AttendanceRecord; timezone: string }) {
  const point = `${record.latitude},${record.longitude}`
  const query = encodeURIComponent(point)
  const { date, time } = formatTimestamp(record.timestamp, timezone)
  return (
    <DialogContent
      className="p-6 sm:max-w-3xl"
      tabIndex={-1}
      onOpenAutoFocus={(event) => {
        // Otherwise the map takes the focus and Escape no longer closes the dialog.
        event.preventDefault()
        ;(event.currentTarget as HTMLElement).focus()
      }}
    >
      <DialogHeader className="pr-8">
        <DialogTitle className="text-2xl leading-tight font-light tracking-[-0.24px]">{record.employee_name}</DialogTitle>
        <DialogDescription>
          {resultOf(record.attendance_status).label} on {date} at {time}, {formatDistance(record.distance_meters)} from the office
        </DialogDescription>
      </DialogHeader>
      <div className="relative grid h-[min(440px,55vh)] place-items-center overflow-hidden rounded-xl border bg-muted">
        <p className="text-muted-foreground">Loading map…</p>
        <iframe
          className="absolute inset-0 size-full"
          title={`Google Map of ${point}`}
          src={`https://www.google.com/maps?q=${query}&z=17&output=embed`}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="font-mono text-[13px]">{record.latitude.toFixed(6)}, {record.longitude.toFixed(6)}</span>
        <Button asChild className="h-10 px-5">
          <a href={`https://www.google.com/maps/search/?api=1&query=${query}`} target="_blank" rel="noopener noreferrer">
            Open in Google Maps
            <ExternalLinkIcon />
          </a>
        </Button>
      </div>
    </DialogContent>
  )
}
