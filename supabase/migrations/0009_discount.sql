-- Invoice-level discount, read from details->>'discount'. Tax is charged on the amount after discount; transport is not taxed.
-- Imported legacy documents keep their original figures.
create function apply_discount() returns trigger language plpgsql as $$
declare dsc numeric:=coalesce(nullif(new.details->>'discount','')::numeric,0); base numeric; c numeric; ig numeric;
begin
  if coalesce(new.details->>'imported','')='true' then return new; end if;
  if tg_op='INSERT' and new.subtotal=0 then return new; end if;
  if dsc<0 or dsc>new.subtotal then raise exception 'invalid discount'; end if;
  base:=new.subtotal-dsc;
  if new.inter_state then ig:=round(base*new.tax_percent/100,2); c:=0; else c:=round(base*new.tax_percent/200,2); ig:=0; end if;
  new.cgst:=c; new.sgst:=c; new.igst:=ig; new.total:=base+new.transport+2*c+ig; return new;
end$$;
create trigger discount before insert or update of subtotal,transport,tax_percent,inter_state,details on invoices for each row execute function apply_discount();
create trigger discount before insert or update of subtotal,transport,tax_percent,inter_state,details on quotations for each row execute function apply_discount();
