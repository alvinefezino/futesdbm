create type stakeholder_role as enum ('student','donor','dignitary');
create type send_status as enum ('queued','sent','delivered','failed');

create table stakeholders (
  id bigint generated always as identity primary key,
  first_name text not null,
  last_name text not null,
  name text generated always as (first_name || ' ' || last_name) stored,
  role stakeholder_role not null,
  matric_no text unique,
  email text not null,
  phone text,
  active boolean not null default true,
  opted_out boolean not null default false,
  created_at timestamptz not null default now()
);

create table broadcasts (
  id bigint generated always as identity primary key,
  segment text not null,
  subject text not null,
  body text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table broadcast_logs (
  id bigint generated always as identity primary key,
  broadcast_id bigint references broadcasts(id) on delete cascade,
  stakeholder_id bigint references stakeholders(id) on delete set null,
  subject text,
  message text not null,
  status send_status not null default 'queued',
  provider_message_id text,
  error text,
  created_at timestamptz not null default now()
);

create index on broadcast_logs (provider_message_id);
create index on broadcast_logs (created_at desc);

alter table stakeholders enable row level security;
alter table broadcasts enable row level security;
alter table broadcast_logs enable row level security;
create policy "staff only" on stakeholders for all to authenticated using (true) with check (true);
create policy "staff only" on broadcasts for all to authenticated using (true) with check (true);
create policy "staff only" on broadcast_logs for all to authenticated using (true) with check (true);
