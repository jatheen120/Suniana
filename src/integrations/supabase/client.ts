import { createClient } from '@supabase/supabase-js'
const saved = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
// Environment values (hosted build) win; otherwise use what was entered on the connect screen.
const url = import.meta.env.VITE_SUPABASE_URL || saved('st_url')
const key = import.meta.env.VITE_SUPABASE_ANON_KEY || saved('st_key')
/** null until configured */
export const supabase = url && key ? createClient(url, key) : null
