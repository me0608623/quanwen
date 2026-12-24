import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PairedSummary } from './paired-summary';

const base = {
  n: 42,
  spearmanR: 0.5,
  pearsonCI: [0.2, 0.7] as [number, number],
};

describe('PairedSummary', () => {
  it('shows Pearson interval and rho', () => {
    render(<PairedSummary data={base} />);
    expect(screen.getByText(/0\.200 – 0\.700/)).toBeTruthy();
    expect(screen.getByText('0.500')).toBeTruthy();
  });

  it('renders zero rho', () => {
    render(<PairedSummary data={{ ...base, spearmanR: 0, pearsonCI: null }} />);
    expect(screen.getByText('0.000')).toBeTruthy();
  });

  it('warns for small n', () => {
    render(<PairedSummary data={{ ...base, n: 12 }} />);
    expect(screen.getByText(/n < 30/)).toBeTruthy();
  });

  it('omits paired t test when paired is null', () => {
    render(<PairedSummary data={{ ...base, paired: null }} />);
    expect(screen.queryByRole('button', {name:'配對 t 檢定'})).toBeNull();
    expect(screen.getByText(/同一尺度/)).toBeTruthy();
  });

  it('shows p for paired test', () => {
    render(
      <PairedSummary
        data={{
          ...base,
          paired: { difference: 1.2, t: 2.5, df: 41, p: 0.0163, dz: 0.4, ci: [0.3, 2.1] },
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button',{name:'配對 t 檢定'}));
    expect(screen.getByText(/p\s*=/)).toBeTruthy();
  });
});
