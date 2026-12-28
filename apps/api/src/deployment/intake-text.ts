// Public messages are displayed verbatim in the staff inbox.
// Permit normal language and emoji, but no control codes or direction overrides.
const forbidden = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const visible = /[^\s\p{Default_Ignorable_Code_Point}]/u;
export function validIntakeText(value: string, multiline = false): boolean {
  if (value === "") return multiline;
  const plain = multiline ? value.replace(/[\t\n\r]/g, " ") : value;
  return !forbidden.test(plain) && visible.test(plain);
}
