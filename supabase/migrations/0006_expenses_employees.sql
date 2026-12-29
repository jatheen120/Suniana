create table expenses(id uuid primary key default gen_random_uuid(), title text not null check(btrim(title)<>''), category text not null check(category in('Salary','Rent','Electricity','Transport','Maintenance','Office','Marketing','Installation','Other')), amount numeric(14,2) not null check(amount>0), date date not null default current_date, method text not null default 'cash' check(method in('cash','upi','bank','cheque','other')), description text, status text not null default 'active' check(status in('active','void')), void_reason text, voided_by uuid references profiles, voided_at timestamptz, created_by uuid not null default auth.uid() references profiles, created_at timestamptz not null default now());
create index on expenses(date);
alter table expenses enable row level security;
create policy r on expenses for select using(is_admin());
create policy i on expenses for insert with check(is_admin());
create policy u on expenses for update using(is_admin() and status='active') with check(is_admin() and status='active');
grant select on expenses to authenticated;
grant insert(title,category,amount,date,method,description), update(title,category,amount,date,method,description) on expenses to authenticated;
create function void_expense(x uuid, why text) returns void language plpgsql security definer set search_path=public as $$
begin if not is_admin() then raise exception 'not allowed'; end if;
  if btrim(coalesce(why,''))='' then raise exception 'a reason is required'; end if;
  update expenses set status='void',void_reason=why,voided_by=auth.uid(),voided_at=now() where id=x and status='active'; if not found then raise exception 'not found or already void'; end if; end$$;
revoke execute on function void_expense(uuid,text) from public, anon;
grant execute on function void_expense(uuid,text) to authenticated;

alter table profiles add column phone text, add column job_title text;
create function keep_one_admin() returns trigger language plpgsql as $$
begin if old.role='admin' and old.active and (new.role<>'admin' or not new.active) and not exists(select 1 from profiles where id<>old.id and role='admin' and active) then raise exception 'there must be at least one active admin'; end if; return new; end$$;
create trigger keep_admin before update on profiles for each row execute function keep_one_admin();
