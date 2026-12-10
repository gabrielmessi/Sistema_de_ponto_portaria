-- Reconhecimento facial assistido na Portaria e painel de verificação.
create table if not exists private.employee_face_templates (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  descriptor double precision[] not null,
  model_version text not null,
  photo_path text not null,
  consent_notice_version text not null,
  consent_recorded_at timestamptz not null,
  enrolled_by uuid not null references auth.users(id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employee_face_descriptor_length check (cardinality(descriptor) = 128)
);
alter table private.employee_face_templates enable row level security;
revoke all on private.employee_face_templates from public, anon, authenticated;
grant usage on schema private to authenticated;
drop policy if exists admins_manage_employee_face_templates on private.employee_face_templates;
create policy admins_manage_employee_face_templates on private.employee_face_templates
for all to authenticated using ((select private.is_active_admin()))
with check ((select private.is_active_admin()));

create or replace function public.admin_save_employee_face_template(
  p_employee_id uuid,p_descriptor double precision[],p_model_version text,
  p_photo_path text,p_consent_notice_version text
) returns boolean language plpgsql security definer set search_path=''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_active_admin()) then
    raise exception 'Acesso administrativo necessário.' using errcode='42501';
  end if;
  if cardinality(p_descriptor) <> 128 then raise exception 'Modelo facial inválido.' using errcode='22023'; end if;
  if not exists(select 1 from public.employees e where e.id=p_employee_id and e.status='active') then
    raise exception 'Colaborador ativo não encontrado.' using errcode='P0002';
  end if;
  if p_photo_path not like p_employee_id::text || '/%' or not exists(
    select 1 from storage.objects o where o.bucket_id='employee-face-photos' and o.name=p_photo_path
  ) then raise exception 'A foto de referência não foi armazenada corretamente.' using errcode='23514'; end if;
  insert into private.employee_face_templates(employee_id,descriptor,model_version,photo_path,consent_notice_version,consent_recorded_at,enrolled_by,active,updated_at)
  values(p_employee_id,p_descriptor,p_model_version,p_photo_path,p_consent_notice_version,now(),(select auth.uid()),true,now())
  on conflict(employee_id) do update set descriptor=excluded.descriptor,model_version=excluded.model_version,
    photo_path=excluded.photo_path,consent_notice_version=excluded.consent_notice_version,
    consent_recorded_at=excluded.consent_recorded_at,enrolled_by=excluded.enrolled_by,active=true,updated_at=now();
  return true;
end; $$;
revoke all on function public.admin_save_employee_face_template(uuid,double precision[],text,text,text) from public,anon;
grant execute on function public.admin_save_employee_face_template(uuid,double precision[],text,text,text) to authenticated;

create or replace function public.admin_face_enrollment_status()
returns table(employee_id uuid,enrolled boolean,enrolled_at timestamptz)
language plpgsql security definer set search_path=''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_active_admin()) then
    raise exception 'Acesso administrativo necessário.' using errcode='42501';
  end if;
  return query select e.id,(t.employee_id is not null),t.created_at
  from public.employees e left join private.employee_face_templates t on t.employee_id=e.id and t.active=true
  order by e.full_name;
end; $$;
revoke all on function public.admin_face_enrollment_status() from public,anon;
grant execute on function public.admin_face_enrollment_status() to authenticated;

create or replace function public.gate_face_templates()
returns table(employee_id uuid,full_name text,descriptor double precision[])
language plpgsql security definer set search_path=''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_active_gate()) then
    raise exception 'Acesso autorizado da Portaria necessário.' using errcode='42501';
  end if;
  return query select e.id,e.full_name,t.descriptor
  from private.employee_face_templates t join public.employees e on e.id=t.employee_id
  where t.active=true and e.status='active' order by e.full_name;
end; $$;
revoke all on function public.gate_face_templates() from public,anon;
grant execute on function public.gate_face_templates() to authenticated;

create table if not exists public.attendance_punches (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  work_date date not null,
  punch_type text not null default 'entry' check(punch_type='entry'),
  punched_at timestamptz not null default now(),
  match_method text not null check(match_method in('face_match','manual_confirm')),
  match_distance double precision,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique(employee_id,work_date),
  check(match_distance is null or (match_distance>=0 and match_distance<=2))
);
alter table public.attendance_punches enable row level security;
revoke all on public.attendance_punches from anon,authenticated;
grant select,insert on public.attendance_punches to authenticated;
drop policy if exists admins_read_attendance_punches on public.attendance_punches;
create policy admins_read_attendance_punches on public.attendance_punches for select to authenticated
using ((select private.is_active_admin()));
drop policy if exists gate_read_attendance_punches_today on public.attendance_punches;
create policy gate_read_attendance_punches_today on public.attendance_punches for select to authenticated
using ((select private.is_active_gate()) and work_date=(timezone('America/Sao_Paulo',now()))::date);
drop policy if exists gate_insert_attendance_punch_today on public.attendance_punches;
create policy gate_insert_attendance_punch_today on public.attendance_punches for insert to authenticated
with check ((select private.is_active_gate()) and created_by=(select auth.uid())
and work_date=(timezone('America/Sao_Paulo',now()))::date
and exists(select 1 from public.employees e where e.id=employee_id and e.status='active'));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('employee-face-photos','employee-face-photos',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists employee_face_photos_admin_upload on storage.objects;
create policy employee_face_photos_admin_upload on storage.objects for insert to authenticated
with check (bucket_id='employee-face-photos' and (select private.is_active_admin())
and split_part(name,'/',1) ~* '^[0-9a-f-]{36}$');
drop policy if exists employee_face_photos_admin_read on storage.objects;
create policy employee_face_photos_admin_read on storage.objects for select to authenticated
using (bucket_id='employee-face-photos' and (select private.is_active_admin()));

do $$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime')
 and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='attendance_punches') then
  alter publication supabase_realtime add table public.attendance_punches;
 end if;
end; $$;