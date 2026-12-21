// Prepare an isolated recovery commit. Never reset a branch, run migrations or publish.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const target = process.argv[2] ?? '';
const branch = 'codex/repair-local-surveys';
const previous = '489a95d16bb2c7b2b78d55b034fbd064e6a51300';
if (
  git('branch', '--show-current') !== branch ||
  !/^[a-f0-9]{40}$/.test(target)
)
  throw Error('僅接受預覽分支的完整提交編號');
const head = git('rev-parse', 'HEAD');
if (target === head) throw Error('已是指定版本');
git('merge-base', '--is-ancestor', target, head);
git('merge-base', '--is-ancestor', previous, target);
const staging = mkdtempSync(join(tmpdir(), 'qw-recovery-'));
try {
  // The immediately preceding release is the only pre-gate version allowed.
  if (target === previous) {
    if (git('rev-parse', 'HEAD^') !== previous)
      throw Error('只允許首次更新復原至舊版');
  } else {
    git('worktree', 'add', '--detach', staging, target);
    try {
      execFileSync(process.execPath, ['scripts/preview-gate.mjs', 'check'], {
        cwd: staging,
        stdio: 'inherit',
      });
    } finally {
      git('worktree', 'remove', staging);
    }
  }
  const tree = git('rev-parse', target + '^{tree}');
  const restore = git(
    'commit-tree',
    tree,
    '-p',
    head,
    '-m',
    'revert(preview): recover tested revision ' + target,
  );
  if (
    git('rev-parse', restore + '^{tree}') !== tree ||
    git('rev-parse', 'HEAD') !== head
  )
    throw Error('版本變動，請重新檢查');
  console.log('已建立未發布的復原提交', restore);
  console.log('git diff --stat HEAD', restore);
  console.log('git merge --ff-only', restore);
  console.log('git push origin HEAD:refs/heads/' + branch);
} finally {
  if (existsSync(staging)) rmdirSync(staging);
}
