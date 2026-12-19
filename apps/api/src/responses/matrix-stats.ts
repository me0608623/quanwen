import { redactPii } from '../surveys/analysis/anonymizer';

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// SurveyJS can leave a row of unchecked booleans after the last selection is removed.
export function hasMatrixSelection(data: unknown): boolean {
  return record(data) && Object.values(data).some(value =>
    typeof value === 'string' ? !!value.trim() : record(value) && Object.values(value).includes(true));
}

export function matrixStats(config: unknown, answers: Array<{ textAnswer: string | null }>) {
  const matrix = record(config) && record(config.matrix) ? config.matrix : {};
  const labels = (value: unknown) => Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === 'string' && !!v.trim()))] : [];
  const rows = labels(matrix.rows);
  const columns = labels(matrix.columns);
  const multiple = matrix.multiple === true;
  const matrixRows = rows.map(row => ({
    label: redactPii(row), answered: 0,
    cells: columns.map(column => ({ label: redactPii(column), count: 0 })),
  }));
  let totalAnswers = 0;
  for (const { textAnswer } of answers) {
    if (!textAnswer) continue;
    let data: unknown;
    try { data = JSON.parse(textAnswer); } catch { continue; }
    if (!record(data)) continue;
    let answered = false;
    for (const [i, row] of rows.entries()) {
      if (!Object.prototype.hasOwnProperty.call(data, row)) continue;
      const value = data[row];
      let any = false;
      columns.forEach((column, j) => {
        if (multiple ? record(value) && value[column] === true : value === column) {
          matrixRows[i].cells[j].count++;
          any = true;
        }
      });
      if (any) {
        matrixRows[i].answered++;
        answered = true;
      }
    }
    if (answered) totalAnswers++;
  }
  return { totalAnswers, matrixRows, multiple };
}
