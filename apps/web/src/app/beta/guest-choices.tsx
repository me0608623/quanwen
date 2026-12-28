import { ArrowRight, LoaderCircle } from 'lucide-react'

export interface GuestChoicesProps {
  busy: boolean
  pending?: 'surveyor' | 'respondent' | 'invite'
  enter: (role: 'surveyor' | 'respondent') => void
}

interface GuestChoice {
  readonly role: 'surveyor' | 'respondent'
  readonly label: string
  readonly description: string
  readonly action: string
  readonly pendingAction: string
}

const choices: readonly GuestChoice[] = [
  {
    role: 'surveyor',
    label: '我想發問卷',
    description: '找到合適的填答者，回覆自動整理成圖表。',
    action: '開始建立',
    pendingAction: '前往問卷管理…',
  },
  {
    role: 'respondent',
    label: '我想填問卷',
    description: '每天花幾分鐘填答，隨時查看問幣明細。',
    action: '開始填寫',
    pendingAction: '前往填答清單…',
  },
]

export function GuestChoices({ busy, pending, enter }: GuestChoicesProps) {
  return (
    <div className="qw-choices" aria-busy={busy}>
      {choices.map((choice) => (
        <button
          key={choice.role}
          type="button"
          className="qw-sheet"
          data-role={choice.role}
          data-pending={busy && pending === choice.role ? 'true' : undefined}
          aria-label={choice.label}
          disabled={busy}
          onClick={() => enter(choice.role)}
        >
          <span className="qw-art" aria-hidden="true" />
          <span className="qw-copy">
            <strong>{choice.label}</strong>
            <span>{choice.description}</span>
            <em>
              {busy && pending === choice.role ? choice.pendingAction : choice.action}
              {busy && pending === choice.role ? (
                <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <ArrowRight aria-hidden="true" />
              )}
            </em>
          </span>
        </button>
      ))}
    </div>
  )
}
