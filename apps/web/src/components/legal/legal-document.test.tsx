import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LegalDocument, LegalSummary } from './legal-document';
import { SUPPORT_EMAIL } from '@/lib/support-email';
import policies from './policies.json';

describe.each(['privacy', 'terms'] as const)('%s notice', (kind) => {
  it('shows the same sections on the public page and the homepage', () => {
    const doc = policies[kind];
    const result = render(<LegalDocument kind={kind} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(doc.title);
    expect(result.container.textContent).toContain(doc.summary);
    expect(result.container.textContent).toContain(policies.operator);
    expect(screen.getByRole('link', { name: SUPPORT_EMAIL }).getAttribute('href')).toBe(
      'mailto:' + SUPPORT_EMAIL,
    );
    const links = screen.getByRole('navigation', { name: '章節目錄' }).querySelectorAll('a');
    expect(links.length).toBe(doc.chapters.length + 1);
    links.forEach((link) => expect(document.querySelector(link.hash)).not.toBeNull());
    const paragraphs = Array.from(result.container.querySelectorAll('section p'), (p) => p.textContent);
    expect(paragraphs.length).toBeGreaterThan(16);
    result.rerender(<LegalSummary kind={kind} />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/' + kind);
    expect(Array.from(result.container.querySelectorAll('details p'), (p) => p.textContent)).toEqual(
      paragraphs,
    );
  });
});
