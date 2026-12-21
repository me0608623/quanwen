'use client';
import { useEffect } from 'react';

// Allow local fallback typefaces and the paper artwork to paint before
// connecting to Google Fonts. The stylesheet itself uses display=swap.
export function DeferredFonts() {
  useEffect(() => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600&family=Inter:wght@400;500;600&family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@500;700&display=swap';
    document.head.appendChild(link);
    return () => link.remove();
  }, []);
  return null;
}
