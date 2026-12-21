'use client';

import { useEffect } from 'react';

// Keep the active editor between the sticky navigation and the soft keyboard.
// Do not move focus, change the page or scroll while the user is swiping.
export function useFillViewport(active: boolean) {
  useEffect(() => {
    if (!active || !window.visualViewport) return;
    const viewport = window.visualViewport;
    let frame = 0;
    function reposition() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (window.innerWidth >= 768 || !(field instanceof HTMLElement) ||
          !field.matches('textarea, input:not([type=checkbox],[type=radio],[type=button],[type=submit])') ||
          !field.closest('.surveyjs-wrapper')) return;
        const box = field.getBoundingClientRect();
        const bar = document.querySelector('nav[aria-label="題號導覽"]');
        const top = Math.max(viewport.offsetTop, bar?.getBoundingClientRect().bottom ?? 0) + 10;
        const bottom = viewport.offsetTop + viewport.height - 16;
        const delta = box.top < top || box.height > bottom - top ? box.top - top : Math.max(0, box.bottom - bottom);
        if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
      });
    }
    document.addEventListener('focusin', reposition);
    viewport.addEventListener('resize', reposition);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', reposition);
      viewport.removeEventListener('resize', reposition);
    };
  }, [active]);
}
