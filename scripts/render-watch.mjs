// The only mutable action is a single rollback of this workflow's newly live
// API. Require the previous deployment to have been live and healthy first.
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const production = 'srv-d8hsdilckfvc73b4r8a0';
const valid = id => /^dep-[a-z0-9]+$/.test(id);
const origin = 'https://quanwen-api.onrender.com';

async function probes() {
  const check = async (path, expected) => {
    try {
      const r = await fetch(origin + path, { redirect:'error', signal:AbortSignal.timeout(15000) });
      if (r.status !== expected) {
        await r.body?.cancel();
        // Do not roll back on ambiguous network failures or edge throttling.
        return r.status === 429 || r.status === 503 ? 'unknown' : 'bad';
      }
      if (path === '/health') return (await r.json()).status === 'ok' ? 'ok' : 'bad';
      await r.body?.cancel();
      return 'ok';
    } catch { return 'unknown'; }
  };
  const values = await Promise.all([check('/health',200), check('/api/v1/tasks',401)]);
  return values.includes('bad') ? 'bad' : values.includes('unknown') ? 'unknown' : 'ok';
}

export async function release({api, probe, wait, log}) {
  const recent = async () => (await api('/deploys?limit=5')).map(row => row.deploy);
  const previous = (await recent())[0];
  if (!valid(previous?.id) || previous.status !== 'live') throw Error('Confirm current live revision before promotion');
  let ready = false;
  for (let i=0; i<5; i++) {
    if (await probe() === 'ok') { ready=true; break; }
    await wait(12000);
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
        const state=await probe();
        if (state==='ok') { log('API and access gate verified'); return; }
        consecutive=state==='bad'?consecutive+1:0;
        if (consecutive===3) {
          const [head,prior] = await recent();
          if (head?.id!==id || head.status!=='live' || prior?.id!==previous.id || prior.status!=='deactivated')
            throw Error('Concurrent release, automatic rollback cancelled');
          await api('/rollback',{deployId:previous.id});
          throw Error('Rollback requested to '+previous.id+' after repeated failed checks. Verify recovery.');
        }
        await wait(15000);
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
  await release({api, probe:probes, wait:sleep, log:console.log});
}
