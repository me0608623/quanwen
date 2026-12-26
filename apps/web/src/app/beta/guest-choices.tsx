import { ArrowRight, BookOpen, ClipboardPenLine } from 'lucide-react'

export interface GuestChoicesProps {
  busy: boolean
  enter: (role: 'surveyor' | 'respondent') => void
}

const pageClass = [
  'flex min-w-0 flex-col items-start gap-3 rounded-2xl p-6 text-left shadow-sm ring-1',
  'transition-shadow hover:shadow-md',
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
  'disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:shadow-sm',
  'sm:p-8',
].join(' ')

export function GuestChoices({ busy, enter }: GuestChoicesProps) {
  return (
    <div className="grid gap-2 sm:grid-cols-2" aria-busy={busy}>
      <button
        type="button"
        aria-label="我想發問卷"
        disabled={busy}
        onClick={() => enter('surveyor')}
        className={`${pageClass} bg-[#f5e3d7] text-[#7b432e] ring-[#7b432e]/15 focus-visible:ring-[#7b432e]`}
      >
        <BookOpen className="h-8 w-8 shrink-0" aria-hidden="true" />
        <span className="text-xl font-semibold tracking-wide">我想發問卷</span>
        <span className="break-words text-sm leading-relaxed opacity-80">
          輕鬆建立問卷，即時查看回覆與統計結果。
        </span>
        <span className="mt-auto inline-flex items-center gap-1.5 pt-1 text-sm font-medium">
          開始建立
          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </span>
      </button>
      <button
        type="button"
        aria-label="我想填問卷"
        disabled={busy}
        onClick={() => enter('respondent')}
        className={`${pageClass} bg-[#dceae2] text-[#224b46] ring-[#224b46]/15 focus-visible:ring-[#224b46]`}
      >
        <ClipboardPenLine className="h-8 w-8 shrink-0" aria-hidden="true" />
        <span className="text-xl font-semibold tracking-wide">我想填問卷</span>
        <span className="break-words text-sm leading-relaxed opacity-80">
          快速填寫問卷，隨時追蹤審核進度。
        </span>
        <span className="mt-auto inline-flex items-center gap-1.5 pt-1 text-sm font-medium">
          開始填寫
          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </span>
      </button>
    </div>
  )
}
