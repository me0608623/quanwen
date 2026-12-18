import { Test } from '@nestjs/testing';
import type { PGlite } from '@electric-sql/pglite';
import { afterEach, expect, it, vi } from 'vitest';
import { AiAnalyzeResponsesSchema } from '../ai/dto/analyze-responses.dto';
import { SubmitResponseSchema } from '../responses/dto/submit-response.dto';
import { DatabaseModule, DB, type AppDb } from './database.module';
import { surveys, surveyQuestions, questionOptions } from './schema';

afterEach(() => vi.unstubAllEnvs());

it('seeds fillable PGlite surveys with IDs accepted by the report and submission APIs', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  const mod = await Test.createTestingModule({ imports: [DatabaseModule] }).compile();
  const db = mod.get<AppDb & { $client: PGlite }>(DB);
  try {
    const forms = await db.select().from(surveys);
    const questions = await db.select().from(surveyQuestions);
    const options = await db.select().from(questionOptions);
    const published = forms.filter((form) => form.status === 'published' && !form.externalUrl);
    expect(published.length).toBeGreaterThanOrEqual(4);
    for (const form of published) {
      AiAnalyzeResponsesSchema.parse({ surveyId: form.id });
      const items = questions.filter((q) => q.surveyId === form.id);
      expect(items.length, form.title).toBeGreaterThan(0);
      const answers = items.map((q) => {
        const questionId = q.id;
        if (q.type === 'single_choice' || q.type === 'multiple_choice') {
          const choices = options.filter((o) => o.questionId === q.id);
          expect(choices.length, q.title).toBeGreaterThanOrEqual(2);
          return { questionId, selectedOptionIds: [choices[0].id] };
        }
        if (q.type === 'rating') return { questionId, ratingValue: 3 };
        return { questionId, textAnswer: '測試回答' };
      });
      SubmitResponseSchema.parse({ answers });
    }
  } finally {
    await mod.close();
    await db.$client.close();
  }
}, 60_000);
