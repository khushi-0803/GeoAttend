import { useState } from 'react'
import { CalendarIcon, ChevronsUpDownIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { Employee, Filters as FilterValues } from '@/lib/api'
import { formatDay, fromDay, toDay } from '@/lib/format'

export const NO_FILTERS: FilterValues = { from: '', to: '', employee: '' }

type Props = { value: FilterValues; employees: Employee[]; onChange: (value: FilterValues) => void }

const trigger = 'h-10 w-full justify-between gap-2 bg-card px-3 font-normal sm:w-auto'

export function Filters({ value, employees, onChange }: Props) {
  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <DateFilter value={value} onChange={onChange} />
      <EmployeeFilter value={value} employees={employees} onChange={onChange} />
      {(value.from || value.employee) && (
        <Button variant="ghost" className="h-10 px-3 hover:bg-card" onClick={() => onChange(NO_FILTERS)}>
          Clear filters
        </Button>
      )}
    </div>
  )
}

function DateFilter({ value, onChange }: Omit<Props, 'employees'>) {
  const { from, to } = value
  const label = !from ? 'All dates' : from === to ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className={trigger} aria-label={`Dates: ${label}`}>
          <span className="flex items-center gap-2">
            <CalendarIcon className="text-muted-foreground" />
            {label}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto">
        <p className="px-2 pt-1 text-[13px] text-muted-foreground">Pick one day, or a first and last day.</p>
        <Calendar
          mode="range"
          className="[--cell-size:--spacing(9)]"
          defaultMonth={from ? fromDay(from) : undefined}
          selected={from ? { from: fromDay(from), to: fromDay(to) } : undefined}
          onSelect={(range) =>
            onChange({
              ...value,
              from: range?.from ? toDay(range.from) : '',
              to: range?.from ? toDay(range.to ?? range.from) : '',
            })
          }
        />
      </PopoverContent>
    </Popover>
  )
}

function EmployeeFilter({ value, employees, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const chosen = employees.find((e) => e.email === value.employee)
  const label = chosen?.name ?? (value.employee || 'All employees')
  const choose = (employee: string) => {
    setOpen(false)
    onChange({ ...value, employee })
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className={`${trigger} sm:min-w-56`} aria-label={`Employee: ${label}`}>
          <span className="truncate">{label}</span>
          <ChevronsUpDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-0">
        <Command>
          <CommandInput placeholder="Search name or email" aria-label="Search employees" />
          <CommandList>
            <CommandEmpty>No employee found.</CommandEmpty>
            <CommandGroup>
              <CommandItem value="All employees" data-checked={!value.employee} onSelect={() => choose('')}>
                All employees
              </CommandItem>
              {employees.map(({ name, email }) => (
                <CommandItem
                  key={email}
                  value={`${name} ${email}`}
                  data-checked={email === value.employee}
                  onSelect={() => choose(email)}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{name}</span>
                    <span className="block truncate text-[13px] text-muted-foreground">{email}</span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
