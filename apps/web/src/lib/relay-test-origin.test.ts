import { describe, expect, it } from 'vitest';
import { matchesTestOrigin } from './relay-test-origin';

const loopbackUrl = new URL('http://localhost:3460/test');

describe('matchesTestOrigin', () => {
  it('accepts an exact loopback host and origin pair', () => {
    expect(matchesTestOrigin(loopbackUrl, '127.0.0.1:3460', 'http://127.0.0.1:3460')).toBe(true);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460', 'http://localhost:3460')).toBe(true);
  });

  it('rejects a mismatched host and origin pair', () => {
    expect(matchesTestOrigin(loopbackUrl, '127.0.0.1:3460', 'http://localhost:3460')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460', 'http://127.0.0.1:3460')).toBe(false);
  });

  it('falls back to url.host when host is missing', () => {
    expect(matchesTestOrigin(loopbackUrl, null, 'http://localhost:3460')).toBe(true);
    expect(matchesTestOrigin(loopbackUrl, null, 'http://localhost:3461')).toBe(false);
  });

  it('rejects a missing origin or an empty host', () => {
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460', null)).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460', '')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, '', 'http://localhost:3460')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, '', null)).toBe(false);
  });

  it('rejects changed or missing ports and changed schemes', () => {
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3461', 'http://localhost:3461')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost', 'http://localhost')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460', 'https://localhost:3460')).toBe(false);
  });

  it('accepts a matching host without a port for a default-port url', () => {
    const defaultPortUrl = new URL('http://localhost/test');
    expect(matchesTestOrigin(defaultPortUrl, 'localhost', 'http://localhost')).toBe(true);
  });

  it('rejects non-loopback domains for the url or the provided pair', () => {
    const otherUrl = new URL('http://sample.invalid/test');
    expect(matchesTestOrigin(otherUrl, 'sample.invalid', 'http://sample.invalid')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'sample.invalid', 'http://sample.invalid')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'example.com:3460', 'http://example.com:3460')).toBe(false);
  });

  it('rejects whitespace, paths, and userinfo', () => {
    expect(matchesTestOrigin(loopbackUrl, ' localhost:3460', 'http://localhost:3460')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460 ', 'http://localhost:3460')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460', ' http://localhost:3460')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460', 'http://localhost:3460 ')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460/test', 'http://localhost:3460')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'localhost:3460', 'http://localhost:3460/test')).toBe(false);
    expect(matchesTestOrigin(loopbackUrl, 'user@localhost:3460', 'http://user@localhost:3460')).toBe(false);
  });

  it('rejects non-loopback urls and non-http protocols', () => {
    const externalUrl = new URL('http://example.com/test');
    expect(matchesTestOrigin(externalUrl, 'example.com', 'http://example.com')).toBe(false);
    const httpsUrl = new URL('https://localhost:3460/test');
    expect(matchesTestOrigin(httpsUrl, 'localhost:3460', 'https://localhost:3460')).toBe(true);
    expect(matchesTestOrigin(httpsUrl, 'localhost:3460', 'http://localhost:3460')).toBe(false);
    const ftpUrl = new URL('ftp://localhost:3460/test');
    expect(matchesTestOrigin(ftpUrl, 'localhost:3460', 'ftp://localhost:3460')).toBe(false);
  });
});
