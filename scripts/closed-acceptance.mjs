// Only the disposable, in-memory instance recognizes these fixture codes.
import assert from "node:assert/strict";
const root = "http://127.0.0.63:3461/api/v1/";
const health = new URL("/health", root);
for (const origin of ["https://quanwen.tw", "https://beta.quanwen.tw"]) {
  const res = await fetch(health, { headers: { origin } });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), origin);
  assert.equal(res.headers.has("access-control-allow-credentials"), false);
  assert.equal(await res.text(), "");
}
for (const headers of [
  { origin: "https://beta.quanwen.tw.example.org" },
  { origin: "https://quanwen.tw", cookie: "fixture=1" },
  { origin: "https://quanwen.tw", authorization: "Bearer fixture" },
]) {
  const res = await fetch(health, { headers });
  assert.equal(res.status, 403);
  assert.equal(res.headers.has("access-control-allow-origin"), false);
}
assert.equal((await (await fetch(health)).json()).status, "ok");
console.log("PASS anonymous liveness restricted to production web origins");

async function call(path, token, data, status) {
  const res = await fetch(root + path, {
    signal: AbortSignal.timeout(30000),
    method: data ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    body: data && JSON.stringify(data),
  });
  const result = await res.json();
  if (!(status ? status.includes(res.status) : res.ok))
    throw Error(path + " " + res.status + " " + JSON.stringify(result.message));
  return result;
}
const access = (label) =>
  call("beta/access", null, { code: "local-test-only-" + label });
await call("beta/access", null, { code: "not-a-valid-invite" }, [401]);
await call("tasks", null, null, [401]);
const [a, b] = await Promise.all([
  access("surveyor-02"),
  access("surveyor-02"),
]);
assert.equal(a.id, b.id);
const balance = async (token) => (await call("wallet", token)).cashBalance;
assert.equal(await balance(b.token), 5000);
await call("auth/me", a.token);
assert.equal((await call("surveys", a.token)).length, 0);
for (const path of [
  "wallet/deposit",
  "wallet/withdraw",
  "wallet/ecpay/order",
  "wallet/ecpay/callback",
  "auth/login",
  "auth/register",
  "beta/revoke",
])
  await call(path, a.token, {}, [403]);
console.log(
  "PASS invite, concurrent opening credit, empty cohort, payments and membership blocked",
);
const r = await access("respondent-02");
await call("surveys", r.token, {}, [403]);
await call("beta/overview", r.token, null, [403]);
await call("beta/feedback", r.token, { body: "裝置切換測試" });
const admin = await access("owner-01");
const request = {
  kind: "join",
  role: "我想填問卷",
  company: "",
  message: "",
  email: "fixture@example.test",
  code: "123abcde".repeat(4),
  website: "",
  consent: true,
};
const submit = (item, expected) => call("beta/inquiries", null, item, expected);
await submit({ ...request, consent: false }, [400]);
await submit({ ...request, website: "spammer" }, [400]);
await submit({ ...request, kind: "partner" }, [400]);
await submit({ ...request, email: "bad" }, [400]);
const pair = await Promise.all([
  submit(request, [201, 200]),
  submit(request, [201, 200]),
]);
assert.deepEqual(pair, [{ received: true }, { received: true }]);
await submit({ ...request, code: "f".repeat(32) }, [409]);
await submit({ ...request, message: "different" }, [409]);
const enterprise = {
  ...request,
  company: "測試樣本",
  kind: "partner",
  role: "品牌推廣合作",
  message: "測量回訪率",
  code: "f".repeat(32),
};
await submit({ ...enterprise, company: "測試\u202e樣本" }, [400]);
await submit({ ...enterprise, message: "\u200b\u200d" }, [400]);
await submit({ ...enterprise, company: "測試\n樣本" }, [400]);
await submit(enterprise, [201]);
await call("beta/inbox", null, {}, [401]);
await call("beta/inbox", r.token, {}, [403]);
const { items } = await call("beta/inbox", admin.token, {});
assert.equal(items.length, 2);
assert.equal(items[0].company, enterprise.company);
assert.equal(items[1].email, request.email);
assert.ok(!JSON.stringify(items).includes(request.code));
const change = { id: items[1].id, previous: "received", status: "reviewing" };
await call("beta/process", a.token, change, [403]);
await call("beta/process", admin.token, change);
await call("beta/process", admin.token, change, [409]);
await call("beta/progress", null, { code: "0".repeat(32) }, [404]);
const state = await call("beta/progress", null, { code: request.code });
assert.deepEqual(Object.keys(state).sort(), ["status", "updated"]);
assert.equal(state.status, "reviewing");
for (let n = 0; n < 3; n++)
  await submit(
    { ...request, code: String(n + 1).repeat(32), message: "f" + n },
    [201],
  );
