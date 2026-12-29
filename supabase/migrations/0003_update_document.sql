-- Replace the contents of a draft invoice or an unconverted quotation. Totals are recomputed here.
create function update_document(kind text, doc uuid, h jsonb, items jsonb) returns void language plpgsql security definer set search_path=public as $$
declare tax numeric; sub numeric:=0; it jsonb; a numeric; s numeric; amt numeric; tr numeric:=coalesce((h->>'transport')::numeric,0); inter boolean:=coalesce((h->>'inter_state')::boolean,false); c numeric; ig numeric; tbl text:=kind||'s'; st text; own uuid;
begin
  if not is_staff() or kind not in('invoice','quotation') then raise exception 'not allowed'; end if;
  execute format('select status,created_by from %I where id=$1 for update',tbl) into st,own using doc;
  if st is null or not(is_admin() or own=auth.uid()) then raise exception 'not allowed'; end if;
  if st not in('draft','sent','approved','rejected') then raise exception 'this document can no longer be edited'; end if;
  if coalesce(jsonb_array_length(items),0)=0 then raise exception 'add at least one item'; end if;
  select tax_percent into tax from business_settings; if tax is null then raise exception 'set the tax rate in settings first'; end if;
  execute format('delete from %I where doc_id=$1',kind||'_items') using doc;
  for it in select * from jsonb_array_elements(items) loop
    a:=round((it->>'width_mm')::numeric*(it->>'height_mm')::numeric/92903.04,2); s:=round(a*(it->>'units')::int,2); amt:=round(round(s*(it->>'rate')::numeric,2)); sub:=sub+amt;
    execute format('insert into %I(doc_id,product_id,name,spec,width_mm,height_mm,units,rate,area,total_sft,amount) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',kind||'_items')
      using doc,(it->>'product_id')::uuid,it->>'name',it->>'spec',(it->>'width_mm')::numeric,(it->>'height_mm')::numeric,(it->>'units')::int,(it->>'rate')::numeric,a,s,amt;
  end loop;
  c:=case when inter then 0 else round(sub*tax/200,2) end; ig:=case when inter then round(sub*tax/100,2) else 0 end;
  execute format('update %I set customer_id=$1,due=$2,details=$3,transport=$4,tax_percent=$5,inter_state=$6,subtotal=$7,cgst=$8,sgst=$8,igst=$9,total=$10 where id=$11',tbl)
    using (h->>'customer_id')::uuid,(h->>'due')::date,coalesce(h->'details','{}'),tr,tax,inter,sub,c,ig,sub+tr+2*c+ig,doc;
end$$;
revoke execute on function update_document(text,uuid,jsonb,jsonb) from public, anon;
grant execute on function update_document(text,uuid,jsonb,jsonb) to authenticated;
