create table installations(id uuid primary key default gen_random_uuid(), customer_id uuid not null references customers, invoice_id uuid references invoices, address text, assigned_to uuid references profiles, scheduled_on date, completed_on date, status text not null default 'not_scheduled' check(status in('not_scheduled','scheduled','in_progress','completed','delayed','cancelled')), notes text, created_by uuid not null default auth.uid() references profiles, created_at timestamptz not null default now());
create table warranties(id uuid primary key default gen_random_uuid(), customer_id uuid not null references customers, invoice_id uuid references invoices, product_name text not null, project text, start_date date not null, months int not null check(months>0), end_date date not null, notes text, created_by uuid not null default auth.uid() references profiles, created_at timestamptz not null default now());
create table service_requests(id uuid primary key default gen_random_uuid(), customer_id uuid not null references customers, invoice_id uuid references invoices, project text, category text, description text not null check(btrim(description)<>''), priority text not null default 'medium' check(priority in('low','medium','high')), assigned_to uuid references profiles, status text not null default 'open' check(status in('open','assigned','in_progress','resolved','closed')), resolved_on date, created_by uuid not null default auth.uid() references profiles, created_at timestamptz not null default now());
create index on installations(scheduled_on); create index on warranties(end_date); create index on service_requests(status);

create function ops_guard() returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and not is_admin() and (new.assigned_to is distinct from old.assigned_to or new.customer_id<>old.customer_id) then raise exception 'only an admin can change the customer or assignment'; end if;
  if tg_op='INSERT' and not is_admin() and new.assigned_to is not null then raise exception 'only an admin can assign work'; end if;
  if tg_table_name='installations' then
    if new.status='completed' and new.completed_on is null then new.completed_on:=current_date; end if;
  else
    if new.status in('resolved','closed') and new.resolved_on is null then new.resolved_on:=current_date; end if;
  end if;
  return new; end$$;
create trigger g before insert or update on installations for each row execute function ops_guard();
create trigger g before insert or update on service_requests for each row execute function ops_guard();
create function warranty_end() returns trigger language plpgsql as $$begin new.end_date:=(new.start_date+make_interval(months=>new.months))::date; return new; end$$;
create trigger e before insert or update on warranties for each row execute function warranty_end();

alter table installations enable row level security; alter table warranties enable row level security; alter table service_requests enable row level security;
create policy r on installations for select using(is_staff());
create policy i on installations for insert with check(is_staff());
create policy u on installations for update using(is_admin() or (is_staff() and (assigned_to=auth.uid() or created_by=auth.uid()))) with check(is_staff());
create policy r on service_requests for select using(is_staff());
create policy i on service_requests for insert with check(is_staff());
create policy u on service_requests for update using(is_admin() or (is_staff() and (assigned_to=auth.uid() or created_by=auth.uid()))) with check(is_staff());
create policy r on warranties for select using(is_staff());
create policy i on warranties for insert with check(is_staff());
create policy u on warranties for update using(is_admin()) with check(is_admin());
grant select,insert,update on installations,warranties,service_requests to authenticated;
