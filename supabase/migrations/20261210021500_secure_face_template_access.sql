grant select,insert,update on private.employee_face_templates to authenticated;
drop policy if exists gate_read_employee_face_templates on private.employee_face_templates;
create policy gate_read_employee_face_templates on private.employee_face_templates for select to authenticated
using ((select private.is_active_gate()) and active=true);
create or replace function public.admin_save_employee_face_template(p_employee_id uuid,p_descriptor double precision[],p_model_version text,p_photo_path text,p_consent_notice_version text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if (select auth.uid()) is null or not (select private.is_active_admin()) then raise exception 'Acesso administrativo necessário.' using errcode='42501'; end if;
 if cardinality(p_descriptor)<>128 then raise exception 'Modelo facial inválido.' using errcode='22023'; end if;
 if not exists(select 1 from public.employees e where e.id=p_employee_id and e.status='active') then raise exception 'Colaborador ativo não encontrado.' using errcode='P0002'; end if;
 if p_photo_path not like p_employee_id::text||'/%' or not exists(select 1 from storage.objects o where o.bucket_id='employee-face-photos' and o.name=p_photo_path) then raise exception 'A foto de referência não foi armazenada corretamente.' using errcode='23514'; end if;
 insert into private.employee_face_templates(employee_id,descriptor,model_version,photo_path,consent_notice_version,consent_recorded_at,enrolled_by,active,updated_at)
 values(p_employee_id,p_descriptor,p_model_version,p_photo_path,p_consent_notice_version,now(),(select auth.uid()),true,now())
 on conflict(employee_id) do update set descriptor=excluded.descriptor,model_version=excluded.model_version,photo_path=excluded.photo_path,consent_notice_version=excluded.consent_notice_version,consent_recorded_at=excluded.consent_recorded_at,enrolled_by=excluded.enrolled_by,active=true,updated_at=now();
 return true;
end; $$;
create or replace function public.admin_face_enrollment_status()
returns table(employee_id uuid,enrolled boolean,enrolled_at timestamptz) language plpgsql security invoker set search_path='' as $$
begin
 if (select auth.uid()) is null or not (select private.is_active_admin()) then raise exception 'Acesso administrativo necessário.' using errcode='42501'; end if;
 return query select e.id,(t.employee_id is not null),t.created_at from public.employees e left join private.employee_face_templates t on t.employee_id=e.id and t.active=true order by e.full_name;
end; $$;
create or replace function public.gate_face_templates()
returns table(employee_id uuid,full_name text,descriptor double precision[]) language plpgsql security invoker set search_path='' as $$
begin
 if (select auth.uid()) is null or not (select private.is_active_gate()) then raise exception 'Acesso autorizado da Portaria necessário.' using errcode='42501'; end if;
 return query select e.id,e.full_name,t.descriptor from private.employee_face_templates t join public.employees e on e.id=t.employee_id where t.active=true and e.status='active' order by e.full_name;
end; $$;