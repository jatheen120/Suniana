-- Supabase grants new tables and functions to anon/authenticated by default. Reset to an explicit allow-list.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant select on profiles,business_settings,customers,products,quotations,invoices,quotation_items,invoice_items,payments,stock_movements,suppliers,purchases,purchase_items,supplier_payments,expenses,installations,warranties,service_requests,invoice_summary,purchase_summary to authenticated;
grant insert,update,delete on customers to authenticated;
grant update on profiles,business_settings to authenticated;
grant insert(code,name,profile,series,category,glass,spec,rate,min_stock), update(code,name,profile,series,category,glass,spec,rate,min_stock) on products to authenticated;
grant insert,update on suppliers,installations,warranties,service_requests to authenticated;
grant insert(title,category,amount,date,method,description), update(title,category,amount,date,method,description) on expenses to authenticated;
grant execute on function is_staff(),is_admin(),create_document(text,jsonb,jsonb),update_document(text,uuid,jsonb,jsonb),finalize_invoice(uuid),record_payment(uuid,numeric,text,uuid,text,date),reverse_payment(uuid),cancel_invoice(uuid),convert_quotation(uuid),set_quotation_status(uuid,text),adjust_stock(uuid,numeric,text),create_purchase(jsonb,jsonb),confirm_purchase(uuid),cancel_purchase(uuid),record_supplier_payment(uuid,numeric,text,uuid,text),void_expense(uuid,text),import_legacy_document(text,jsonb) to authenticated;
