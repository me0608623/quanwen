import { hasMatrixSelection } from './matrix-stats';
import { isContactField, maskIdentifiers, redactPayload } from '../common/pii';
import { looksEncryptedCipher, ENCRYPTED_ANSWER_PLACEHOLDER } from '../common/crypto.service';

type Field = { title: string; type: string; config?: unknown };

// Optional text questions can have a stored row without an answer. Check
// before masking so missing values stay missing in reports and datasets.
export function isBlankTextAnswer(question: Field, answer: { textAnswer: string | null }): boolean {
  return question.type === 'text' && !answer.textAnswer?.trim();
}

export function privateField(question: Field): string | null {
  if ((question.config as { encrypted?: boolean } | null)?.encrypted === true) return ENCRYPTED_ANSWER_PLACEHOLDER;
  return question.type === 'text' && isContactField(question.title) ? '[已遮蔽]' : null;
}

export function redactExportAnswer(text: string | null, question?: Field): string {
  if (!text) return '';
  if (looksEncryptedCipher(text)) return ENCRYPTED_ANSWER_PLACEHOLDER;
  const placeholder = question && privateField(question);
  if (placeholder) return placeholder;
  if (question?.type === 'matrix') {
    // Mask row and column labels too. Keep the JSON valid and preserve colliding labels.
    try {
      const data: unknown = JSON.parse(text);
      return hasMatrixSelection(data) ? JSON.stringify(redactPayload(data)) : '';
    } catch {
      return '[已遮蔽]';
    }
  }
  return maskIdentifiers(text);
}
