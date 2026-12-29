// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

const DATA: Record<string, unknown[]> = { customers: [{ id: 'c1', name: 'A' }], products: [{ id: 'p1', code: 'P', name: 'Window', spec: '5mm', rate: 510 }], business_settings: [{ id: 1, tax_percent: 18 }] }
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { rpc: vi.fn(), from: (t: string) => { const q: any = { select: () => q, order: () => Promise.resolve({ data: DATA[t] ?? [], error: null }) }; return q } },
}))
import { NewDoc } from '@/pages'
afterEach(cleanup)

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const total = () => screen.getByTestId('grand-total').textContent

test('every input changes the grand total', async () => {
  render(<NewDoc kind="invoice" done={() => {}} />)
  await screen.findByRole('option', { name: /Window/ })
  fireEvent.change(screen.getByLabelText(/^Product/), { target: { value: 'p1' } })
  type('Width (mm)', '1630'); type('Height (mm)', '1420')
  expect(screen.getByTestId('line-0').textContent).toBe('₹12,706.00')
  expect(total()).toBe('₹14,993.08')
  type('Units', '2')
  expect(total()).toBe('₹29,986.16')
  type('Rate per SFT', '600')
  expect(screen.getByTestId('line-0').textContent).toBe('₹29,897.00')
  type('Units', '1'); type('Rate per SFT', '510')
  type('Transport (₹)', '500')
  expect(total()).toBe('₹15,493.08')
  type('Discount (₹)', '704')
  expect(total()).toBe('₹14,662.36')
  fireEvent.click(screen.getByLabelText(/Inter-state/))
  expect(screen.getByTestId('igst').textContent).toBe('₹2,160.36')
  expect(total()).toBe('₹14,662.36')
  fireEvent.click(screen.getByText('+ Add item'))
  const at = (label: string, n: number, value: string) => fireEvent.change(screen.getAllByLabelText(label)[n], { target: { value } })
  at('Width (mm)', 1, '1000'); at('Height (mm)', 1, '1000'); at('Rate per SFT', 1, '510')
    expect(screen.getByTestId('line-1').textContent).toBe('₹5,490.00')
  expect(total()).toBe('₹21,140.56')
})

test('an item can be entered in feet', async () => {
  render(<NewDoc kind="quotation" done={() => {}} />)
  await screen.findByRole('option', { name: /Window/ })
  type('Width (mm)', '1524'); type('Height (mm)', '1219.2'); type('Rate per SFT', '510')
  expect(screen.getByTestId('line-0').textContent).toBe('₹10,200.00')
  fireEvent.click(screen.getByRole('button', { name: 'ft' }))
  expect((screen.getByLabelText('Width (ft)') as HTMLInputElement).value).toBe('5')
  expect((screen.getByLabelText('Height (ft)') as HTMLInputElement).value).toBe('4')
  expect(screen.getByTestId('line-0').textContent).toBe('₹10,200.00')
  type('Width (ft)', '6')
  expect(screen.getByTestId('line-0').textContent).toBe('₹12,240.00')
  fireEvent.click(screen.getByRole('button', { name: 'mm' }))
  expect((screen.getByLabelText('Width (mm)') as HTMLInputElement).value).toBe('1828.8')
})
