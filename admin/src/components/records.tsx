import { MapPinIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { AttendanceRecord, Config } from '@/lib/api'
import { formatDistance, formatTimestamp, resultOf } from '@/lib/format'

type Props = { records: AttendanceRecord[]; config: Config; onOpenMap: (record: AttendanceRecord) => void }

const mono = 'font-mono text-[13px] tabular-nums'

function Result({ status }: { status: string }) {
  const { label, dot } = resultOf(status)
  return (
    <Badge variant="outline" className="h-6 gap-1.5 text-[13px]">
      <span className={`size-2 rounded-full ${dot}`} />
      {label}
    </Badge>
  )
}

function Near({ near }: { near: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`size-2 rounded-full ${near ? 'bg-moss' : 'bg-amber-glow'}`} />
      {near ? 'Yes' : 'No'}
    </span>
  )
}

function MapButton({ record, config, onOpenMap }: Omit<Props, 'records'> & { record: AttendanceRecord }) {
  const { date, time } = formatTimestamp(record.timestamp, config.timezone)
  return (
    <Button
      variant="outline"
      className="h-9 bg-card px-3"
      aria-label={`View map for ${record.employee_name}, ${date} ${time}`}
      onClick={() => onOpenMap(record)}
    >
      <MapPinIcon className="text-muted-foreground" />
      Map
    </Button>
  )
}

export function RecordsTable({ records, config, onOpenMap }: Props) {
  return (
    <Table className="[&_td]:px-3 [&_td]:py-2.5 [&_td:first-child]:pl-6 [&_td:last-child]:pr-6 [&_th]:px-3 [&_th]:text-[13px] [&_th]:text-muted-foreground [&_th:first-child]:pl-6 [&_th:last-child]:pr-6">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Date and time</TableHead>
          <TableHead>Employee</TableHead>
          <TableHead>Result</TableHead>
          <TableHead className="text-right">From office</TableHead>
          <TableHead>Within {config.near_office_meters} m</TableHead>
          <TableHead className="text-right">Latitude</TableHead>
          <TableHead className="text-right">Longitude</TableHead>
          <TableHead>
            <span className="sr-only">Location</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {records.map((record) => {
          const { date, time } = formatTimestamp(record.timestamp, config.timezone)
          return (
            <TableRow key={record.id}>
              <TableCell>
                <span className="block">{date}</span>
                <span className={`block text-muted-foreground ${mono}`}>{time}</span>
              </TableCell>
              <TableCell>
                <span className="block max-w-60 truncate font-medium">{record.employee_name}</span>
                <span className="block max-w-60 truncate text-[13px] text-muted-foreground">{record.employee_email}</span>
              </TableCell>
              <TableCell><Result status={record.attendance_status} /></TableCell>
              <TableCell className={`text-right ${mono}`}>{formatDistance(record.distance_meters)}</TableCell>
              <TableCell><Near near={record.near_office} /></TableCell>
              <TableCell className={`text-right ${mono}`}>{record.latitude.toFixed(6)}</TableCell>
              <TableCell className={`text-right ${mono}`}>{record.longitude.toFixed(6)}</TableCell>
              <TableCell className="text-right"><MapButton record={record} config={config} onOpenMap={onOpenMap} /></TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

/** The same records for narrow screens, where eight columns cannot fit. */
export function RecordsList({ records, config, onOpenMap }: Props) {
  return (
    <ul className="divide-y">
      {records.map((record) => {
        const { date, time } = formatTimestamp(record.timestamp, config.timezone)
        return (
          <li key={record.id} className="flex flex-col gap-3 p-4 text-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-base font-medium">{record.employee_name}</p>
                <p className="truncate text-[13px] text-muted-foreground">{record.employee_email}</p>
              </div>
              <Result status={record.attendance_status} />
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [&_dt]:text-muted-foreground">
              <dt>When</dt>
              <dd>{date}, <span className={mono}>{time}</span></dd>
              <dt>From office</dt>
              <dd className={mono}>{formatDistance(record.distance_meters)}</dd>
              <dt>Within {config.near_office_meters} m</dt>
              <dd><Near near={record.near_office} /></dd>
              <dt>Lat, long</dt>
              <dd className={mono}>{record.latitude.toFixed(6)}, {record.longitude.toFixed(6)}</dd>
            </dl>
            <div><MapButton record={record} config={config} onOpenMap={onOpenMap} /></div>
          </li>
        )
      })}
    </ul>
  )
}

export function RecordsSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-6" aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
    </div>
  )
}
