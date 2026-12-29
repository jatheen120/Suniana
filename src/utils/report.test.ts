import { expect, test } from 'vitest'
import { rangeFor, toCsv } from './report'

test('csv escapes quotes and blocks formulas', () => {
  expect(toCsv(['a'], [['x"y'], ['=1+1'], ['-5'], [null]])).toBe('"a"\n"x""y"\n"\'=1+1"\n"-5"\n""')
})
test('date presets', () => {
  const d = new Date(2026, 11, 23) // Wednesday
  expect(rangeFor('month', d)).toEqual(['2026-12-01', '2026-12-23'])
  expect(rangeFor('week', d)).toEqual(['2026-12-21', '2026-12-23'])
  expect(rangeFor('year', d)).toEqual(['2026-01-01', '2026-12-23'])
})
