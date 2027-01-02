"use client";
import {Journal} from '@/components/reader-journal';

import {useState,useEffect,useRef,type FormEvent} from "react";
import {ArrowLeft, CheckCircle2, Mail} from "lucide-react";
import {Mark} from "@/components/brand/mark";
import {memberHome} from "@/lib/member-links";
import {REGION_OPTIONS,AGE_RANGE_OPTIONS,GENDER_OPTIONS,EMPLOYMENT_OPTIONS} from "@/lib/profile-options";
import {getAccount,accountRequest,type Account,type Details} from "../auth/_components/account-request";
import {SocialLinks, ContactVerification} from "../auth/_components/member-social";
import {Security} from "./security";
import s from "./account.module.css";

const options=[
  ["region","居住縣市",REGION_OPTIONS],["ageRange","年齡層",AGE_RANGE_OPTIONS],
  ["gender","性別",GENDER_OPTIONS],["occupation","就業狀態",EMPLOYMENT_OPTIONS],
] as const;
const expired=()=>location.replace("/auth/login?expired=1");

export default function AccountPage() {
  const [account,set]=useState<Account|null>(null);
  const [failed,fail]=useState(false);
  useEffect(()=>{
    if(process.env.NEXT_PUBLIC_CLOSED_BETA!=="1"){ location.replace("/profile");return; }
    let stale=false;
    let version=0;
    const load=()=>{
      const request=++version;
      void getAccount().then(user=>{
        if(stale||request!==version)return;
        if(!user)return expired();
        set(current=>current && current.id===user.id ? {...current,verified:user.verified,
          sessions:user.sessions,role:user.role,mailReady:user.mailReady} : user);
        fail(false);
      }).catch(()=>{if(!stale && request===version)fail(true);});
    };
    load();
    window.addEventListener("focus",load);
    const refresh=(event:PageTransitionEvent)=>{ if(event.persisted) location.reload(); };
    const changed=(event:StorageEvent)=>{if(event.key==="qw_refresh_account")load();else if(event.key==="qw_token" || !event.key) location.reload();};
    window.addEventListener("pageshow",refresh);
    window.addEventListener("storage",changed);
    return ()=>{stale=true;window.removeEventListener("focus",load);window.removeEventListener("pageshow",refresh);window.removeEventListener("storage",changed);};
  },[]);
  return <main className={s.paper}>
    <header><a href={account ? memberHome(account.role) : "/auth/login"}><ArrowLeft size={18}/>回工作區</a>
      <span><Mark size={32}/>券問</span></header>
    {account ? <Editor key={account.id} user={account}/> : <p role="status">{failed ? <>連線中斷，<button onClick={()=>location.reload()}>重新載入</button></> : "讀取個人資料中…"}</p>}
  </main>;
}

function Editor({user}:{user:Account}){
  const [saved,save]=useState<Details>(user);
  const [draft,edit]=useState<Details>(user);
  const [info,report]=useState("");
  const [notice,notify]=useState("");
  const [remaining,tick]=useState(0);
  const [busy,wait]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{
    if(remaining<=0)return;
    const timer=setTimeout(()=>tick(remaining-1),1000);
    return ()=>clearTimeout(timer);
  },[remaining]);
  async function send(event?:FormEvent<HTMLFormElement>){
    event?.preventDefault();
    if(lock.current)return;
    const {region,gender,ageRange,occupation}=draft;
    const details={region,gender,ageRange,occupation,displayName:draft.displayName.trim()};
    if(event && (!details.displayName || [...details.displayName].length>30))return report("請輸入 1 到 30 字的暱稱。");
    lock.current=true;wait(true);
    const status=event ? await accountRequest("account",{id:user.id,details}) : await accountRequest("resend",{id:user.id});
    lock.current=false;wait(false);
    if(status===401)return expired();
    if(event){
      if(status===200){save(details);edit(details);report("已儲存個人資料。");}
      else report(status===400 ? "請確認暱稱與選項，或重新載入以確認帳號。" : "未能確認儲存結果，請稍後重試。");
    }else{
      if(status===202 || status===429)tick(60);
      notify(status===202 ? "驗證信已排入寄送，請在 30 分鐘內開啟最新連結。" : status===429 ? "剛寄出過驗證信或已驗證，請稍後重新整理。" : "寄送失敗，請稍後再試。");
    }
  }
  return <>
    <h1>個人資料</h1>
    <div className={s.spread}>
      <section>
        <h2><Mail size={20}/>帳號與安全</h2>
        <strong>{user.email || "免密碼會員"}</strong>
        <p>了解資料用途與會員權益，請見<a href="/privacy" target="_blank" rel="noopener">隱私權政策</a>與<a href="/terms" target="_blank" rel="noopener">服務條款</a>。停用帳號不會自動刪除紀錄。需要刪除資料時，請<a href="/privacy#chapter-4" target="_blank" rel="noopener">提出個資請求</a>。</p>
        {user.verified ? <p className={s.done}><CheckCircle2 size={17}/>信箱已驗證</p> :
          user.passwordless ? <ContactVerification user={user}/> : <><p>信箱尚未驗證。請開啟驗證信，輸入目前密碼完成確認。</p>
          {user.mailReady && <button type="button" disabled={busy || !!remaining} onClick={()=>send()}>{remaining ? remaining+" 秒後可重寄" : "重寄驗證信"}</button>}</>}
        <p role="status">{notice}</p>
        {user.passwordless ? <p>登入時請使用已綁定的帳號。若無法登入，請先向該平台復原帳號。</p> : user.mailReady ? <a href="/auth/forgot-password">透過信箱重設密碼</a> : <p>目前無法寄送帳號信件，請稍後再試。</p>}
      </section>
      {user.verified && <Journal shop/>}
      <form onSubmit={send} aria-busy={busy} onChange={()=>report("")}>
        <label>暱稱<input aria-label="暱稱" disabled={busy} required value={draft.displayName} autoComplete="nickname" onChange={e=>edit({...draft,displayName:e.target.value})}/></label>
        <p>以下資料可協助媒合問卷。選擇「不提供」即可清除該欄位。</p>
        <fieldset disabled={busy}><legend className="sr-only">選填資料</legend>
          {options.map(([key,title,items])=><label key={key}>{title}
            <select aria-label={title} value={draft[key]??""} onChange={e=>edit({...draft,[key]:e.target.value||null})}>
              <option value="">不提供</option>
              {items.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
            </select></label>)}
        </fieldset>
        <footer>
          <button type="button" disabled={busy} onClick={()=>{edit(saved);report("已還原上次儲存的內容。");}}>取消變更</button>
          <button type="submit" disabled={busy}>儲存變更</button>
        </footer>
        <div role="status">{info}</div>
      </form>
    </div>
    <SocialLinks user={user}/>
    <Security user={user} key={JSON.stringify(user.sessions)}/>
  </>;
}
