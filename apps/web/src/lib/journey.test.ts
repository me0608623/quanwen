import { describe, expect, it } from 'vitest';
import { journey } from './journey';

const base = {
  creator: false,
  drafts: 0,
  published: 0,
  submitted: 0,
  pending: 0,
  approved: 0,
  saved: 0,
};

const at = (patch: Partial<typeof base>) => ({ ...base, ...patch });
const asCount = (value: unknown) => value as number;

const PUBLISHED = '管理已發布問卷';
const EDIT_DRAFT = '繼續編輯草稿';
const NEW_SURVEY = '建立新問卷';
const FINISH = '繼續填寫問卷';
const RECORDS = '查看待審紀錄';
const SAVED = '查看收藏問卷';
const TASKS = '瀏覽任務';

describe('journey', () => {
  describe('creator priority: published > drafts > new survey', () => {
    it('prefers published when drafts also exist', () => {
      const step = journey(at({ creator: true, published: 1, drafts: 3 }));
      expect(step.title).toBe(PUBLISHED);
      expect(step.href).toBe('/dashboard');
    });

    it('falls back to drafts when nothing is published', () => {
      const step = journey(at({ creator: true, drafts: 1 }));
      expect(step.title).toBe(EDIT_DRAFT);
      expect(step.href).toBe('/dashboard');
    });

    it('links to the new survey page when there is nothing to continue', () => {
      const step = journey(at({ creator: true }));
      expect(step.title).toBe(NEW_SURVEY);
      expect(step.href).toBe('/dashboard/surveys/new');
    });
  });

  describe('reader priority: drafts > pending > saved > browse', () => {
    it('prefers unfinished drafts over everything else', () => {
      const step = journey(at({ drafts: 1, pending: 1, saved: 1 }));
      expect(step.title).toBe(FINISH);
      expect(step.href).toBe('/unfinished');
    });

    it('prefers pending over saved', () => {
      const step = journey(at({ pending: 1, saved: 1 }));
      expect(step.title).toBe(RECORDS);
      expect(step.href).toBe('/tasks?tab=history');
    });

    it('shows saved when only saved exists', () => {
      const step = journey(at({ saved: 1 }));
      expect(step.title).toBe(SAVED);
      expect(step.href).toBe('/tasks?view=saved');
    });

    it('falls back to browsing tasks', () => {
      const step = journey(at({}));
      expect(step.title).toBe(TASKS);
      expect(step.href).toBe('/tasks');
    });

    it('is not affected by submitted', () => {
      expect(journey(at({ submitted: 7 })).href).toBe('/tasks');
      expect(journey(at({ creator: true, submitted: 7 })).href).toBe('/dashboard/surveys/new');
    });
  });

  describe('badge thresholds', () => {
    it('gives no badges at zero', () => {
      expect(journey(at({})).badges).toEqual([]);
    });

    it('badges the first publish at exactly 1', () => {
      expect(journey(at({ creator: true, published: 1 })).badges).toEqual(['問卷上架中']);
    });

    const thresholds: [number, string[]][] = [
      [0, []],
      [1, ['首次通過']],
      [9, ['首次通過']],
      [10, ['首次通過', '通過 10 件']],
      [49, ['首次通過', '通過 10 件']],
      [50, ['首次通過', '通過 10 件', '通過 50 件']],
      [51, ['首次通過', '通過 10 件', '通過 50 件']],
    ];

    it.each(thresholds)('approved %i → %j', (approved, badges) => {
      expect(journey(at({ approved })).badges).toEqual(badges);
    });

    it('stacks published and approved badges in order', () => {
      expect(journey(at({ creator: true, published: 2, approved: 50 })).badges).toEqual([
        '問卷上架中',
        '首次通過',
        '通過 10 件',
        '通過 50 件',
      ]);
    });

    it('accepts the largest safe integer as a count', () => {
      const step = journey(at({ drafts: Number.MAX_SAFE_INTEGER, approved: Number.MAX_SAFE_INTEGER }));
      expect(step.title).toBe(FINISH);
      expect(step.badges).toHaveLength(3);
    });
  });

  describe('malformed counts do not count', () => {
    const malformed: unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      undefined,
      null,
      '3',
      {},
      true,
    ];

    it.each(malformed)('treats %s as zero for reader priority', (value) => {
      const step = journey(at({ drafts: asCount(value), pending: asCount(value), saved: asCount(value) }));
      expect(step.title).toBe(TASKS);
      expect(step.href).toBe('/tasks');
    });

    it.each(malformed)('treats %s as zero for creator priority', (value) => {
      const step = journey(at({ creator: true, published: asCount(value), drafts: asCount(value) }));
      expect(step.title).toBe(NEW_SURVEY);
      expect(step.href).toBe('/dashboard/surveys/new');
    });

    it.each(malformed)('treats %s as zero for badges', (value) => {
      expect(journey(at({ published: asCount(value), approved: asCount(value) })).badges).toEqual([]);
    });

    it('skips malformed counts instead of letting them block lower priorities', () => {
      const reader = journey(at({ drafts: Number.NaN, pending: Number.MAX_SAFE_INTEGER + 1, saved: 4 }));
      expect(reader.title).toBe(SAVED);
      expect(reader.href).toBe('/tasks?view=saved');

      const creator = journey(at({ creator: true, published: -3, drafts: 2 }));
      expect(creator.title).toBe(EDIT_DRAFT);
      expect(creator.href).toBe('/dashboard');
    });

    it('counts zero as nothing', () => {
      expect(journey(at({ creator: true, published: 0, drafts: 0 })).title).toBe(NEW_SURVEY);
      expect(journey(at({ approved: 0, published: 0 })).badges).toEqual([]);
    });
  });

  describe('copy', () => {
    const money = /金|獎|錢|幣|元|賺|收入|報酬|紅利|回饋|現金|點數|cash|money|reward/i;
    const cases = [
      at({ creator: true, published: 1 }),
      at({ creator: true, drafts: 1 }),
      at({ creator: true }),
      at({ drafts: 1 }),
      at({ pending: 1 }),
      at({ saved: 1 }),
      at({ approved: 50, published: 1 }),
      at({}),
    ];

    it.each(cases)('never promises money for %j', (input) => {
      const step = journey(input);
      expect(step.title).not.toMatch(money);
      expect(step.hint).not.toMatch(money);
      expect(step.badges.join('')).not.toMatch(money);
    });

    it('always returns a title, a hint and a root-relative href', () => {
      for (const input of cases) {
        const step = journey(input);
        expect(step.title.length).toBeGreaterThan(0);
        expect(step.hint.length).toBeGreaterThan(0);
        expect(step.href).toMatch(/^\/[a-z]/);
      }
    });
  });
});
