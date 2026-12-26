export function parseGuestRole(body: unknown): 'surveyor' | 'respondent' | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return null;
  }

  const proto = Object.getPrototypeOf(body);
  if (proto !== Object.prototype && proto !== null) {
    return null;
  }

  const keys = Reflect.ownKeys(body);
  if (keys.length !== 1 || keys[0] !== 'guest') {
    return null;
  }

  const descriptor = Object.getOwnPropertyDescriptor(body, 'guest');
  if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
    return null;
  }

  const guest: unknown = descriptor.value;
  return guest === 'surveyor' || guest === 'respondent' ? guest : null;
}