await submit({ ...request, code: "8".repeat(32), message: "limit" }, [429]);
console.log(
  "PASS public requests, owner isolation, idempotency, progress and quotas",
);
const overview = await call("beta/overview", admin.token);
assert.equal(overview.seats.length, 65);
assert.deepEqual(Object.keys(overview.service.jobs).sort(), ["late","manual","recovered"]);
assert.deepEqual(overview.service.alerts, []);
assert.equal(overview.quality.common, 0);
assert.deepEqual(overview.growth.retention, [null,null,null]);
assert.deepEqual(overview.growth.arms, []);
assert.equal(overview.quality.eligible, false);
assert.ok(overview.quality.issues.includes("兩款模型尚未完成同一批獨立驗證"));
assert.equal(overview.quality.reviewed, null);
assert.equal(overview.quality.comparison[0].precision, null);
assert.ok(overview.messages.some((m) => m.body === "裝置切換測試"));
const draft = await call("surveys", a.token, {
  title: "封測流程意見調查",
  type: "standard",
  rewardPoints: 20,
  targetCount: 10,
  aiReviewEnabled: false,
  questions: [{ type: "text", title: "本次填答體驗如何？", isRequired: true }],
});
const path = "surveys/" + draft.id;
await call(path + "/publish", a.token, { editorRevision: draft.updatedAt });
const task = "tasks/" + draft.id;
const form = await call(task, r.token);
assert.ok(form.questions.length);
const dto = {
  startToken: form.startToken,
  answers: [
    {
      questionId: form.questions[0].id,
      textAnswer: "我能順利使用兩台裝置進入封測，操作步驟也容易理解。",
    },
  ],
};
await call(task + "/submit", r.token, dto);
await call(task + "/submit", r.token, dto, [400, 409, 403]);
await call(path + "/stats", a.token);
const conversion = await call(path + "/conversion", a.token);
assert.deepEqual(conversion, {funnel:null, paused:[]});
await call(path + "/conversion", r.token, null, [403]);
await call(path + "/conversion", a.token, {}, [403]);
const plan = await call(path + "/analytics/power?n=64&d=0.5&goal=0.8", a.token);
assert.equal(plan.minimum,64);
await call(path + "/analytics/power?n=64&d=0.5&goal=0.8", r.token, null, [403]);
await call(path + "/analytics/regression", a.token, null, [400]);
await call(path + "/analytics/regression", r.token, null, [403]);
await call(path + "/close", a.token, {});
console.log("PASS publish, submit, duplicate blocked, stats and close");
await call("beta/revoke", admin.token, { label: "respondent-02" });
await call("auth/me", r.token, null, [401]);
await call(
  "beta/access",
  null,
  { code: "local-test-only-respondent-02" },
  [401],
);
console.log("PASS feedback and live session revocation");
const shop = await access("merchant-01");
const report = await call("promotions/merchant/report", shop.token);
assert.equal(report.total.issued, 0);
await call("promotions/merchant/report", a.token, null, [403]);
const branded = await call("surveys", shop.token, {
  title: "測試店家滿意度",
  type: "standard",
  rewardPoints: 10,
  targetCount: 10,
  aiReviewEnabled: false,
  isBrandSurvey: true,
  couponTitle: "模擬測試券",
  couponExpiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
  questions: [{ type: "text", title: "你喜歡什麼口味？", isRequired: true }],
});
await call("surveys/" + branded.id + "/publish", shop.token, {
  editorRevision: branded.updatedAt,
});
console.log("PASS simulated merchant, scoped report and coupon campaign");

