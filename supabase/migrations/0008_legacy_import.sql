-- Admin-only. Keeps the old numbers, dates and amounts. Does not move stock. Safe to repeat (existing numbers are skipped).
create function import_legacy_document(kind text, d jsonb) returns text language plpgsql security definer set search_path=public as $$
declare docid uuid:=gen_random_uuid(); num text:=d->>'number'; sub numeric:=(d->>'subtotal')::numeric; cg numeric:=coalesce((d->>'cgst')::numeric,0); sg numeric:=coalesce((d->>'sgst')::numeric,0); tr numeric:=coalesce((d->>'transport')::numeric,0); tot numeric:=(d->>'total')::numeric; its jsonb:=d->'items'; it jsonb; isum numeric:=0; st text; n int; tbl text:=kind||'s'; ex boolean; lstat text:=lower(coalesce(d->>'status',''));
begin
  if not is_admin() then raise exception 'not allowed'; end if;
  if kind not in('invoice','quotation') then raise exception 'bad kind'; end if;
  if num is null or num !~ '^(INV|EST)-[0-9]+$' then raise exception 'unexpected number %',num; end if;
  execute format('select exists(select 1 from %I where number=$1)',tbl) into ex using num; if ex then return 'duplicate'; end if;
  if coalesce(jsonb_array_length(its),0)=0 then raise exception 'no items'; end if;
  for it in select * from jsonb_array_elements(its) loop isum:=isum+(it->>'amount')::numeric; end loop;
  if abs(sub-isum)>1 or abs(tot-(sub+tr+cg+sg))>1 then raise exception 'totals do not match the items'; end if;
  st:=case when kind='invoice' then 'final' when lstat='approved' then 'approved' when lstat='rejected' then 'rejected' else 'sent' end;
  execute format('insert into %I(id,number,customer_id,date,due,details,status,subtotal,transport,tax_percent,inter_state,cgst,sgst,igst,total,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,$11,$12,0,$13,$14)',tbl)
    using docid,num,(d->>'customer_id')::uuid,(d->>'date')::date,(d->>'due')::date,coalesce(d->'details','{}'),st,sub,tr,case when sub>0 then round((cg+sg)*100/sub,2) else 0 end,cg,sg,tot,auth.uid();
  for it in select * from jsonb_array_elements(its) loop
    execute format('insert into %I(doc_id,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',kind||'_items')
      using docid,(it->>'product_id')::uuid,it->>'name',it->>'spec',(it->>'width_mm')::numeric,(it->>'height_mm')::numeric,(it->>'units')::int,(it->>'rate')::numeric,(it->>'area')::numeric,(it->>'total_sft')::numeric,(it->>'amount')::numeric;
  end loop;
  if kind='invoice' and lstat='paid' then
    insert into payments(invoice_id,amount,paid_on,method,reference,key,recorded_by) values(docid,tot,coalesce((d->>'paid_on')::date,(d->>'date')::date),'other','Imported from old app',md5('legacy-pay-'||num)::uuid,auth.uid()); end if;
  n:=substring(num from '[0-9]+')::int;
  update counters set last=greatest(last,n) where counters.kind=import_legacy_document.kind;
  return 'imported';
end$$;
revoke execute on function import_legacy_document(text,jsonb) from public, anon;
grant execute on function import_legacy_document(text,jsonb) to authenticated;
