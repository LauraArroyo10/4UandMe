create table if not exists public.contract_messages (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  author_user_id uuid not null references public.profiles(user_id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index if not exists contract_messages_timeline_idx
  on public.contract_messages(contract_id, created_at);

alter table public.contract_messages enable row level security;
revoke all on public.contract_messages from public, anon, authenticated;
grant select, insert on public.contract_messages to authenticated;

create policy "Contract participants read messages"
  on public.contract_messages for select to authenticated
  using (exists (
    select 1 from public.contracts c
    where c.id = contract_id and (select auth.uid()) in (c.freelancer_user_id, c.client_user_id)
  ));

create policy "Contract participants post messages"
  on public.contract_messages for insert to authenticated
  with check (
    author_user_id = (select auth.uid())
    and exists (
      select 1 from public.contracts c
      where c.id = contract_id and (select auth.uid()) in (c.freelancer_user_id, c.client_user_id)
    )
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'contract_messages'
     ) then
    execute 'alter publication supabase_realtime add table public.contract_messages';
  end if;
end;
$$;
