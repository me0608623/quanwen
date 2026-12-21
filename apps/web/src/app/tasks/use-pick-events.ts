'use client';
import { useEffect, useRef } from 'react';
import { api } from '@/lib/api';

type Action = 'placed' | 'seen' | 'clicked';
function record(id:string,ticket:string,event:Action) {
  void api.post('/tasks/recommendations',{id,ticket,event},{timeout:5000}).catch(()=>undefined);
}

export function usePickEvents(id?:string,ticket?:string) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (!id || !ticket || !card.current) return;
    const node = card.current;
    let visible = false;
    let seen = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      if (seen || !visible || document.visibilityState!=='visible') return;
      timer = setTimeout(()=>{
        if (document.visibilityState!=='visible') return;
        seen = true;
        record(id,ticket,'seen');
      },1000);
    };
    record(id,ticket,'placed');
    if (typeof IntersectionObserver==='undefined') return;
    const observer = new IntersectionObserver(entries=>{
      visible = (entries.at(-1)?.intersectionRatio ?? 0)>=.5;
      update();
    },{threshold:[0,.5]});
    observer.observe(node);
    document.addEventListener('visibilitychange',update);
    return ()=>{
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',update);
    };
  },[id,ticket]);
  return {card, click:()=>{ if (id && ticket) record(id,ticket,'clicked'); }};
}
