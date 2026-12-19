import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PromotionCard, PromotionSlot } from './promotion-card';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }));
const sample = { id: 'ad', brand: '書店', headline: '閱讀活動', copy: '', surveyId: null, url: 'https://example.test/' };
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

it('links only to the intended destination and keeps preview inert', () => {
  const { rerender } = render(<PromotionCard ad={sample} preview />);
  expect(screen.queryByRole('link')).toBeNull();
  rerender(<PromotionCard ad={sample} />);
  const external = screen.getByRole('link', { name: '了解活動' });
  expect(external.getAttribute('rel')).toContain('noreferrer');
  expect(external.getAttribute('href')).toBe(sample.url);
  rerender(<PromotionCard ad={{ ...sample, surveyId: 'survey', url: null }} />);
  expect(screen.getByRole('link', { name: '查看企業問卷' }).getAttribute('href')).toBe('/tasks/survey');
});

it('requests at most one promotion when the slot enters view and allows dismissal', async () => {
  let show!: () => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      show = () => callback([{ isIntersecting: true }]);
    }
    observe() {}
    disconnect() {}
  });
  vi.mocked(api.post).mockResolvedValue({ data: { ad: sample } });
  render(<PromotionSlot placement="complete" />);
  expect(api.post).not.toHaveBeenCalled();
  show();
  show();
  await screen.findByText('閱讀活動');
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith('/promotions/serve', { placement: 'complete' });
  fireEvent.click(screen.getByRole('button', { name: '關閉廣告' }));
  expect(screen.queryByText('閱讀活動')).toBeNull();
});

it('measures only a continuous second of half visibility and records CTA clicks, never previews', () => {
  vi.useFakeTimers();
  let show!: (ratio: number) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean; intersectionRatio: number }[]) => void) {
      show = ratio => callback([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]);
    }
    observe() {}
    disconnect() {}
  });
  vi.mocked(api.post).mockResolvedValue({ data: { recorded: true } });
  const ad = { ...sample, deliveryId: 'key' };
  const view = render(<PromotionCard ad={ad} preview />);
  expect(show).toBeUndefined();
  view.rerender(<PromotionCard ad={ad} />);
  show(0.8);
  vi.advanceTimersByTime(990);
  show(0.4);
  vi.advanceTimersByTime(1000);
  expect(api.post).not.toHaveBeenCalled();
  show(0.5);
  vi.advanceTimersByTime(1000);
  show(1);
  vi.advanceTimersByTime(1000);
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith('/promotions/deliveries/key', { kind: 'view' });
  fireEvent.click(screen.getByRole('link', { name: '了解活動' }));
  expect(api.post).toHaveBeenCalledWith('/promotions/deliveries/key', { kind: 'click' });
});
