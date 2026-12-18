import { redactPii } from '../surveys/analysis/anonymizer';
import { looksEncryptedCipher, ENCRYPTED_ANSWER_PLACEHOLDER } from '../common/crypto.service';

export function redactExportAnswer(text: string | null): string {
  if (!text) return '';
  return looksEncryptedCipher(text) ? ENCRYPTED_ANSWER_PLACEHOLDER : redactPii(text);
}
