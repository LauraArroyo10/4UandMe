create table if not exists public.contract_advance_files (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  advance_index smallint not null check (advance_index between 0 and 99),
  kind text not null check (kind in ('preview', 'final')),
  slot smallint not null check (slot between 1 and 100),
  storage_path text not null unique,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  uploaded_by uuid not null references public.profiles(user_id),
  created_at timestamptz not null default now(),
  unique (contract_id, advance_index, kind, slot)
);

create index if not exists contract_advance_files_participant_idx
  on public.contract_advance_files(contract_id, advance_index, kind, slot);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'contract_advance_files'
     ) then
    alter publication supabase_realtime add table public.contract_advance_files;
  end if;
end;
$$;

alter table public.contract_advance_files enable row level security;
revoke all on public.contract_advance_files from public, anon, authenticated;
grant select on public.contract_advance_files to authenticated;

create policy "Contract participants read advance file metadata"
  on public.contract_advance_files for select to authenticated
  using (exists (
    select 1 from public.contracts c
    where c.id = contract_id and (select auth.uid()) in (c.freelancer_user_id, c.client_user_id)
  ));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  '4ume-private-project-files',
  '4ume-private-project-files',
  false,
  26214400,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip', 'application/x-zip-compressed',
    'image/png', 'image/jpeg', 'video/mp4', 'audio/mpeg', 'audio/mp3',
    'text/csv', 'application/csv', 'text/plain', 'application/step',
    'model/step', 'model/stl', 'application/sla', 'model/obj',
    'model/gltf-binary', 'application/octet-stream'
  ]
)
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "4U private preview read" on storage.objects;
create policy "4U private preview read"
  on storage.objects for select to authenticated
  using (
    bucket_id = '4ume-private-project-files'
    and (storage.foldername(name))[1] = 'contracts'
    and (storage.foldername(name))[4] = 'preview'
    and exists (
      select 1 from public.contracts c
      where c.id::text = (storage.foldername(name))[2]
        and (select auth.uid()) in (c.freelancer_user_id, c.client_user_id)
    )
  );

drop policy if exists "4U restrict private file reads" on storage.objects;
create policy "4U restrict private file reads"
  on storage.objects as restrictive for select to public
  using (
    bucket_id <> '4ume-private-project-files'
    or (
      (storage.foldername(name))[1] = 'contracts'
      and (storage.foldername(name))[4] = 'preview'
      and exists (
        select 1 from public.contracts c
        where c.id::text = (storage.foldername(name))[2]
          and (select auth.uid()) in (c.freelancer_user_id, c.client_user_id)
      )
    )
  );

drop policy if exists "4U restrict private file inserts" on storage.objects;
create policy "4U restrict private file inserts"
  on storage.objects as restrictive for insert to public
  with check (bucket_id <> '4ume-private-project-files');

drop policy if exists "4U restrict private file updates" on storage.objects;
create policy "4U restrict private file updates"
  on storage.objects as restrictive for update to public
  using (bucket_id <> '4ume-private-project-files')
  with check (bucket_id <> '4ume-private-project-files');

drop policy if exists "4U restrict private file deletes" on storage.objects;
create policy "4U restrict private file deletes"
  on storage.objects as restrictive for delete to public
  using (bucket_id <> '4ume-private-project-files');
