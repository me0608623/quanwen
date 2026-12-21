'use client';

import { useState, type ReactNode } from 'react';
import s from './agora.module.css';

// Outline of the upper leaf on each half of paper.webp, in the image's own coordinates.
// The uncut spread underneath stays still as this layer lifts away from the binding.
const edges = {
  left: 'M0 0H860V914C761 846 590 804 382 746C243 690 160 548 0 505Z',
  right: 'M860 0H1721V517C1580 571 1476 655 1397 707C1160 753 966 812 860 914Z',
};

export function PaperPanel({ side, children }: { side: keyof typeof edges; children: ReactNode }) {
  const [turning, setTurning] = useState(false);
  const clip = 'paper-edge-' + side;

  return (
    <article
      className={s.panel}
      data-side={side}
      onPointerUp={(event) => {
        // Scrolling cancels the pointer. A tap can play the turn without delaying the link.
        if (!event.isPrimary || event.pointerType === 'mouse') return;
        if (window.matchMedia('(prefers-reduced-motion: no-preference)').matches) setTurning(true);
      }}
    >
      <div className={s.leaf} aria-hidden="true">
        <svg
          viewBox={side === 'left' ? '0 0 860 914' : '860 0 861 914'}
          preserveAspectRatio="none"
          data-turning={turning}
          onAnimationEnd={() => setTurning(false)}
        >
          <defs>
            <clipPath id={clip}>
              <path d={edges[side]} />
            </clipPath>
          </defs>
          <image href="/agora/paper.webp" width="1721" height="914" clipPath={`url(#${clip})`} />
        </svg>
      </div>
      <div className={s.intro}>{children}</div>
    </article>
  );
}
