export function indexAnswers<T extends { responseId: string; questionId: string }>(
  answers: readonly T[],
): (responseId: string, questionId: string) => T | undefined {
  const byResponse = new Map<string, Map<string, T>>();
  for (const answer of answers) {
    const responseId = answer.responseId;
    const questionId = answer.questionId;
    let byQuestion = byResponse.get(responseId);
    if (!byQuestion) {
      byQuestion = new Map<string, T>();
      byResponse.set(responseId, byQuestion);
    }
    if (!byQuestion.has(questionId)) {
      byQuestion.set(questionId, answer);
    }
  }
  return (responseId, questionId) => byResponse.get(responseId)?.get(questionId);
}

export function groupByQuestion<T extends { questionId: string }>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const questionId = row.questionId;
    const group = groups.get(questionId);
    if (group) group.push(row);
    else groups.set(questionId, [row]);
  }
  return groups;
}
