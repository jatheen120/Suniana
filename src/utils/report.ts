/** Cells starting with = + - @ could run as formulas in Excel, so they are prefixed. */
export const csvCell = (v: unknown) => {
  let t = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(t) && Number.isNaN(Number(t))) t = "'" + t
  return `"${t.replace(/"/g, '""')}"`
}
export const toCsv = (head: string[], rows: unknown[][]) => [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n')

export function saveCsv(name: string, head: string[], rows: unknown[][]) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([toCsv(head, rows)], { type: 'text/csv' }))
  a.download = `${name}.csv`
  a.click()
}
export async function saveXlsx(name: string, head: string[], rows: unknown[][]) {
  const X = await import('xlsx')
  const book = X.utils.book_new()
  X.utils.book_append_sheet(book, X.utils.aoa_to_sheet([head, ...rows]), 'Report')
  X.writeFile(book, `${name}.xlsx`)
}

export type Preset = 'all' | 'today' | 'week' | 'month' | 'year'
export function rangeFor(p: Preset, now = new Date()): [string, string] {
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10)
  const t = iso(now)
  if (p === 'today') return [t, t]
  if (p === 'week') { const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [iso(d), t] }
  if (p === 'month') return [t.slice(0, 8) + '01', t]
  if (p === 'year') return [t.slice(0, 5) + '01-01', t]
  return ['0000-01-01', '9999-12-31']
}
