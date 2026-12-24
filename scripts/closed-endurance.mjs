// Linux only. Run alongside the disposable closed-acceptance server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

export async function runSoak({ health, call, path, balance, surveyor, owner, pid, smoke }) {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.USE_PG_MEM, "true");
  assert.equal(process.env.QW_TRUST_FIXTURES, "1");
  assert.equal(process.env.QW_CLOSED_BETA, "1");
  assert.equal(health.origin, "http://127.0.0.63:3461");
  assert.match(pid, /^[1-9]\d*$/);
  const { summarizeSoak } = await import("../apps/api/dist/common/endurance-summary.js");
  const baseline = await balance(surveyor);
  const routes = [path + "/stats", path + "/conversion", "surveys", "auth/me",
    path + "/analytics/power?n=64&d=0.5&goal=0.8"];
  const rows = [];
  const start = performance.now();
  const elapsed = () => Math.floor((performance.now() - start) / 1000);
  let requests = 0, errors = 0, loops = 0, times = [];
  for (;;) {
    const tick = performance.now();
    try {
      const check = await fetch(health, { signal: AbortSignal.timeout(10000) });
      assert.equal(check.status, 200);
      assert.equal((await check.json()).status, "ok");
      assert.equal(await balance(surveyor), baseline);
      await call(routes[loops % routes.length], surveyor);
      requests += 3;
      if (loops % 3 === 0) {
        const report = await call("beta/overview", owner);
        assert.equal(report.quality.eligible, false);
        assert.deepEqual(report.growth.arms, []);
        assert.equal(report.service.jobs.late, 0);
        await call("beta/overview", surveyor, null, [403]);
        requests += 2;
      }
    } catch {
      errors++;
    }
    loops++;
    times.push(Math.round(performance.now() - tick));
    const sec = elapsed();
    if (sec >= rows.length * 60 || sec >= 18000 || smoke) {
      const status = readFileSync("/proc/" + pid + "/status", "utf8");
      const rss = Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]);
      assert.ok(rss > 0);
      const p95 = times.sort((x, y) => x - y)[Math.floor(0.95 * times.length)];
      const row = { time: new Date().toISOString(), sec, loops, requests, errors, rss, p95 };
      rows.push(row);
      console.log(JSON.stringify(row));
      times = [];
    }
    if (smoke) {
      assert.equal(errors, 0);
      assert.equal(summarizeSoak(rows).pass, false);
      console.log("PASS one-cycle smoke only");
      return;
    }
    if (sec >= 18000) break;
    await wait(5000);
  }
  const summary = summarizeSoak(rows);
  console.log("Endurance", JSON.stringify(summary));
  assert.ok(summary.pass, summary.reason);
}
