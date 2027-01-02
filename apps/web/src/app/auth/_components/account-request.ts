import { ensureClosedReady } from "@/lib/closed-ready";

export type Details = {displayName:string; region:string|null; ageRange:string|null; gender:string|null; occupation:string|null};
export type Session = {id:string;device:string;created:string;current:boolean;active:boolean;warning:boolean};
export type Account = Details & {sessions:Session[];id:string; passwordless?:boolean; email:string; verified:boolean; mailReady:boolean; role:"surveyor"|"respondent"};

async function request(action:string, data?:object) {
  if (!["forgot","verify","reset","resend","account","appeal","security","logout"].includes(action) || !await ensureClosedReady()) throw new Error();
  return fetch("/api/v1/members/"+action,{
    method:data ? "POST":"GET",headers:{"Content-Type":"application/json"},
    body:data && JSON.stringify(data), credentials:"same-origin", redirect:"error",
    cache:"no-store", signal:AbortSignal.timeout(25000),
  });
}
export async function accountRequest(action:string,data?:object):Promise<number> {
  try {return (await request(action,data)).status;} catch {return 0;}
}
export async function getAccount():Promise<Account|null> {
  const response=await request("account");
  if (response.status===401) return null;
  if (!response.ok) throw new Error();
  return response.json();
}
