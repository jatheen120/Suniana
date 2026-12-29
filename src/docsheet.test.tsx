// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }))
import { DocSheet } from '@/pages'
afterEach(cleanup)

const items = [
  { id: '1', code: 'SW', name: 'Window', floor: 'Ground Floor', width_mm: 1630, height_mm: 1420, area: 24.91, units: 1, rate: 510, total_sft: 24.91, amount: 12706, glass: '5mm Clear', spec: '3 Track 2 Panel With SS Mesh' },
  { id: '2', code: 'SW', name: 'Window', floor: 'Ground Floor', width_mm: 1240, height_mm: 970, area: 12.95, units: 1, rate: 510, total_sft: 12.95, amount: 6603, glass: '5mm Clear', spec: '3 Track 2 Panel With SS Mesh' },
]
const doc = { number: 'EST-001', date: '2025-09-16', due: '2025-09-22', subtotal: 19309, transport: 0, cgst: 1737.81, sgst: 1737.81, igst: 0, total: 22784.62, details: { project: 'Near Indus School', site: 'Completed', marketing: 'Mr.Rama Krishna', series: '108', profile: 'Simta Astrix', colour: 'White', gasket: 'BLACK GASKET' } }
const props = { kind: 'quotation', doc, items, c: { name: 'Mr.Venkateswarlu', phone: '9849085519' }, paid: 0, due: 0, qr: '' }

test('header comes from settings and nothing is invented', () => {
  render(<DocSheet {...props} s={{ name: 'Sunaina Traders', phone: '9000000000', address: 'Kurnool', gst_number: 'GST-TEST' }} />)
  expect(screen.getByText('Sunaina Traders')).toBeTruthy()
  expect(screen.getByText('QUOTATION')).toBeTruthy()
  expect(screen.getByText('Kurnool')).toBeTruthy()
  expect(screen.getByText('GST NO: GST-TEST')).toBeTruthy()
  expect(screen.getByText('Ground Floor')).toBeTruthy()
  expect(screen.getByText('12706')).toBeTruthy()
  expect(screen.getByText('16-09-2025')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/wento/i)
})
test('blank settings leave address and GST blank', () => {
  render(<DocSheet {...props} s={{}} />)
  expect(screen.getByText('Sunaina Traders')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/GST NO|Branches|Kurnool/)
})
