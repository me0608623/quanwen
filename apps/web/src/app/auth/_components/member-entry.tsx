"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Menu, ArrowRight, Eye, EyeOff, ArrowLeftRight, UserRound } from "lucide-react";
import { Mark } from "@/components/brand/mark";
import { memberHome, memberLink, surveyRef } from "@/lib/member-links";
import { ensureClosedReady } from "@/lib/closed-ready";
import { getToken, setToken, removeToken } from "@/lib/token";
import {getAccount,accountRequest} from "./account-request";
import {SocialButtons, socialNotice, startSocial} from "./member-social";
import s from "./member.module.css";

type Role = "surveyor" | "respondent";
type Mode = "login" | "register";

async function enter(action: Mode | "social/register" | "switch" | "session", survey?:string | null, data?:object) {
  const before = getToken();
  if (action !== "session" && !await ensureClosedReady()) throw new Error();
  if (getToken() !== before) return;
  const res = await fetch("/api/v1/members/" + action, {
    method: data ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: data && JSON.stringify(data), cache:"no-store", redirect:"error",
    signal: AbortSignal.timeout(35000),
  });
  if (getToken() !== before) return;
  if (res.status === 401 && action === "session") { removeToken(); return; }
  if (res.status === 401 && action === "switch") {
    removeToken();
    location.replace("/auth/login?expired=1");
    return;
  }
  if (action==="social/register" && res.status===401) return "授權已逾時，請重新登入。";
  if (action==="social/register" && res.status===409) return "此信箱或登入方式已使用。請用原帳號登入，再到個人資料綁定。";
  if (res.status === 401) return "電子郵件或密碼不正確，請再試一次。";
  if (res.status === 423) return "帳號已停用。你可以申請人工複核。";
  if (res.status === 409) return "無法建立帳號。若已經註冊，請直接登入。";
  if (res.status === 429) return "嘗試次數過多，請稍候一分鐘再試。";
  if (res.status === 400) return "請檢查電子郵件格式和密碼長度。";
  if (!res.ok) throw new Error();
  const { id, kind } = await res.json();
  if (!surveyRef(id) || (kind !== "surveyor" && kind !== "respondent")) throw new Error();
  if (before !== getToken()) return;
  // Only a non-secret owner marker is available to client code.
  setToken(id,id);
  if (survey && kind === "surveyor") return "請選擇「填問卷」並登入，即可開啟分享的問卷。";
  location.replace(memberHome(kind,survey)+((action==="register" || action==="social/register") && !survey ? "?welcome=1" : ""));
}

