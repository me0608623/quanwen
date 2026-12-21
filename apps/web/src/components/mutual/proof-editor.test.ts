import { it, expect } from 'vitest';
import { sensitive, rect } from './proof-editor';
it('辨識聯絡欄與 OCR 間隔字元，保留一般文字', () => {
  for (const str of ['x @ example.test', '0 9 0 0-123-456', '姓名：範例', 'A123456789', '住 址'])
    expect(sensitive(str)).toBe(true);
  expect(sensitive('問卷已提交，謝謝您！')).toBe(false);
});
it('逆向拖動也遮蔽邊緣像素', () => {
  expect(rect(100.1, 50.2, 10.5, 4.9)).toEqual({ x: 10, y: 4, w: 91, h: 47 });
});
