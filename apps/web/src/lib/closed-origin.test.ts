import { describe, expect, it } from 'vitest';
import { closedOrigin } from './closed-origin';
const BASE = 'https://api--quanwen-api--';
const INVALID = [
  'http://api--quanwen-api--abc.code.run',
  ` ${BASE}abc.code.run`,
  `${BASE}abc.code.run:443`,
  `${BASE}abc.code.run/path`,
  `${BASE}abc.code.run?q=1`,
  'https://unrelated.example.com',
  `${BASE}${'a'.repeat(46)}.code.run`,
  `${BASE}-abc.code.run`,
  `${BASE}abc-.code.run`,
  'https://web--quanwen-api--abc.code.run',
  `${BASE}ABC.code.run`,
  `${BASE}.code.run`,
];
describe('closedOrigin', () => {
  it('resolves the fallback and canonical pinned origins', () => {
    expect(closedOrigin('')).toBe('https://quanwen-api.onrender.com');
    expect(closedOrigin(`${BASE}blue.sg.code.run`)).toBe(`${BASE}blue.sg.code.run`);
    expect(closedOrigin(`${BASE}abc.code.run`)).toBe(`${BASE}abc.code.run`);
  });
  it.each(INVALID)('rejects %s', (url) => {
    let message = `no error was thrown for ${url}`;
    try {
      closedOrigin(url);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).not.toContain(url);
  });
});
