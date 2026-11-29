create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  wallet_address text not null unique,
  full_name text not null check (char_length(trim(full_name)) between 2 and 100),
  email text not null,
  role text not null check (role in ('cliente', 'freelancer')),
  adult_confirmed boolean not null check (adult_confirmed),
  data_consent_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

revoke all on table public.profiles from anon, authenticated;
grant select, insert on table public.profiles to authenticated;

create or replace function public.current_user_owns_solana_wallet(
  requested_user_id uuid,
  requested_wallet_address text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Supabase Web3 identities encode the chain and signer in provider_id.
  -- Custom identity_data claims such as address/chain may be NULL.
  select exists (
    select 1
    from auth.identities as identity
    where identity.user_id = requested_user_id
      and identity.provider = 'web3'
      and identity.provider_id = 'web3:solana:' || requested_wallet_address
  );
$$;

revoke all on function public.current_user_owns_solana_wallet(uuid, text) from public, anon;
grant execute on function public.current_user_owns_solana_wallet(uuid, text) to authenticated;

drop policy if exists "Users can read their own profile" on public.profiles;
drop policy if exists "Users can create their own profile" on public.profiles;

create policy "Users can read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can create their own profile"
  on public.profiles for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and public.current_user_owns_solana_wallet(user_id, wallet_address)
  );