// Keep publication, private attachments, branch denominators and exports in the release gate.
await import("./field-acceptance.mjs");

if (process.argv[2] === "--soak" || process.argv[2] === "--smoke") {
  const { runSoak } = await import("./closed-endurance.mjs");
  await runSoak({
    health, call, path, balance, surveyor: a.token, owner: admin.token,
    pid: process.argv[3], smoke: process.argv[2] === "--smoke",
  });
}

// Guest identities are independent of the fixed invitation cohort.
const guestAccess = async (guest, key, status = 200) => {
  const response = await fetch(root + "beta/access", {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "x-qw-guest": key } : {}) },
    body: JSON.stringify({ guest }),
  });
  assert.equal(response.status, status);
  return response.json();
};
for (const guest of ["merchant", "owner", "admin", null, {}, ""]) {
  await guestAccess(guest, null, 400);
}
await call("beta/access", null, { guest: "respondent", code: "local-test-only-owner-01" }, [400]);
const guestAuthor = await guestAccess("surveyor");
const otherAuthor = await guestAccess("surveyor");
const guestReader = await guestAccess("respondent");
assert.notEqual(guestAuthor.id, otherAuthor.id);
assert.notEqual(guestReader.id, guestAuthor.id);
assert.match(guestAuthor.guestKey, /^[a-f0-9]{64}$/);
await call("beta/access", null, { code: guestAuthor.guestKey }, [401]);
for (const who of [guestAuthor, guestReader]) {
  await call("beta/overview", who.token, null, [403]);
  await call("promotions/merchant/report", who.token, null, [403]);
  await call("wallet/withdraw", who.token, {}, [403]);
  await call("auth/register", who.token, {}, [403]);
}
await call("surveys", guestReader.token, null, [403]);
const example = await call("surveys", guestAuthor.token, {
  title: "訪客問卷範例", type: "standard", rewardPoints: 10, targetCount: 10,
  aiReviewEnabled: false, questions: [{ type: "text", title: "如何改進？", isRequired: true }],
});
const draftPath = "surveys/" + example.id;
assert.equal((await call("surveys", otherAuthor.token)).length, 0);
await call(draftPath, otherAuthor.token, null, [403, 404]);
const reopened = await guestAccess("surveyor", guestAuthor.guestKey);
assert.equal(reopened.id, guestAuthor.id);
assert.equal((await call("surveys", reopened.token))[0].id, example.id);
assert.equal(await balance(reopened.token), 5000);
await call(draftPath + "/publish", reopened.token, { editorRevision: example.updatedAt });
const guestPath = "tasks/" + example.id;
const guestTask = await call(guestPath, guestReader.token);
const reply = { startToken: guestTask.startToken, answers: [
  { questionId: guestTask.questions[0].id, textAnswer: "希望能保留之前的進度，讓填答更方便。" },
]};
await call(guestPath + "/submit", guestReader.token, reply);
await call(guestPath + "/submit", guestReader.token, reply, [400, 403, 409]);
await call(draftPath + "/stats", guestAuthor.token);
await call(draftPath + "/stats", otherAuthor.token, null, [403,404]);
const guestSeat = await call("beta/session", guestReader.token);
await call("beta/revoke", admin.token, { label: guestSeat.label });
await call("beta/session", guestReader.token, null, [401]);
await guestAccess("respondent", guestReader.guestKey, 401);
console.log("PASS direct guest entry, isolated drafts, survey completion, revocation and restricted privileges");
