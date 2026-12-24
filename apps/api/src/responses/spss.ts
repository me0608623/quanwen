import { BadRequestException } from '@nestjs/common';
import { dirname, resolve } from 'node:path';
import type { WriteVariable, WriteValueLabel } from '@irbisadm/statfmt';
import { maskIdentifiers, isContactField } from '../common/pii';
import { scaleBounds } from '../surveys/scale';
import { metricLabels, parseVector } from '../../../../packages/shared-types/survey-fields';
import { redactExportAnswer } from './redact-export-answer';

// The package exposes its ESM entry to import only. The Nest CJS build
// can load that entry synchronously on Node 22 via the exported manifest.
function writer(): typeof import('@irbisadm/statfmt') {
  const manifest = require.resolve('@irbisadm/statfmt/package.json');
  return require(resolve(dirname(manifest), require(manifest).main));
}
type Question = {
  title: string;
  type: string;
  config: unknown;
  statOptions: { id: string; label: string }[];
};
type Answer = { textAnswer: string | null; ratingValue: number | null; selectedOptionIds: unknown };
const record = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
const strings = (x: unknown) =>
  Array.isArray(x) ? [...new Set(x.filter((v): v is string => typeof v === 'string' && !!v.trim()))] : [];
function label(s: string, max = 240) {
  let out = '';
  for (const ch of maskIdentifiers(s).replace(/[\u0000-\u001f]/g, ' ')) {
    if (Buffer.byteLength(out + ch) > max) break;
    out += ch;
  }
  return out;
}

export function spssData<Q extends Question, R>(
  questions: Q[],
  responses: R[],
  lookup: (r: R, q: Q) => Answer | undefined,
) {
  const { ReadStatMeasure: measure, ReadStatType, writeSav } = writer();
  const variables: WriteVariable[] = [],
    valueLabelSets: Record<string, WriteValueLabel[]> = {};
  const groups: { q: Q; cells: (a: Answer) => (number | null)[]; width: number }[] = [];
  questions.forEach((q, index) => {
    const cfg = record(q.config);
    if (cfg.encrypted === true || cfg.isAttentionCheck === true || isContactField(q.title)) return;
    const base = 'Q' + String(index + 1).padStart(3, '0'),
      start = variables.length;
    const add = (suffix: string, title: string, m: number, labels?: string[], offset = 1) => {
      const name = base + suffix;
      if (labels?.length)
        valueLabelSets[name] = labels.map((text, j) => ({ value: j + offset, label: label(text, 100) }));
      variables.push({
        name,
        type: ReadStatType.DOUBLE,
        measure: m,
        label: label(q.title + ' ' + title),
        valueLabels: labels?.length ? name : undefined,
      });
    };
    const addGroup = (cells: (a: Answer) => (number | null)[]) => {
      if (variables.length > start) groups.push({ q, cells, width: variables.length - start });
    };
    const metrics = metricLabels(cfg);
    if (metrics.length) {
      metrics.forEach((title, i) => add('_M' + (i + 1), title, measure.SCALE));
      addGroup((a) => parseVector(cfg, a.textAnswer) ?? metrics.map(() => null));
    } else if (q.type === 'rating') {
      const { min, max, step } = scaleBounds(cfg);
      add('', '', measure.SCALE);
      addGroup(({ ratingValue: x }) => [
        x !== null && x >= min && x <= max && (x - min) % step === 0 ? x : null,
      ]);
    } else if (q.type === 'text' && cfg.inputType === 'numeric') {
      add('', '', measure.SCALE);
      addGroup((a) => {
        const s = redactExportAnswer(a.textAnswer, q).trim();
        return [s && Number.isFinite(Number(s)) ? Number(s) : null];
      });
    } else if (q.type === 'single_choice' && q.statOptions.length) {
      add(
        '',
        '',
        measure.NOMINAL,
        q.statOptions.map((o) => o.label),
      );
      addGroup((a) => {
        const ids = strings(a.selectedOptionIds);
        return [
          ids.length === 1 && Array.isArray(a.selectedOptionIds) && a.selectedOptionIds.length === 1
            ? q.statOptions.findIndex((o) => o.id === ids[0]) + 1 || null
            : null,
        ];
      });
    } else if (q.type === 'multiple_choice') {
      const rank = cfg.variant === 'ranking';
      const ids = q.statOptions.map((o) => o.id);
      q.statOptions.forEach((o, j) =>
        add(
          '_' + (j + 1),
          o.label,
          rank ? measure.ORDINAL : measure.NOMINAL,
          rank ? undefined : ['未選', '選取'],
          0,
        ),
      );
      addGroup((a) => {
        const selected = strings(a.selectedOptionIds);
        if (
          !selected.length ||
          selected.some((id) => !ids.includes(id)) ||
          (rank &&
            (selected.length !== ids.length ||
              !Array.isArray(a.selectedOptionIds) ||
              a.selectedOptionIds.length !== ids.length))
        )
          return ids.map(() => null);
        return ids.map((id) => (rank ? selected.indexOf(id) + 1 || null : Number(selected.includes(id))));
      });
    } else if (q.type === 'matrix') {
      const matrix = record(cfg.matrix),
        rows = strings(matrix.rows),
        cols = strings(matrix.columns),
        multi = matrix.multiple === true;
      if (!cols.length) return;
      rows.forEach((name, i) => {
        if (multi)
          cols.forEach((col, j) =>
            add('R' + (i + 1) + 'C' + (j + 1), name + ' / ' + col, measure.NOMINAL, ['未選', '選取'], 0),
          );
        else add('R' + (i + 1), name, measure.NOMINAL, cols);
      });
      addGroup((a) => {
        let data: Record<string, unknown> = {};
        try {
          data = record(JSON.parse(a.textAnswer || '{}'));
        } catch {
          /* Missing */
        }
        return rows.flatMap((name) => {
          const v = Object.prototype.hasOwnProperty.call(data, name) ? data[name] : null;
          if (!multi) return [typeof v === 'string' ? cols.indexOf(v) + 1 || null : null];
          const selected = cols.map((c) => Number(record(v)[c] === true));
          return selected.includes(1) ? selected : cols.map(() => null);
        });
      });
    }
  });
  if (!variables.length) throw new BadRequestException('此問卷沒有可匯出的數值或類別題。');
  if (variables.length > 2000 || variables.length * responses.length > 2000000)
    throw new BadRequestException('SPSS 檔案過大，請改用串流匯出。');
  const rows = responses.map((r) =>
    groups.flatMap(({ q, width, cells }) => {
      const a = lookup(r, q);
      return a ? cells(a) : Array(width).fill(null);
    }),
  );
  return Buffer.from(writeSav({ fileLabel: 'QuanWen', variables, valueLabelSets, rows }));
}
