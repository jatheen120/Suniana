# Sunaina Traders: setup and deployment

## Step 1. Supabase (about 15 minutes)
1. Go to supabase.com and create a New project. Save the database password. Choose the region nearest you.
2. SQL Editor > New query. Paste the whole of `supabase/setup_all.sql` and press Run. It must say Success.
3. Authentication > Sign In / Providers (or Settings): turn OFF "Allow new users to sign up".
4. Authentication > Users > Add user > Create new user. Enter your email and a strong password, and tick auto-confirm.
5. SQL Editor, run this with your email: `update profiles set role='admin', active=true where name='your@email.com';`
6. Project Settings > API: copy the Project URL and the anon (publishable) key. Never use or share the service_role (secret) key.

## Quick start: double-click file (no installs)
Open `sunaina-traders.html` in Chrome or Edge. The first time it asks for the Project URL and anon key from Step 1. Paste them and log in. Use this to try the system on one computer. For staff on several devices, use Step 2.

## Step 2. Put the app online
### Option A: no software to install (GitHub + Vercel)
1. Create a free GitHub account and a new private repository. Upload all files from the zip (not the zip itself).
2. On vercel.com, sign in with GitHub > Add New Project > pick the repository. It detects Vite automatically.
3. Before deploying, open Environment Variables. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` with the two values from Step 1.
4. Deploy. You get an address such as https://something.vercel.app.

### Option B: from your computer
Install Node.js 22 or newer, then in the project folder run `npm install`. Copy `.env.example` to `.env` and fill in the two values. Run `npm run build`, and drag the `dist` folder onto app.netlify.com/drop.

## Step 3. Password reset setting
Supabase > Authentication > URL Configuration. Set Site URL to your address and add it under Redirect URLs.

## Step 4. First use
1. Log in. Settings: business name, address, phone, GSTIN, GST % (nothing can be billed until this is set), terms, UPI ID. Use the real GSTIN and phone.
2. Optional: Import, choose the file from the old app's "Backup Data to File". Do this before creating new invoices. Delete the old app's demo customers and products first, or remove them afterwards.
3. Check stock: the old app never deducted stock. Use Products > Stock to correct quantities, with a reason.
4. Add employees: Supabase > Authentication > Users > Add user, then Employees page: tick Active (role employee by default).

## Step 5. Check before real use
Create a quotation and compare its total with the old app. Approve it, convert it, finalize the invoice (stock drops), record a part payment, print it, reverse the payment, cancel the invoice (stock returns). Log in as an employee and confirm Suppliers, Purchases, Expenses, Reports and Settings are not visible.

## Backups
Keep `legacy/billing.html` and your old backup file. In Supabase, check Database > Backups for your plan. Export reports as CSV or Excel regularly.

## Known limits
No customer portal, no saved notification inbox (the dashboard shows live alerts), no expense receipt attachments, no item-level discounts, no automatic WhatsApp sending (it opens WhatsApp with a message; attach the PDF yourself), PDF is done with the browser's Print / Save as PDF.

## If Supabase is blocked on your internet
Symptom: "cannot reach supabase.co" on your broadband but it works on a mobile hotspot. Fix: host the app on Vercel (Option A). `vercel.json` already forwards `https://YOUR-APP.vercel.app/sb/...` to your Supabase project, so your browser only talks to vercel.app. Then use this as the Project URL (on the connect screen, or as VITE_SUPABASE_URL): `https://YOUR-APP.vercel.app/sb`. If your project address is different from the one in `vercel.json`, edit the destination there first.

## Updating an existing setup
If you already ran `setup_all.sql` earlier, do NOT run it again. Run only `update_0011.sql` (the newest changes: reference-sheet format, automatic stock, editable invoices) in the Supabase SQL Editor, then use the new `sunaina-traders.html`.
