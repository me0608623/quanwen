import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ImageUploader } from './image-uploader';

vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }));

// Simulate a transport that can still deliver a response after cancellation.
function upload(input: HTMLInputElement, name: string) {
  let finish!: (url: string) => void;
  let fail!: () => void;
  vi.mocked(api.post).mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = url => resolve({ data: { data: { url } } });
    fail = () => reject(new Error('offline'));
  }));
  fireEvent.change(input, { target: { files: [new File(['test'], name, { type: 'image/png' })] } });
  return { finish, fail };
}

it.each([false, true])('ignores a late replacement after removal (compact=%s)', async compact => {
  const onChange = vi.fn();
  const { container } = render(<ImageUploader compact={compact} value="/old.png" onChange={onChange} />);
  const pending = upload(container.querySelector('input')!, 'replace.png');
  fireEvent.click(screen.getByRole('button', { name: '移除' }));
  await act(async () => pending.finish('/replace.png'));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined);
});

it.each(['success', 'failure'])('ignores an older upload’s late %s', async outcome => {
  const onChange = vi.fn();
  const { container } = render(<ImageUploader value="/old.png" onChange={onChange} />);
  const input = container.querySelector('input')!;
  const first = upload(input, 'first.png');
  const last = upload(input, 'last.png');
  await act(async () => last.finish('/last.png'));
  await act(async () => outcome === 'success' ? first.finish('/first.png') : first.fail());
  expect(onChange).toHaveBeenCalledExactlyOnceWith('/last.png');
  expect(screen.queryByText('上傳失敗')).toBeNull();
});

it.each(['unmount', 'manual URL'])('discards an upload superseded by %s', async reason => {
  const onChange = vi.fn();
  const view = render(<ImageUploader compact onChange={onChange} />);
  const pending = upload(view.container.querySelector('input')!, 'first.png');
  if (reason === 'unmount') view.unmount();
  else view.rerender(<ImageUploader compact value="/manual.png" onChange={onChange} />);
  await act(async () => pending.finish('/first.png'));
  expect(onChange).not.toHaveBeenCalled();
});

it('uses the current editor callback when other fields change during upload', async () => {
  const original = vi.fn();
  const current = vi.fn();
  const view = render(<ImageUploader compact onChange={original} />);
  const pending = upload(view.container.querySelector('input')!, 'picture.png');
  view.rerender(<ImageUploader compact onChange={current} />);
  await act(async () => pending.finish('/picture.png'));
  expect(original).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledExactlyOnceWith('/picture.png');
});
