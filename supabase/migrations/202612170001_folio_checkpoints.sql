-- Apply once in your own Supabase project. No service-role key in the browser.
begin;
create table public.folio_checkpoints (
 user_id uuid primary key references auth.users(id) on delete cascade,
 revision uuid not null,
 envelope jsonb not null check (jsonb_typeof(envelope) = 'object' and octet_length(envelope::text) <= 3000000),
 updated_at timestamptz not null default now()
);
alter table public.folio_checkpoints enable row level security;
revoke all on public.folio_checkpoints from public, anon, authenticated;
grant select, insert, update, delete on public.folio_checkpoints to authenticated;
create policy folio_select_own on public.folio_checkpoints for select to authenticated using ((select auth.uid()) = user_id);
create policy folio_insert_own on public.folio_checkpoints for insert to authenticated with check ((select auth.uid()) = user_id);
create policy folio_update_own on public.folio_checkpoints for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy folio_delete_own on public.folio_checkpoints for delete to authenticated using ((select auth.uid()) = user_id);
commit;
