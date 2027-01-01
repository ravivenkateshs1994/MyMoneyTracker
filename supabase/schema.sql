-- Run this in the Supabase SQL editor for your project.

create table if not exists public.mymoneytracker_users (
  id bigint generated always as identity primary key,
  username text not null unique,
  password_salt_hex text not null,
  password_hash_hex text not null,
  password_iterations integer not null,
  totp_secret text,
  totp_enabled boolean not null default false,
  session_version integer not null default 1,
  pin_salt_hex text,
  pin_hash_hex text,
  pin_iterations integer,
  created_at timestamptz not null default now()
);

alter table public.mymoneytracker_users
  add column if not exists totp_secret text,
  add column if not exists totp_enabled boolean not null default false,
  add column if not exists session_version integer not null default 1,
  add column if not exists pin_salt_hex text,
  add column if not exists pin_hash_hex text,
  add column if not exists pin_iterations integer;

create table if not exists public.mymoneytracker (
  id smallint primary key check (id = 1),
  ledger jsonb not null,
  pin_salt_hex text,
  pin_hash_hex text,
  pin_iterations integer,
  updated_at timestamptz not null default now()
);

-- Failed sign-in and authenticator-code attempts, used to lock out guessing.
create table if not exists public.mymoneytracker_auth_throttle (
  key text primary key,
  failures integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

-- Web Push subscriptions for the daily cash reminder (one row per browser/device).
create table if not exists public.mymoneytracker_push_subscriptions (
  endpoint text primary key,
  username text not null,
  subscription jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per reminder actually sent, so the scheduler sends at most once per IST day.
create table if not exists public.mymoneytracker_reminder_sends (
  kind text not null,
  sent_on date not null,
  sent_at timestamptz not null default now(),
  primary key (kind, sent_on)
);

alter table public.mymoneytracker_users enable row level security;
alter table public.mymoneytracker enable row level security;
alter table public.mymoneytracker_auth_throttle enable row level security;
alter table public.mymoneytracker_push_subscriptions enable row level security;
alter table public.mymoneytracker_reminder_sends enable row level security;

-- No policies on purpose. The server uses the service role key,
-- which bypasses RLS. The anon key cannot read or write these tables.

notify pgrst, 'reload schema';
