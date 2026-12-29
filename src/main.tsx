import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, NavLink, Route, Routes } from 'react-router-dom'
import { supabase } from '@/integrations/supabase/client'
import { Customers, Docs, Employees, Expenses, Import, Installations, Login, NewPassword, Overview, Products, Purchases, Reports, Role, Service, Settings, Suppliers, Warranty } from './pages'
import { BarChart3, Building2, ClipboardList, FileText, Hammer, LayoutDashboard, LogOut, Package, Receipt, Settings as SettingsIcon, ShieldCheck, ShoppingCart, Truck, Upload, UserCog, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react'
import './index.css'

const pages: Record<string, React.ReactNode> = {
  Dashboard: <Overview key="d" />, Invoices: <Docs key="i" kind="invoice" />, Quotations: <Docs key="q" kind="quotation" />,
  Customers: <Customers />, Products: <Products />, Payments: <Overview key="p" payments />,
  Installations: <Installations />, Warranty: <Warranty />, Service: <Service />, Suppliers: <Suppliers />, Purchases: <Purchases />, Expenses: <Expenses />, Employees: <Employees />, Reports: <Reports />, Import: <Import />, Settings: <Settings />,
}
const icons: Record<string, LucideIcon> = { Dashboard: LayoutDashboard, Invoices: FileText, Quotations: ClipboardList, Customers: Users, Products: Package, Payments: Wallet, Suppliers: Truck, Purchases: ShoppingCart, Expenses: Receipt, Installations: Hammer, Warranty: ShieldCheck, Service: Wrench, Employees: UserCog, Reports: BarChart3, Import: Upload, Settings: SettingsIcon }
const adminOnly = new Set(['Suppliers', 'Purchases', 'Expenses', 'Employees', 'Reports', 'Import', 'Settings'])
const path = (s: string) => (s === 'Dashboard' ? '/' : `/${s.toLowerCase()}`)

function Connect() {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    let origin = ''
    try { const u = new URL(String(f.get('url')).trim()); origin = u.origin + u.pathname.replace(/\/+$/, '') } catch { return setMsg('That is not a web address. It should look like https://abcdxyz.supabase.co') }
    if (origin.includes('supabase.com')) return setMsg('That is the Supabase dashboard address. Use the Project URL from Project Settings > API, like https://abcdxyz.supabase.co')
    const key = String(f.get('key')).trim()
    setBusy(true); setMsg('Testing the connection…')
    // Plain reachability test (no headers, so the browser cannot block it for CORS). Only a real network failure stops here.
    try { await fetch(origin, { mode: 'no-cors', cache: 'no-store' }) } catch {
      setBusy(false)
      return setMsg(`Your browser cannot reach ${origin}. Check the address for typos and that the project is running in Supabase. If the address is correct, your internet provider may be blocking supabase.co: try a mobile hotspot, a VPN, or set your DNS to 1.1.1.1.`)
    }
    localStorage.setItem('st_url', origin)
    localStorage.setItem('st_key', key)
    location.reload()
  }
  return (
    <form onSubmit={save} className="mx-auto mt-16 flex max-w-md flex-col gap-3 rounded-xl border bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold">Connect to Supabase</h1>
      <p className="text-sm">Paste the Project URL and the anon (publishable) key from Supabase, Project Settings, API. Never paste the secret service_role key. This is stored only in this browser.</p>
      <input className="rounded border px-3 py-2 text-sm" name="url" placeholder="https://xxxx.supabase.co" required />
      <input className="rounded border px-3 py-2 text-sm" name="key" placeholder="anon / publishable key" required />
      <button className="rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50" disabled={busy}>Connect</button>
      <p role="alert" className="text-sm text-red-600">{msg}</p>
    </form>
  )
}

type Profile = { role: string; active: boolean } | null

function App() {
  const [uid, setUid] = useState<string | null | undefined>(supabase ? undefined : null)
  const [recovery, setRecovery] = useState(false)
  const [profile, setProfile] = useState<Profile | undefined>(undefined)
  useEffect(() => {
    const sub = supabase?.auth.onAuthStateChange((event, s) => { if (event === 'PASSWORD_RECOVERY') setRecovery(true); setUid(s?.user.id ?? null) })
    return () => sub?.data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    setProfile(undefined)
    if (uid) supabase!.from('profiles').select('role,active').eq('id', uid).maybeSingle().then(({ data }) => setProfile(data))
  }, [uid])
  if (!supabase) return <Connect />
  if (recovery && uid) return <NewPassword done={() => setRecovery(false)} />
  if (uid === undefined || (uid && profile === undefined)) return <p className="p-6">Loading…</p>
  if (!uid) return <Login />
  const logout = <button className="px-3 py-2 text-left text-sm" onClick={() => supabase!.auth.signOut()}>Log out</button>
  if (!profile?.active) return <div className="p-6"><p>Your account is not activated yet. Ask the administrator.</p>{logout}</div>
  const admin = profile.role === 'admin'
  const sections = Object.keys(pages).filter(s => admin || !adminOnly.has(s))
  return (
    <Role.Provider value={profile.role}>
      <div className="min-h-screen md:flex bg-slate-50 text-slate-900">
        <nav className="print:hidden flex shrink-0 gap-1 overflow-x-auto bg-slate-900 p-3 text-slate-200 md:sticky md:top-0 md:h-screen md:w-60 md:flex-col md:overflow-y-auto">
          <div className="flex items-center gap-2 whitespace-nowrap px-3 py-3 text-base font-semibold text-white"><Building2 size={20} />Sunaina Traders</div>
          {sections.map(s => { const Icon = icons[s]; return (
            <NavLink key={s} to={path(s)} end className={({ isActive }) => `flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm ${isActive ? 'bg-white/15 text-white' : 'hover:bg-white/10'}`}><Icon size={16} />{s}</NavLink>
          ) })}
          <button className="flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm hover:bg-white/10 md:mt-auto" onClick={() => supabase!.auth.signOut()}><LogOut size={16} />Log out</button>
        </nav>
        <main className="min-w-0 flex-1 p-4 md:p-8"><div className="mx-auto max-w-6xl">
          <Routes>
            {sections.map(s => <Route key={s} path={path(s)} element={pages[s]} />)}
            <Route path="*" element={<p>Page not found.</p>} />
          </Routes>
        </div></main>
      </div>
    </Role.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<StrictMode><HashRouter><App /></HashRouter></StrictMode>)
