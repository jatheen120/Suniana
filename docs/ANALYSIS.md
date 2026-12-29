# Analysis of legacy/billing.html
Single file (1415 lines): vanilla JS, jsPDF + html2canvas, data in localStorage.

## Features
Dashboard, invoices (filter, view, print, PDF, WhatsApp, mark paid), estimations (same, plus convert), customers, products and add stock, payments summary, JSON backup/restore.

## Data (keys prefixed st3_)
- products: id, code, name, profile, series, category, glass, spec, price, stock, desc
- customers: id, name, phone, email, city, addr
- invoices / estimations: id (INV-001 / EST-001), custId, project, contact, date, due, site, mktp, ref, profile, series, gasket, floor, status, paidOn, transport, items[], subtotal, cgst, sgst, total, notes
- items: prodId, code, name, wMm, hMm, units, rate, glass, spec, area, totalSft, totalVal
- invCounter, estCounter, init

## Calculations
area = round2(w*h in ft); totalSft = round2(area*units); amount = round(totalSft*rate);
CGST 9% and SGST 9% on item amounts only; total = subtotal + transport + taxes.

## Problems and migration risks
- Legacy factor is 0.00328084; the new code uses 1/304.8 as specified. Rare rounding-boundary differences are possible, so import stored values and never recompute history.
- Converting a quotation twice creates duplicate invoices.
- Stock is never deducted by invoices, so legacy stock quantities need a physical count.
- Revenue chart has hardcoded Jan-Apr figures.
- No payment records: only status and paidOn. Import paid invoices as one payment flagged "legacy".
- GSTIN "1234" and phone "1234567890" are placeholders.
- loadDB seeds 9 products, 2 customers, 1 estimation: ask before importing these.
- Restore does not validate records.

## Recommended schema
profiles, employees, customers, suppliers, products, quotations, quotation_items, invoices, invoice_items, payments (append-only, reversals), stock_movements, purchases, purchase_items, supplier_payments, expenses, installations, warranties, service_requests, notifications, business_settings, audit_logs, document_sequences, import_map (legacy id to UUID, unique).
Money numeric(14,2); SFT numeric(12,2). invoices.quotation_id unique. Invoice items snapshot name, rate and tax.

## Plan
1 setup; 2 schema, auth, RLS, RPCs; 3 core modules; 4 inventory and purchases; 5 operations; 6 reports and integrations; 7 import and testing. Customer portal last.
