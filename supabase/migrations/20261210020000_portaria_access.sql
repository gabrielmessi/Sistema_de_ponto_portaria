-- Acesso separado para o aplicativo público da Portaria.
create table if not exists public.portaria_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.portaria_users enable row level security;
revoke all on public.portaria_users from anon, authenticated;
grant select,insert,update,delete on public.portaria_users to authenticated;

create or replace function private.is_active_gate()
returns boolean language sql stable security definer set search_path=''
as $$
  select exists (select 1 from public.portaria_users pu
    where pu.user_id=(select auth.uid()) and pu.active=true);
$$;
revoke all on function private.is_active_gate() from public, anon;
grant execute on function private.is_active_gate() to authenticated;

drop policy if exists portaria_users_read_self_or_admin on public.portaria_users;
create policy portaria_users_read_self_or_admin on public.portaria_users
for select to authenticated
using (user_id=(select auth.uid()) or (select private.is_active_admin()));
drop policy if exists portaria_users_admin_manage on public.portaria_users;
create policy portaria_users_admin_manage on public.portaria_users
for all to authenticated
using ((select private.is_active_admin()))
with check ((select private.is_active_admin()));

drop policy if exists gate_read_active_employees on public.employees;
create policy gate_read_active_employees on public.employees
for select to authenticated
using ((select private.is_active_gate()) and status='active');

drop policy if exists gate_read_own_attendance_today on public.attendance_records;
create policy gate_read_own_attendance_today on public.attendance_records
for select to authenticated
using ((select private.is_active_gate()) and created_by=(select auth.uid())
  and work_date=(timezone('America/Sao_Paulo',now()))::date);
drop policy if exists gate_insert_attendance_today on public.attendance_records;
create policy gate_insert_attendance_today on public.attendance_records
for insert to authenticated
with check ((select private.is_active_gate()) and created_by=(select auth.uid())
  and work_date=(timezone('America/Sao_Paulo',now()))::date
  and exists (select 1 from public.employees e where e.id=employee_id and e.status='active'));

drop policy if exists attendance_proofs_gate_upload on storage.objects;
create policy attendance_proofs_gate_upload on storage.objects
for insert to authenticated
with check (bucket_id='attendance-proofs' and (select private.is_active_gate())
  and split_part(name,'/',1) ~* '^[0-9a-f-]{36}$'
  and split_part(name,'/',2)=(timezone('America/Sao_Paulo',now()))::date::text);
drop policy if exists attendance_proofs_gate_read_own on storage.objects;
create policy attendance_proofs_gate_read_own on storage.objects
for select to authenticated
using (bucket_id='attendance-proofs' and (select private.is_active_gate())
  and split_part(name,'/',2)=(timezone('America/Sao_Paulo',now()))::date::text
  and exists (select 1 from public.attendance_records ar
    where ar.proof_photo_path=name and ar.created_by=(select auth.uid())));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('attendance-proofs','attendance-proofs',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=5242880,
allowed_mime_types=array['image/jpeg','image/png','image/webp'];

-- A trigger BEFORE INSERT verifica se a foto já existe em storage.objects.
-- Esta política permite ao responsável visualizar apenas os uploads feitos por ele hoje.
drop policy if exists attendance_proofs_gate_read_uploaded_today on storage.objects;
create policy attendance_proofs_gate_read_uploaded_today on storage.objects
for select to authenticated
using (bucket_id='attendance-proofs' and (select private.is_active_gate())
  and split_part(name,'/',1) ~* '^[0-9a-f-]{36}$'
  and split_part(name,'/',2)=(timezone('America/Sao_Paulo',now()))::date::text);
