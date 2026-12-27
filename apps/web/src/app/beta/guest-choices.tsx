import { ArrowRight } from 'lucide-react'

export interface GuestChoicesProps {
  busy: boolean
  enter: (role: 'surveyor' | 'respondent') => void
}

interface GuestChoice {
  readonly role: 'surveyor' | 'respondent'
  readonly label: string
  readonly description: string
  readonly action: string
}

const choices: readonly GuestChoice[] = [
  {
    role: 'surveyor',
    label: '我想發問卷',
    description: '輕鬆建立問卷，即時查看回覆與統計結果。',
    action: '開始建立',
  },
  {
    role: 'respondent',
    label: '我想填問卷',
    description: '快速填寫問卷，隨時追蹤審核進度。',
    action: '開始填寫',
  },
]

export function GuestChoices({ busy, enter }: GuestChoicesProps) {
  return (
    <div className="qw-choices" aria-busy={busy}>
      {choices.map((choice) => (
        <button
          key={choice.role}
          type="button"
          className="qw-sheet"
          data-role={choice.role}
          aria-label={choice.label}
          disabled={busy}
          onClick={() => enter(choice.role)}
        >
          <span className="qw-art" aria-hidden="true" />
          <span className="qw-copy">
            <strong>{choice.label}</strong>
            <span>{choice.description}</span>
            <em>
              {choice.action}
              <ArrowRight aria-hidden="true" />
            </em>
          </span>
        </button>
      ))}
    </div>
  )
}
