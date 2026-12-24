import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { ServiceStatus, type ServiceData } from './service-status';
const base: ServiceData = { samples: 30, rssMiB: 120, waiting: 0, alerts: [], jobs: { late: 0, manual: 0, recovered: 0 } };
describe('ServiceStatus', () => {
  it('renders unavailable queue, nulls and warmup notice', () => {
    const { container } = render(<ServiceStatus data={{ ...base, samples: 5, rssMiB: null, waiting: null, jobs: null }} />);
    const text = container.textContent ?? '';
    expect(text).toContain('工作狀態暫缺');
    expect(text).toContain('—');
    expect(text).toContain('30 分鐘觀察中');
  });
  it('translates alerts without raw keys and shows zero counts', () => {
    const { container } = render(<ServiceStatus data={{ ...base, alerts: ['high', 'growing', 'connection', 'congested', 'queue'] }} />);
    const text = container.textContent ?? '';
    for (const key of ['high', 'growing', 'connection', 'congested', 'queue']) expect(text).not.toContain(key);
    expect(text).toContain('記憶體用量偏高');
    expect(text).toContain('近 24 小時恢復：0');
  });
});
