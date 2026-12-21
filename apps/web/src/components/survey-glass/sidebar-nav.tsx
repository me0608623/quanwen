'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import type { SurveyModel } from 'survey-core';
import { isQuestionAnswered, questionNumbers } from '@/lib/question-progress';

interface SidebarNavProps {
  model: SurveyModel | null;
}

interface DotData {
  name: string;
  number: number;
  answered: boolean;
  required: boolean;
  preview: string;
}

export function getAnswerPreview(model: SurveyModel, questionName: string): string {
  const q = model.getQuestionByName(questionName);
  if (!q || q.isEmpty()) return '';
  try {
    // SurveyJS formats nested matrix values in place. Never pass the live answer.
    const v = q.getDisplayValue(true, structuredClone(q.value));
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s.length > 30 ? s.slice(0, 30) + '…' : s;
  } catch {
    return '';
  }
}

export function SidebarNav({ model }: SidebarNavProps) {
  const [dots, setDots] = useState<DotData[]>([]);
  const rail = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  // Track by question name instead of DOM index to survive DOM/model order mismatch
  const [currentScrollName, setCurrentScrollName] = useState<string | null>(null);
  // Keep a ref to the latest dots so the scroll closure can validate names without stale state
  const dotsRef = useRef<DotData[]>([]);

  const refresh = useCallback(() => {
    if (!model) return;
    const qs = model.getAllQuestions(true).filter(q => q.getType() !== 'html');
    const numbers = questionNumbers(model);
    const next = qs.map((q, i) => ({
      name: q.name,
      number: numbers.get(q.name) ?? i + 1,
      answered: isQuestionAnswered(q),
      required: q.isRequired,
      preview: getAnswerPreview(model, q.name),
    }));
    dotsRef.current = next;
    setDots(next);
  }, [model]);

  useEffect(() => {
    if (!model) return;
    const timer = setTimeout(refresh, 0);
    model.onCurrentPageChanged.add(refresh);
    model.onValueChanged.add(refresh);
    model.onQuestionVisibleChanged.add(refresh);
    model.onPageVisibleChanged.add(refresh);
    return () => {
      clearTimeout(timer);
      model.onCurrentPageChanged.remove(refresh);
      model.onValueChanged.remove(refresh);
      model.onQuestionVisibleChanged.remove(refresh);
      model.onPageVisibleChanged.remove(refresh);
    };
  }, [model, refresh]);

  // Reference-line scroll tracker: find the deepest .sd-question whose top is still
  // above 30% of the viewport height — that's the question the user is currently reading.
  // Uses data-name attribute to map DOM node → question name → dots index, so DOM render
  // order differences from model.getAllQuestions() order don't cause mis-highlighting.
  useEffect(() => {
    if (!model) return;

    let rafId: number | null = null;
    let nodes: Element[] = [];

    const calcCurrent = () => {
      if (nodes.length === 0) return;
      const ref = window.innerHeight * 0.3;
      let winner: Element = nodes[0];
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].getBoundingClientRect().top <= ref) {
          winner = nodes[i];
        } else {
          break;
        }
      }
      // SurveyJS sometimes focuses after the final scroll event. Prefer the
      // input while it remains on screen, even on a short last page.
      const field = document.activeElement;
      const active = field?.closest('.sd-question');
      if (field && active && active.closest('.surveyjs-wrapper')) {
        const box = field.getBoundingClientRect();
        if (box.bottom > 105 && box.top < window.innerHeight - 10) winner = active;
      }
      const name = winner.getAttribute('data-name');
      // Only update when the name resolves to a known dot; keeps the previous highlight
      // during any transient gap between two questions where the reference line lands
      // in whitespace and 'winner' would briefly not match dots.
      if (name && dotsRef.current.some((d) => d.name === name)) {
        setCurrentScrollName(name);
      }
    };

    const onScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        calcCurrent();
      });
    };

    const attach = (): boolean => {
      const found = Array.from(
        document.querySelectorAll<Element>('.surveyjs-wrapper .sd-question'),
      );
      if (found.length === 0) return false;
      nodes = found;
      calcCurrent();
      window.addEventListener('scroll', onScroll, { passive: true });
      document.addEventListener('focusin', onScroll);
      return true;
    };

    let observer: MutationObserver | undefined;
    if (!attach()) {
      observer = new MutationObserver(() => {
        if (attach()) observer?.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('focusin', onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [model, dots.length, model?.currentPageNo]);

  // Map tracked question name → dots index.
  // calcCurrent validates against dotsRef before setting currentScrollName, so findIndex
  // should always be >= 0 once dots are loaded. The fallback guarantees we never render
  // with currentIdx === -1, which would leave all dots unhighlighted.
  const resolvedIdx = currentScrollName !== null
    ? dots.findIndex((d) => d.name === currentScrollName)
    : -1;
  const currentIdx = resolvedIdx >= 0
    ? resolvedIdx
    : Math.max(0, dots.findIndex((d) => !d.answered));
  const answeredCount = dots.filter((d) => d.answered).length;
  const total = dots.length;
  const pct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;

  const missing = dots.find(dot => dot.required && !dot.answered);
  useEffect(() => {
    const list = rail.current;
    const current = list?.children[currentIdx] as HTMLElement | undefined;
    if (!list || !current || !list.clientWidth) return;
    // Only scroll the rail. scrollIntoView would also move the questionnaire.
    const left = current.offsetLeft - list.scrollLeft;
    if (left < 0 || left + current.offsetWidth > list.clientWidth) {
      list.scrollLeft = current.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
    }
  }, [currentIdx, total, missing?.name]);

  const scrollTo = (name: string) => {
    if (!model) return;
    const q = model.getQuestionByName(name);
    if (!q || !q.isVisible) return;
    const page = model.getPageByQuestion(q);
    if (page && page !== model.currentPage) {
      // Respect validation on every intervening page.
      const target = model.visiblePages.indexOf(page);
      if (target < 0) return;
      while (model.currentPageNo > target) {
        const before = model.currentPageNo;
        model.prevPage();
        if (model.currentPageNo >= before) return;
      }
      while (model.currentPageNo < target) {
        const before = model.currentPageNo;
        if (!model.nextPage() || model.currentPageNo <= before) return;
      }
    }
    // SurveyJS may consider an input under the fixed mobile bar visible.
    // Focus without choosing an option, then align the whole question.
    const focus = () => {
      if (!q.isVisible || page !== model.currentPage) return;
      q.focus(false, true);
      document.getElementById(q.id)?.scrollIntoView({ block: 'start', behavior: 'instant' });
      setCurrentScrollName(name);
    };
    if (document.getElementById(q.id)) focus();
    else requestAnimationFrame(focus);
  };

  if (total === 0) return null;

  return (
    <>
      {/* ===== Desktop sidebar (md+) ===== */}
      <aside
        className="hidden md:flex md:flex-col md:items-center md:rounded-[16px] md:border md:p-5"
        style={{
          background: '#fffefa',
          borderColor: '#ded8c9',
          boxShadow: 'none',
          minWidth: 140,
          maxWidth: 170,
          alignSelf: 'flex-start',
          position: 'sticky',
          top: 92,
          maxHeight: 'calc(100vh - 7rem)',
          overflowY: 'auto',
        }}
      >
        {/* Progress header */}
        <div className="mb-2 text-center">
          <div className="text-[11px] font-medium tracking-wide text-[#334428]">
            作答進度
          </div>
          <div className="mt-0.5 text-lg font-bold text-[#0f172a]">
            {answeredCount}
            <span className="text-sm font-normal text-[#67645d]">/{total}</span>
          </div>
        </div>

        {/* Progress bar */}
        <div className="mb-5 h-[3px] w-full overflow-hidden rounded-full bg-[rgba(0,0,0,0.08)]">
          <div
            className="h-full rounded-full"
            style={{
              width: `${pct}%`,
              background: 'linear-gradient(90deg, #334428, #467458)',
              boxShadow: 'none',
              transition: 'width 0.5s cubic-bezier(0.4,0,0.2,1)',
            }}
          />
        </div>

        {/* Question dots */}
        <div className="flex flex-col items-center gap-3">
          {dots.map((d, i) => {
            const isCurrent = i === currentIdx;
            return (
              <button
                key={d.name}
                onClick={() => scrollTo(d.name)}
                aria-current={isCurrent ? 'step' : undefined}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                className="relative flex items-center justify-center p-0.5"
                aria-label={`第 ${d.number} 題${d.answered ? '（已作答）' : ''}`}
              >
                <span
                  className="block rounded-full border-2 transition-all duration-300"
                  style={
                    isCurrent
                      ? {
                          width: 14,
                          height: 14,
                          borderColor: '#334428',
                          backgroundColor: '#334428',
                          boxShadow: '0 0 12px rgba(7,24,61,0.3)',
                          transform: 'scale(1.3)',
                        }
                      : d.answered
                        ? {
                            width: 10,
                            height: 10,
                            borderColor: '#467458',
                            backgroundColor: '#467458',
                            boxShadow: 'none',
                          }
                        : {
                            width: 10,
                            height: 10,
                            borderColor: 'rgba(0,0,0,0.2)',
                            backgroundColor: 'transparent',
                          }
                  }
                />
                {/* Tooltip on hover */}
                {hovered === i && (
                  <span
                    className="absolute right-[calc(100%+12px)] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg border px-3 py-2 text-left pointer-events-none z-50"
                    style={{
                      background: '#334428',
                      borderColor: 'rgba(7,24,61,0.2)',
                      boxShadow: '0 4px 20px rgba(0,0,0,0.12)',
                    }}
                  >
                    <span className="block text-[11px] font-semibold text-white">
                      第 {d.number} 題
                    </span>
                    <span
                      className="block text-xs text-[#f4f2df]"
                    >
                      {d.answered ? d.preview : '尚未作答'}
                    </span>
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Legend */}
        <div className="mt-5 space-y-1.5 text-[10px]">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full border-2 border-[#467458] bg-[#467458]" />
            <span className="text-[#67645d]">已答</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full border-2 border-[#334428] bg-[#334428]" />
            <span className="text-[#67645d]">當前</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full border-2 border-[rgba(0,0,0,0.2)] bg-transparent" />
            <span className="text-[#67645d]">未答</span>
          </div>
        </div>
      </aside>

      {/* Sufficient touch area and an explicit number even without colour. */}
      <nav aria-label="題號導覽"
        className="sticky z-40 order-first flex w-full min-w-0 items-center gap-2 border-y border-[#ded8c9] bg-[#fffdf9] px-1 py-1 md:hidden"
        style={{ top: 'var(--fill-nav-offset, 0px)' }}>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-[#34442e]">{answeredCount}/{total}</span>
        <div ref={rail} className="relative flex min-w-0 flex-1 gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]">
          {dots.map((d, i) => (
            <button type="button" key={d.name} onClick={() => scrollTo(d.name)}
              aria-label={`第 ${d.number} 題${d.answered ? '（已作答）' : ''}`}
              aria-current={i === currentIdx ? 'step' : undefined}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-sm font-semibold text-[#37342b] aria-[current]:bg-[#40532a] aria-[current]:text-white">
              <span className={d.answered ? 'underline decoration-2 underline-offset-4' : ''}>{d.number}</span>
            </button>
          ))}
        </div>
        {missing && <button type="button" onClick={() => scrollTo(missing.name)}
          aria-label={'找必答，前往第 ' + missing.number + ' 題'}
          className="min-h-11 shrink-0 px-1 text-sm font-semibold text-[#40532a] underline underline-offset-4">
          找必答
        </button>}
      </nav>
    </>
  );
}
