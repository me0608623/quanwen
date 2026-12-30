'use client';
import { useState } from 'react';
import styles from './paper-friends.module.css';

export type Social = { roster: boolean; discussion: boolean; sticker: 'none' | 'bow' | 'wave' };
const defaults: Social = { roster: false, discussion: false, sticker: 'none' };
const animals = {
  cat: ['橘子貓', '#f4b574', '#f9e5bf'],
  bunny: ['雪兔', '#fffaf1', '#f5d3da'],
  bear: ['小熊', '#bd8763', '#d6e5d5'],
  fox: ['秋日狐', '#d86c43', '#f8d8b8'],
  panda: ['竹葉熊貓', '#fffdf6', '#c8dfce'],
  tiger: ['小老虎', '#f5ae43', '#fee5ad'],
};
export function Animal({ skin, pose }: { skin: string; pose?: Social['sticker'] }) {
  const key = Object.hasOwn(animals, skin) ? (skin as keyof typeof animals) : 'cat';
  const [name, fur, paper] = animals[key];
  const round = key === 'bear' || key === 'panda',
    bunny = key === 'bunny',
    panda = key === 'panda';
  return (
    <svg viewBox="0 0 120 120" aria-label={name} role="img" className={styles.animal} data-pose={pose}>
      {!pose && <circle cx="60" cy="60" r="58" fill={paper} />}
      <g stroke="#50372e" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill={fur}>
        <ellipse cx="60" cy="108" rx="45" ry="6" fill="#553818" stroke="none" opacity=".12" />
        <path d="M33 96Q12 91 18 103Q24 111 45 106L75 106Q96 111 102 103Q108 91 87 96L78 69H42Z" />
        <path fill="#648b80" d="M33 83L60 97 87 83 79 69H42Z" />
        <g className={styles.head}>
          {[0, 1].map((i) => (
            <g key={i} transform={i ? 'translate(120 0) scale(-1 1)' : undefined}>
              {bunny ? (
                <>
                  <ellipse cx="42" cy="27" rx="11" ry="24" transform="rotate(-12 42 27)" />
                  <path stroke="#f5baba" strokeWidth="7" d="M39 14l4 18" />
                </>
              ) : round ? (
                <>
                  <circle cx="30" cy="35" r="15" fill={panda ? '#443933' : fur} />
                  <circle cx="30" cy="35" r="7" fill="#efac97" stroke="none" />
                </>
              ) : (
                <>
                  <path d="M23 56Q13 3 32 18L53 35" />
                  <path fill="#faafa1" stroke="none" d="M28 43L25 24 42 37Z" />
                </>
              )}
            </g>
          ))}
          <path d="M20 60C20 16 100 16 100 60Q108 91 60 91Q12 91 20 60Z" />
          {['tiger', 'cat'].includes(key) && (
            <path stroke="#a95532" fill="none" strokeWidth="4" d="M50 33l2 6m8-8v11m10-9-2 6" />
          )}
          <path fill="#fff5df" stroke="none" d="M26 71Q48 76 60 61Q72 76 94 71Q91 87 60 88Q29 87 26 71" />
          {[0, 1].map((i) => (
            <g key={i} transform={i ? 'translate(120 0) scale(-1 1)' : undefined}>
              {panda && (
                <ellipse
                  cx="43"
                  cy="60"
                  rx="10"
                  ry="12"
                  fill="#443933"
                  stroke="none"
                  transform="rotate(22 43 60)"
                />
              )}
              {pose === 'bow' ? (
                <path d="M37 57l9 4-9 3" fill="none" />
              ) : (
                <ellipse cx="44" cy="60" rx="3" ry="4" fill={panda ? 'white' : '#43342f'} stroke="none" />
              )}
              <ellipse cx="32" cy="69" rx="6" ry="3" fill="#ed9389" stroke="none" />
            </g>
          ))}
          <path d="M53 70q4 6 7-1q3 7 7 1M58 66h4l-2 2z" fill="none" />
        </g>
        <ellipse cx={pose === 'bow' ? 49 : 39} cy="100" rx="11" ry="8" fill="#fff5e5" />
        <ellipse
          className={styles.paw}
          cx={pose === 'bow' ? 71 : 81}
          cy="100"
          rx="11"
          ry="8"
          fill="#fff5e5"
        />
      </g>
    </svg>
  );
}

export function Sticker({ pose, preview = false }: { pose?: Social['sticker']; preview?: boolean }) {
  const [hidden, setHidden] = useState(false);
  if (hidden || !pose || pose === 'none') return null;
  return (
    <div className={styles.sticker}>
      <div>
        <Animal skin={pose === 'bow' ? 'cat' : 'bunny'} pose={pose} />
      </div>
      <span>{pose === 'bow' ? '拜託，幫我填一份！' : '嗨，很高興遇見你！'}</span>
      {!preview && (
        <button type="button" aria-label="收起迎賓動畫" onClick={() => setHidden(true)}>
          ×
        </button>
      )}
    </div>
  );
}
export function CommunitySettings({
  value = defaults,
  onChange,
  disabled,
}: {
  value?: Social;
  onChange: (v: Social) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className={styles.settings} disabled={disabled}>
      <legend>問卷小佈置</legend>
      <label>
        迎賓動畫
        <select
          value={value.sticker}
          onChange={(e) => onChange({ ...value, sticker: e.target.value as Social['sticker'] })}
        >
          <option value="none">不放動畫</option>
          <option value="bow">橘子貓 · 跪地拜託</option>
          <option value="wave">雪兔 · 揮手歡迎</option>
        </select>
      </label>
      <Sticker pose={value.sticker} preview />
      <label>
        <input
          type="checkbox"
          aria-label="公開參與名單"
          checked={value.roster}
          onChange={(e) => onChange({ ...value, roster: e.target.checked })}
        />
        公開參與名單
      </label>
      <small>僅限發卷者與已交卷者查看。填答者自願加入，以本卷專屬化名顯示。</small>
      <label>
        <input
          type="checkbox"
          aria-label="開放交卷後討論"
          checked={value.discussion}
          onChange={(e) => onChange({ ...value, discussion: e.target.checked })}
        />
        開放交卷後討論
      </label>
      <small>發卷者可在統計頁回覆或隱藏留言。關閉後停止顯示，重新開啟會保留原有紀錄。</small>
    </fieldset>
  );
}
