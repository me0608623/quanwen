import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelCheck } from './model-check';

describe('ModelCheck', () => {
  it('flags VIF >= 5 in amber as a heuristic warning', () => {
    const html = renderToStaticMarkup(
      <ModelCheck rows={[{ title: '年齡', vif: 12.3456, standardError: 0.5, ci95: [0.2, 1.5] }]} />,
    );
    expect(html).toContain('12.346');
    expect(html).toContain('border-amber-300');
    expect(html).toContain('VIF ≥ 5');
    expect(html).toContain('重疊');
  });

  it('distinguishes zero SE (perfect fit, no CI) from null SE', () => {
    const html = renderToStaticMarkup(
      <ModelCheck
        rows={[
          { title: '完全擬合列', vif: 1, standardError: 0, ci95: null },
          { title: '缺失列', vif: 1, standardError: null, ci95: null },
        ]}
      />,
    );
    expect(html).toContain('SE = 0.000');
    expect(html).toContain('SE = —');
    expect(html).toContain('沒有可估計的信賴區間');
  });

  it('renders a signed 95% CI with fixed decimals', () => {
    const html = renderToStaticMarkup(
      <ModelCheck rows={[{ title: '劑量', vif: 1.2, standardError: 0.25, ci95: [-0.5, 2] }]} />,
    );
    expect(html).toContain('[-0.500, 2.000]');
  });

  it('returns null for an empty model or rows without VIF', () => {
    expect(renderToStaticMarkup(<ModelCheck rows={[]} />)).toBe('');
    expect(
      renderToStaticMarkup(<ModelCheck rows={[{ title: '無VIF', vif: null, standardError: 1 }]} />),
    ).toBe('');
  });
});
