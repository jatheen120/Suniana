# Handover
## Status
Core system complete and verified (see Testing). Not built: customer portal, notification inbox, receipt attachments, item-level discounts, direct PDF download, shadcn/TanStack Query/React Hook Form/Zod refactor, edit/delete of non-draft documents (by design: cancel and reverse).
## Testing
`npm test`: 12 tests (PGlite: money, stock, purchases, expenses, operations, legacy import, discount, privileges). A full run against real Postgres 16 + PostgREST 12 (Supabase default privileges mimicked) passed ~60 checks as admin, employee and anonymous. The React UI has not been clicked through in a browser.
## Latest (0011)
Item value = exact area x units x rate rounded to whole rupees (matches the printed reference sheet: 1630x1420 @510 = 12706). Invoices are final on creation/conversion and deduct stock; final invoices can be edited with stock reconciled. Items have code, glass, floor, pos. Settings has website, email, branches. Per-item mm/ft input (ft converted to mm before saving). 19 tests.
## Database
supabase/migrations/0001-0010; supabase/setup_all.sql is all of them concatenated (regenerate with `cat supabase/migrations/*.sql > supabase/setup_all.sql`).
## Setup
See DEPLOY.md.

## Structure
src/{main.tsx,lib,utils,integrations/supabase}, supabase/migrations (empty), docs, legacy

## Environment
VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (anon key only, never service-role). No credentials supplied yet.

## Run
npm install, npm run dev, npm test, npm run build

## Next steps
1. Owner follows DEPLOY.md and reports problems from real use.
2. Optional features listed under Status.

## Open questions for the owner
- Real GSTIN, phone, address?
- Is transport taxable? (Legacy: no.) Ask an accountant.
- Should invoices deduct SFT stock for made-to-order windows?

## Known issues / errors
See the legacy problems in docs/ANALYSIS.md.
