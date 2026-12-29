import { expect, test } from 'vitest'
import { calcItem, calcTotals, toMm } from './billing'

test('matches the legacy sample quotation', () => {
  const items = [calcItem(1630, 1420, 1, 510), calcItem(1240, 970, 1, 510), calcItem(630, 525, 1, 510)]
  expect(items.map(i => i.area)).toEqual([24.91, 12.95, 3.56])
  expect(items.map(i => i.amount)).toEqual([12706, 6603, 1816])
  expect(calcTotals(items.map(i => i.amount), 500, 18)).toMatchObject({ subtotal: 21125, cgst: 1901.25, sgst: 1901.25, total: 25427.5 })
})
test('uses IGST between states', () => {
  expect(calcTotals([1000], 0, 18, true)).toMatchObject({ cgst: 0, sgst: 0, igst: 180, total: 1180 })
})

test('feet convert to mm and give the same area', () => {
  expect(toMm(5, 'ft')).toBe(1524)
  expect(toMm(4, 'ft')).toBe(1219.2)
  expect(toMm(5.35, 'ft')).toBe(1630.68)
  expect(toMm(1630, 'mm')).toBe(1630)
  expect(calcItem(toMm(5, 'ft'), toMm(4, 'ft'), 1, 510)).toEqual({ area: 20, totalSft: 20, amount: 10200 })
})
test('matches the printed reference sheet', () => {
  expect(calcItem(1630, 1420, 1, 510)).toEqual({ area: 24.91, totalSft: 24.91, amount: 12706 })
  expect(calcItem(1240, 970, 1, 510)).toEqual({ area: 12.95, totalSft: 12.95, amount: 6603 })
})
