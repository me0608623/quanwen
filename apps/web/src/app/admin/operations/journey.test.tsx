import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { JourneyStats } from './journey';

vi.mock('@/lib/api', () => ({ api: {} }));

it('reports pending reviews separately and distinguishes no cohort from a zero rate', () => {
  render(<JourneyStats data={{
    since: '2026-01-01', today: '2026-01-30', d7From: '2025-12-31', d7To: '2026-01-29',
    opened: 8, submitted: 4, ongoing: 4, valid: 2, rejected: 1,
    untouched: 0, early: 0, halfway: 0, filled: 0, eligible: 0, returning: 0,
  }}/>);
  for (const value of ['50.0%', '0.0%', '66.7%', '—']) expect(screen.getByText(value)).toBeTruthy();
  expect(screen.getByText(/待審 1 份/)).toBeTruthy();
});
