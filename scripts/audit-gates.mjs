const AUDIT_JOB = 'audit';
const AUDIT_USES = './.github/workflows/dependency-audit.yml';
const AUDIT_FORBIDDEN_KEYS = ['needs', 'if', 'continue-on-error', 'permissions', 'secrets'];
const GATED_FORBIDDEN_KEYS = ['if', 'continue-on-error', 'permissions'];

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function enforce(condition, message) {
  if (!condition) throw new Error(message);
}

function needsOnlyAudit(needs) {
  if (needs === AUDIT_JOB) return true;
  return Array.isArray(needs) && needs.length === 1 && needs[0] === AUDIT_JOB;
}

function assertAuditJob(jobs) {
  enforce(hasOwn(jobs, AUDIT_JOB), 'workflow must define an audit job');
  const audit = jobs[AUDIT_JOB];
  enforce(isRecord(audit), 'audit job must be an object');
  enforce(hasOwn(audit, 'uses') && audit.uses === AUDIT_USES, 'audit job must use the dependency audit workflow');
  for (const key of AUDIT_FORBIDDEN_KEYS) {
    enforce(!hasOwn(audit, key), `audit job must not define ${key}`);
  }
}

function assertGatedJob(jobs, name) {
  enforce(hasOwn(jobs, name), 'workflow must define every required job');
  const job = jobs[name];
  enforce(isRecord(job), 'required job must be an object');
  enforce(hasOwn(job, 'needs') && needsOnlyAudit(job.needs), 'required job must need only the audit job');
  for (const key of GATED_FORBIDDEN_KEYS) {
    enforce(!hasOwn(job, key), `required job must not define ${key}`);
  }
}

function assertRequiredJobs(requiredJobs) {
  enforce(Array.isArray(requiredJobs) && requiredJobs.length > 0, 'required jobs must be a nonempty array');
  const seen = new Set();
  for (let index = 0; index < requiredJobs.length; index += 1) {
    enforce(hasOwn(requiredJobs, index), 'required jobs must be a dense array');
    const name = requiredJobs[index];
    enforce(
      typeof name === 'string' && name.length > 0 && name !== AUDIT_JOB && !seen.has(name),
      'required jobs must be unique nonempty names other than audit',
    );
    seen.add(name);
  }
}

export function verifyGate(workflow, requiredJobs) {
  enforce(isRecord(workflow), 'workflow must be an object');
  enforce(hasOwn(workflow, 'permissions'), 'workflow permissions must be exactly contents read');
  const { permissions } = workflow;
  enforce(isRecord(permissions), 'workflow permissions must be exactly contents read');
  const scopes = Object.keys(permissions);
  enforce(
    scopes.length === 1 && scopes[0] === 'contents' && permissions.contents === 'read',
    'workflow permissions must be exactly contents read',
  );
  enforce(hasOwn(workflow, 'jobs'), 'workflow must define jobs');
  const { jobs } = workflow;
  enforce(isRecord(jobs), 'workflow jobs must be an object');
  assertAuditJob(jobs);
  assertRequiredJobs(requiredJobs);
  for (const name of requiredJobs) {
    assertGatedJob(jobs, name);
  }
  return requiredJobs.length;
}
