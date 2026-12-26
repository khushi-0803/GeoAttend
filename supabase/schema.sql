-- GeoAttend database schema for Supabase PostgreSQL.
-- Run once in Supabase Dashboard -> SQL Editor -> New query -> paste -> Run.
-- Safe to re-run: every statement is idempotent.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Employees: created automatically the first time someone signs in with Google.
-- ---------------------------------------------------------------------------
create table if not exists public.employees (
    id             uuid primary key default gen_random_uuid(),
    google_sub     text not null unique,          -- Google's stable account id
    email          text not null,
    name           text not null,
    created_at     timestamptz not null default now(),
    last_login_at  timestamptz not null default now(),
    constraint employees_email_lowercase check (email = lower(email))
);

create index if not exists employees_email_idx on public.employees (email);

-- ---------------------------------------------------------------------------
-- Attendance records: every attempt is stored, successful or not.
-- ---------------------------------------------------------------------------
create table if not exists public.attendance_records (
    id                 uuid primary key default gen_random_uuid(),
    employee_id        uuid references public.employees (id) on delete set null,
    employee_name      text not null,
    employee_email     text not null,
    "timestamp"        timestamptz not null default now(),
    attendance_date    date not null,               -- office-local calendar day, set by backend
    latitude           double precision not null check (latitude between -90 and 90),
    longitude          double precision not null check (longitude between -180 and 180),
    accuracy_meters    double precision not null check (accuracy_meters >= 0),
    distance_meters    double precision not null check (distance_meters >= 0),
    within_radius      boolean not null,
    attendance_status  text not null check (
        attendance_status in ('present', 'checked_out', 'outside_radius', 'low_accuracy', 'mock_location')
    ),
    is_mocked          boolean not null default false,
    created_at         timestamptz not null default now(),
    -- A record can only be 'present' if it really was within the radius.
    constraint present_requires_within_radius check (
        attendance_status <> 'present' or (within_radius and not is_mocked)
    )
);

-- At most ONE successful attendance per employee per local calendar day.
-- Failed attempts are not restricted by this index.
create unique index if not exists attendance_one_success_per_day
    on public.attendance_records (employee_email, attendance_date)
    where attendance_status = 'present';

-- "Mark Out" is stored as 'checked_out'. Update the allowed values on databases
-- created before it existed (no-op on new ones).
alter table public.attendance_records drop constraint if exists attendance_records_attendance_status_check;
alter table public.attendance_records add constraint attendance_records_attendance_status_check check (
    attendance_status in ('present', 'checked_out', 'outside_radius', 'low_accuracy', 'mock_location')
);

-- At most ONE check-out per employee per local calendar day.
create unique index if not exists attendance_one_checkout_per_day
    on public.attendance_records (employee_email, attendance_date)
    where attendance_status = 'checked_out';

create index if not exists attendance_email_time_idx
    on public.attendance_records (employee_email, "timestamp" desc);

-- ---------------------------------------------------------------------------
-- Lock the tables down. Only the Flask backend (service_role key, which
-- bypasses RLS) may read or write. No policies = anon/authenticated get nothing.
-- ---------------------------------------------------------------------------
alter table public.employees          enable row level security;
alter table public.attendance_records enable row level security;

revoke all on public.employees          from anon, authenticated;
revoke all on public.attendance_records from anon, authenticated;


-- Newer Supabase projects do not grant table privileges to service_role
-- automatically. Bypassing RLS is not enough; the backend needs these too.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.employees          to service_role;
grant select, insert, update, delete on public.attendance_records to service_role;