export function MemberEntry({ mode }: {mode:Mode}) {
  const params = useSearchParams();
  const survey = surveyRef(params.get("survey"));
  const signup = mode === "register";
  const social=params.get("social");
  const onboarding=signup && (social==="google"||social==="line") ? social : null;
  const [role, select] = useState<Role>(survey || (onboarding && params.get("role")==="respondent") ? "respondent" : "surveyor");
  const [visible, reveal] = useState(false);
  const [busy, pending] = useState(false);
  const lock = useRef(false);
  const [message, report] = useState(params.has("expired") ? "登入已逾時，請重新登入。" : socialNotice(social));
  useEffect(() => {
    if (mode !== "login" || params.has("expired") || params.has("reset") || (social ? social!=="success" : !getToken())) return;
    lock.current = true;
    void Promise.resolve().then(() => {pending(true); return enter("session", survey);}).then(msg => report(msg ?? "")).catch(() => {
      report("暫時無法確認登入狀態，請稍後再試。");
    }).finally(() => { lock.current = false; pending(false); });
  }, [mode,params,survey,social]);
  async function authorize(provider:"google"|"line"){
    if(lock.current)return;
    lock.current=true;
    pending(true);
    report("");
    try {
      const issue=await startSocial(provider,role,survey);
      if(issue)report(issue);
    } catch { report("目前無法開啟第三方登入，請稍後再試或使用電子郵件。"); }
    finally {lock.current=false;pending(false);}
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const values = new FormData(event.currentTarget);
    const password = String(values.get("password"));
    if ([...password].length < 15 || new TextEncoder().encode(password).length > 72 || !password.trim()) {
      report("密碼至少 15 個字元，總長度最多 72 位元組。");
      return;
    }
    lock.current = true;
    pending(true);
    report("");
    try {
      if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute("name")==="appeal") {
        const status=await accountRequest("appeal",{email:values.get("email"),password,role});
        report(status===202 ? "已受理帳號複核申請，無需重複送出。" : "未能送出，請稍後重新登入。");
        return;
      }
      const result = await enter(onboarding?"social/register":mode,survey,{...(onboarding?{provider:onboarding}:{}),email:values.get("email"),password,role,
        ...(signup ? {consent:values.has("consent")} : {})});
      if (result) report(result);
    } catch {
      report(signup ? "無法確認註冊結果，請稍後先試著登入。" : "目前無法連線，請檢查網路後再試。");
    } finally { lock.current = false; pending(false); }
  }
  return <main className={s.sheet}>
    <div className={s.art} aria-hidden />
    <section className={s.page} aria-labelledby="entry-heading">
      <Link className={s.mark} href="/" aria-label="回券問首頁"><Mark size={42} animate />券問 <span>QuanWen</span></Link>
      <div className={s.content}>
        <h1 id="entry-heading">{signup ? "建立會員帳號" : "歡迎回來"}</h1>
        {onboarding ? <p>首次使用 {onboarding==="google"?"Google":"LINE"} 進入「{role==="surveyor"?"發問卷":"填問卷"}」。請設定會員信箱與備援密碼，完成信箱驗證後即可直接登入。已有帳號請<a className="underline" href={memberLink("login",survey)}>用原帳號登入</a>，再到個人資料綁定。</p> :
        <p>{survey ? "登入後，繼續填寫分享給你的問卷。" : "一個帳號，隨時切換發問卷與填問卷。"}</p>}
        <form onSubmit={submit} aria-busy={busy}>
          {!survey && !onboarding && <fieldset className={s.roles} disabled={busy}>
            <legend className="sr-only">進入哪個工作區</legend>
            {(["surveyor","respondent"] as const).map(kind =>
              <label key={kind} htmlFor={kind}><input id={kind} type="radio" aria-label={kind==="surveyor" ? "發問卷":"填問卷"} name="role" checked={role===kind} onChange={()=>select(kind)} />
                <span>{kind==="surveyor" ? "發問卷" : "填問卷"}</span></label>)}
          </fieldset>}
          {!onboarding && <SocialButtons busy={busy} onStart={authorize}/>}
          <label className={s.field} htmlFor="member-email">電子郵件
            <input id="member-email" aria-label="電子郵件" type="email" name="email" autoComplete="username" maxLength={254} placeholder="name@example.com" required />
          </label>
          <div className={s.field}>
            <div className={s.line}><label htmlFor="member-password">密碼</label>
              {!signup && <a href="/auth/forgot-password">忘記密碼？</a>}
            </div>
            <div className={s.password}>
              <input id="member-password" aria-label="密碼" name="password" type={visible ? "text":"password"} required
                placeholder={signup ? "至少 15 個字元" : "請輸入密碼"}
                autoComplete={signup ? "new-password" : "current-password"} />
              <button type="button" onClick={()=>reveal(!visible)} aria-label={visible ? "隱藏密碼" : "顯示密碼"}>
                {visible ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </div>
          </div>
          {signup && <label className={s.agree} htmlFor="member-consent"><input id="member-consent" aria-label="我已閱讀並同意服務條款與隱私權政策" type="checkbox" name="consent" required />
            <span>我已閱讀並同意<a href="/#terms" target="_blank" rel="noopener">服務條款</a>與<a href="/#privacy" target="_blank" rel="noopener">隱私權政策</a></span>
          </label>}
          {message && <div role="alert" className={s.error}>{message}</div>}
          <button type="submit" className={s.submit} disabled={busy}>
            {busy ? "連線中…" : signup ? "註冊並進入平台" : "登入"} <ArrowRight size={19} aria-hidden />
          </button>
          {!signup && message.startsWith("帳號已停用") && <button name="appeal" type="submit" disabled={busy}>申請人工複核</button>}
        </form>
        <div className={s.change}>{signup ? "已有帳號？" : "還沒有帳號？"} <a href={memberLink(signup ? "login" : "register",survey)}>{signup ? "登入" : "免費註冊"}</a></div>
      </div>
    </section>
  </main>;
}

