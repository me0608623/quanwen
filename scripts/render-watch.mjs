// The only mutable action is a single rollback of this workflow's newly live
// API. Require the previous deployment to have been live and healthy first.
import { setTimeout as sleep } from 'node:timers/promises';
import { classifyStatus } from './render-watch-status.mjs';
import { pathToFileURL } from 'node:url';

const production = 'srv-d8hsdilckfvc73b4r8a0';
const valid = id => /^dep-[a-z0-9]+$/.test(id);
const origin = 'https://quanwen-api.onrender.com';

export async function probes(request = fetch, cold = false) {
  const check = async (path, expected) => {
    try {
      // On a sleeping instance keep one anonymous connection open through boot.
      const timeout = cold && path === '/health' ? 120000 : 15000;
      const r = await request(origin + path, { redirect:'error', signal:AbortSignal.timeout(timeout) });
      const state = classifyStatus(r.status, expected, r.headers.get('retry-after'));
      if (state !== 'inspect') {
        // Keep known status information if discarding the body fails.
        try { await r.body?.cancel(); } catch { /* response already closed */ }
        return state;
      }
      if (path === '/health') {
        const mime = r.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (mime !== 'application/json') {
          await r.body?.cancel();
          return 'unknown';
        }
        return (await r.json())?.status === 'ok' ? 'ok' : 'bad';
      }
      await r.body?.cancel();
      return 'ok';
    } catch { return 'unknown'; }
  };
  // Never send a second wake request while health is throttled or ambiguous.
  const health = await check('/health', 200);
  return health === 'ok' ? check('/api/v1/tasks', 401) : health;
}

export async function release({api, probe, wait, log}) {
  const recent = async () => (await api('/deploys?limit=5')).map(row => row.deploy);
  const previous = (await recent())[0];
  if (!valid(previous?.id) || previous.status !== 'live') throw Error('Confirm current live revision before promotion');
  // Share a bounded cooldown budget across preflight and verification.
  // Stop rather than violating a long Retry-After or retrying a deploy POST.
  let remaining = 660000;
  let strikes = 0;
  async function pause(state, fallback) {
    if (!state?.limited) {
      strikes = 0;
      return wait(fallback);
    }
    const value = state.hint?.trim() || '';
    const seconds = /^\d+$/.test(value) ? Number(value) : 0;
    const date = Date.parse(value);
    const hint = seconds ? seconds * 1000 :
      Number.isFinite(date) && new Date(date).toUTCString() === value ? date - Date.now() : 0;
    const delay = Math.max(hint, [60000, 75000, 90000, 90000][Math.min(strikes++, 3)]);
    if (delay > remaining) throw Error('Render cooldown exceeds verification budget');
    remaining -= delay;
    log('Render throttled, waiting ' + Math.ceil(delay / 1000) + 's');
    await wait(delay);
  }
  let ready = false;
  let cold = true;
  // Extra preflight slots only for a sleeping host. A failed probe never retries the deployment itself.
  for (let i=0; i<8; i++) {
    const state = await probe(cold);
    cold = Boolean(state?.limited);
    log('Preflight ' + (i + 1) + ': ' + (state?.limited ? 'throttled' : state));
    if (state === 'ok') { ready=true; strikes=0; break; }
    if (i >= 4 && !state?.limited) break;
    if (i < 7) await pause(state, 12000);
  }
  if (!ready) throw Error('Current service could not be verified');
  const before = (await recent())[0];
  if (before?.id !== previous.id || before.status !== 'live') throw Error('Concurrent release');
  const {id} = await api('/deploys',{clearCache:'do_not_clear'});
  if (!valid(id) || previous.id === id) throw Error('Unexpected deploy id');
  log('Render deploy '+id);
  for (let i=0;i<60;i++) {
    await wait(10000);
    const current = await api('/deploys/'+id);
    if (current.status === 'live') {
      let consecutive=0;
      for (let k=0;k<6;k++) {
        const state=await probe(false);
        if (state==='ok') { log('API and access gate verified'); return; }
        consecutive=state==='bad'?consecutive+1:0;
        if (consecutive===3) {
          const [head,prior] = await recent();
          if (head?.id!==id || head.status!=='live' || prior?.id!==previous.id || prior.status!=='deactivated')
            throw Error('Concurrent release, automatic rollback cancelled');
          await api('/rollback',{deployId:previous.id});
          throw Error('Rollback requested to '+previous.id+' after repeated failed checks. Verify recovery.');
        }
        if (k < 5) await pause(state, 15000);
      }
      throw Error('Post-deploy checks inconclusive, inspect service');
    }
    if (/failed|canceled|deactivated/.test(current.status)) throw Error('Deployment did not go live');
  }
  throw Error('Deployment status timeout');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { RENDER_SERVICE_ID, RENDER_API_KEY, GITHUB_REF, GITHUB_REPOSITORY } = process.env;
  if (GITHUB_REF !== 'refs/heads/main' || GITHUB_REPOSITORY !== 'me0608623/quanwen' ||
      RENDER_SERVICE_ID !== production || !RENDER_API_KEY) throw Error('Unexpected deployment environment');
  const api = async (path, body) => {
    const response = await fetch('https://api.render.com/v1/services/'+production+path, {
      redirect:'error', signal:AbortSignal.timeout(30000), method:body?'POST':'GET',
      headers:{Authorization:'Bearer '+RENDER_API_KEY,'Content-Type':'application/json'},
      body:body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw Error('Render HTTP '+response.status);
    return path==='/rollback' ? undefined : response.json();
  };
  await release({api, probe:cold => probes(fetch, cold), wait:sleep, log:console.log});
}
