/**
 * Preview calculations in exact integer arithmetic (no floating-point drift). They mirror the database,
 * which is the source of truth when a document is saved. Rounding is half-up, like PostgreSQL numeric.
 *
 * Same method as the reference quotation sheet: Area and Total SFT are shown to 2 decimals, but
 * Total Value = exact area x units x rate, rounded to whole rupees (e.g. 1630 x 1420 mm at Rs 510 = 12706).
 */
const roundDiv = (n: bigint, d: bigint) => (2n * n + d) / (2n * d)
const hundredths = (v: number) => BigInt(Math.round(v * 100))
const AREA = 9290304n // (hundredths of mm)^2 per hundredth of SFT

/** Convert a typed measurement to millimetres (2 decimals). */
export const toMm = (value: number, unit: 'mm' | 'ft') => (unit === 'ft' ? Math.round(value * 30480) / 100 : value)

export function calcItem(wMm: number, hMm: number, units: number, rate: number) {
  if (![wMm, hMm, units, rate].every(Number.isFinite) || wMm <= 0 || hMm <= 0 || units <= 0 || rate < 0) return { area: 0, totalSft: 0, amount: 0 }
  const wh = hundredths(wMm) * hundredths(hMm)
  const u = BigInt(Math.round(units))
  return {
    area: Number(roundDiv(wh, AREA)) / 100,
    totalSft: Number(roundDiv(wh * u, AREA)) / 100,
    amount: Number(roundDiv(wh * u * hundredths(rate), AREA * 10000n)),
  }
}

export function calcTotals(amounts: number[], transport: number, taxPercent: number, interState = false, discount = 0) {
  const num = (v: number) => Math.round(v * 100)
  const sub = amounts.reduce((s, a) => s + num(a), 0)
  const disc = Math.min(Math.max(num(discount || 0), 0), sub)
  const base = sub - disc
  const t = num(taxPercent || 0)
  const round = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d))
  const half = interState ? 0 : round(base * t, 20000)
  const igst = interState ? round(base * t, 10000) : 0
  const total = base + num(transport || 0) + 2 * half + igst
  const r = (x: number) => x / 100
  // Transport is not taxed (same as the original app).
  return { subtotal: r(sub), discount: r(disc), taxable: r(base), cgst: r(half), sgst: r(half), igst: r(igst), total: r(total) }
}