export function MemberBar() {
  const [welcome,show] = useState(false);
  const [warning,warn]=useState(false);
  const [memberRole,setMemberRole]=useState<Role>();
  useEffect(()=>{
    let stale=false;
    const refresh=()=>{void getAccount().then(user=>{
      if(stale||!user)return;
      setMemberRole(user.role);
      show(!user.verified);
      warn(!!user.sessions?.some(session=>session.warning && session.active));
    }).catch(()=>{});};
    refresh();
    const changed=(event:StorageEvent)=>{if(event.key==="qw_refresh_account")refresh();};
    window.addEventListener("storage",changed);
    window.addEventListener("focus",refresh);
    return ()=>{stale=true;window.removeEventListener("storage",changed);window.removeEventListener("focus",refresh);};
  },[]);
  const path=usePathname();
  const neutral=path==="/center"||path==="/operations";
  const waiting=neutral&&!memberRole;
  const [menuPath,setMenuPath] = useState('');
  const expanded=menuPath===path;
  const expand=(value:boolean)=>setMenuPath(value?path:'');
  const toggle = useRef<HTMLButtonElement>(null);
  const creator=neutral?memberRole==="surveyor":path.startsWith("/dashboard")||path.startsWith("/mutual");
  const [busy, pending] = useState(false);
  const [message, report] = useState("");
  async function change(logout:boolean) {
    if (busy) return;
    pending(true); report("");
    try {
      if (logout) {
        const before=getToken();
        await accountRequest("logout",{});
        if(before!==getToken())return;
        const res = await fetch("/api/v1/beta/end", {method:"POST",redirect:"error"});
        if (!res.ok) throw new Error();
        removeToken();
        location.replace("/auth/login");
      } else {
        const error = await enter("switch",null,{role:creator ? "respondent":"surveyor"});
        if (error) report(error);
      }
    } catch { report(logout ? "登出未完成，請重試。" : "切換未完成，請重試。"); }
    finally { pending(false); }
  }
  return <>
    <nav className="qw-mast" aria-label="平台導覽">
      <Link href="/" aria-label="券問 QuanWen 首頁"><Mark size={36} animate />券問<span>QuanWen</span></Link>
      {waiting?<span>會員服務</span>:<a href={creator ? "/dashboard":"/tasks"}>{creator ? "問卷管理":"可填問卷"}</a>}
      <a className={s.profile} href="/account" aria-label="個人資料"><UserRound size={19} aria-hidden /><span>個人資料</span></a>
      <button type="button" className={s.switch} disabled={busy||waiting} onClick={()=>change(false)}>
        <ArrowLeftRight size={15} aria-hidden />{waiting?"切換":creator ? "填問卷":"發問卷"}
      </button>
      <button type="button" className={s.exit} disabled={busy} onClick={()=>change(true)}>登出</button>
    </nav>
    <nav aria-label="會員服務" className="border-b border-stone-200 bg-[#faf6ee] text-sm font-semibold text-[#35594f]"
      onKeyDown={e=>{if(e.key==='Escape'&&expanded){expand(false);toggle.current?.focus()}}}>
      {creator && <button ref={toggle} type="button" aria-expanded={expanded} aria-controls="member-links"
        className="mx-auto flex min-h-11 items-center gap-2 px-5 sm:hidden" onClick={()=>expand(!expanded)}>
        <Menu size={17} aria-hidden />{expanded?'收起選單':'問卷與會員選單'}
      </button>}
      <div id="member-links" className={(creator&&!expanded?'hidden sm:flex':'flex')+' flex-wrap justify-center gap-x-5 px-2'}>
        {creator&&<><Link prefetch={false} href="/dashboard/surveys/import" className="py-3" onClick={()=>expand(false)}>匯入問卷</Link>
          <Link prefetch={false} href="/mutual" className="py-3" onClick={()=>expand(false)}>互惠交換</Link></>}
        <a href="/center" className="py-3">問幣與優惠券</a>
        <a href="/center#help" className="py-3">服務紀錄</a>
      </div>
    </nav>
    {warning && <div className={s.note} role="alert">有新的瀏覽器登入，請<a href="/account#devices">確認登入紀錄</a>。</div>}
    {welcome && <div className={s.note} role="status">發布、交卷或領獎前請先驗證信箱。可從<a href="/account">個人資料</a>確認驗證狀態。<button onClick={()=>show(false)} aria-label="關閉提示">×</button></div>}
    {message && <p role="alert" className={s.error}>{message}</p>}
  </>;
}
