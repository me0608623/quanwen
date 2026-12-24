import { useState } from 'react';

const KEY = 'qw:guide:';

function Panel({ member }: { member: string }) {
  const [show, setShow] = useState((): boolean => {
    try { return localStorage.getItem(KEY + member) !== '1'; } catch { return true; }
  });
  const [open, setOpen] = useState(false);
  if (!show) return null;
  const dismiss = (): void => {
    try { localStorage.setItem(KEY + member, '1'); } catch { /* storage blocked */ }
    setShow(false);
  };
  return (
    <details open={open} className='max-w-xl rounded border border-[#224b46] bg-[#faf7f0] p-4 text-[#224b46]'>
      <summary onClick={(e) => { e.preventDefault(); setOpen(!open); }} className='min-h-[44px] cursor-pointer py-2.5 text-base font-semibold'>
        第一次填答
      </summary>
      <ol className='list-decimal space-y-1 pl-5 text-sm'>
        <li>選擇可用時間</li>
        <li>查看問卷資格與獎勵條件</li>
        <li>中途離開可從未完成問卷續答</li>
      </ol>
      <button type='button' onClick={dismiss} className='mt-3 min-h-[44px] rounded border border-[#224b46] px-4 py-2 text-sm font-semibold'>
        不再顯示
      </button>
    </details>
  );
}

export function FirstGuide({ member }: { member: string }) {
  return <Panel key={member} member={member} />;
}
