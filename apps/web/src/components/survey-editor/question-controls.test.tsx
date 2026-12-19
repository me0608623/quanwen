import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Survey } from 'survey-react-ui';
import { QuestionnaireModel } from '@/lib/question-progress';
import './question-controls';

afterEach(() => vi.unstubAllGlobals());

it('lets touch and keyboard users rank, reorder, pick an image and explicitly choose a slider value', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const model = new QuestionnaireModel({ elements: [
    { name: 'rank', type: 'ranking', choices: ['甲', '乙'], selectToRankEnabled: true },
    { name: 'image', type: 'imagepicker', showLabel: true, choices: [{ value: 'p', text: '海岸', imageLink: 'https://example.com/a.jpg' }] },
    { name: 'slide', type: 'slider', title: '滑桿', min: 0, max: 100, step: 5 },
  ] });
  render(<Survey model={model} />);
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  expect(model.data).toEqual({});
  click('乙');
  expect(model.getProgressInfo().answeredQuestionCount).toBe(0);
  click('甲');
  await waitFor(() => click('上移甲'));
  expect(model.data.rank).toEqual(['甲', '乙']);
  fireEvent.click(screen.getByLabelText('海岸'));
  click('選擇 0');
  expect(model.data).toMatchObject({ image: 'p', slide: 0 });
  fireEvent.change(screen.getByLabelText('滑桿', { selector: 'input[type=range]' }), { target: { value: '85' } });
  expect(model.data.slide).toBe(85);
  expect(model.getProgressInfo().answeredQuestionCount).toBe(3);
  click('清除');
  expect(model.data.slide).toBeUndefined();
});
