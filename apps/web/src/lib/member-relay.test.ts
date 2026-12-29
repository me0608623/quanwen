// @vitest-environment node
import { expect, it, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "../middleware";
import { closedRelay } from "./closed-relay";

const origin = "https://quanwen.tw";
const id = "6a67de40-0ca4-41ae-8f73-7b5431aefb00";
const url = (path:string) => origin + "/api/v1/" + path;
function post(path:string, cookie="", from=origin, data="{}") {
  return new Request(url(path), {method:"POST",headers:{origin:from,cookie,"content-type":"application/json"},body:data});
}
beforeEach(()=>{vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA","1");});
afterEach(()=>{vi.unstubAllGlobals(); vi.unstubAllEnvs();});

it("preserves only the survey identifier on anonymous or legacy links",()=>{
  for (const path of ["/s/"+id, "/tasks/"+id, "/beta?survey="+id]) {
    const destination = middleware(new NextRequest(origin+path,{headers:{cookie:"qw_closed=old; qw_kind=respondent"}}));
    expect(destination.headers.get("location")).toBe(origin+"/auth/login?survey="+id);
  }
  expect(middleware(new NextRequest(origin+"/beta?survey=//other.example")).headers.get("location")).toBe(origin+"/auth/login");
});
it("rejects anonymous, guest, untrusted and oversized requests before any upstream call",async()=>{
  const fetcher = vi.fn();
  vi.stubGlobal("fetch",fetcher);
  for (const [req,status] of [
    [post("beta/access"),403], [post("members/switch","qw_closed=old"),401],
    [post("members/register","","https://other.example"),403],
    [post("members/login?arg=1"),400], [post("members/login","",origin," ".repeat(4100)),400],
    [new Request(url("tasks"),{headers:{cookie:"qw_closed=old"}}),401],
  ] as const) expect((await closedRelay(req)).status).toBe(status);
  expect(fetcher).not.toHaveBeenCalled();
});
it("keeps the signed token server-side, rotates and clears both cookies",async()=>{
  const fetcher = vi.fn(async (target:string)=>target.endsWith("/health")
    ? Response.json({status:"ok"})
    : Response.json({id,kind:"respondent",token:"synthetic-session"}));
  vi.stubGlobal("fetch",fetcher);
  for (const action of ["login","register","switch"]) {
    const r=await closedRelay(post("members/"+action,"__Host-qw_member=previous"));
    expect(await r.json()).toEqual({id,kind:"respondent"});
    expect(r.headers.get("set-cookie")).toContain("__Host-qw_member=synthetic-session");
    expect(r.headers.get("set-cookie")).toContain("__Host-qw_member_role=respondent");
    expect(r.headers.get("set-cookie")).toMatch(/Secure; HttpOnly|HttpOnly; Secure/);
    const options=vi.mocked(fetch).mock.calls.at(-1)?.[1];
    expect(new Headers(options?.headers).get("authorization")).toBe(action==="switch"?"Bearer previous":null);
  }
  const out=await closedRelay(post("beta/end","__Host-qw_member=previous"));
  expect(out.headers.get("set-cookie")).toMatch(/__Host-qw_member=;[^,]*Max-Age=0|__Host-qw_member=;.*Max-Age=0/);
});
