// Helpers dos testes (sem testes aqui). Zero-dep: só node:fs/os/path/child_process.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runAudit } from '../src/engine.mjs';

// Cria uma árvore temporária a partir de { 'rel/path': 'conteúdo' }. Remove no fim do processo.
export function tree(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ttechspec-test-'));
  for (const [rel, content] of Object.entries(files)) write(root, rel, content);
  process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

export function write(root, rel, content) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

// Roda UMA regra e devolve o resultado dela.
export function runRule(root, rule, extra = {}) {
  return runAudit({ rules: [rule], ...extra }, root)[0];
}

// git com identidade fixa e sem config global/hook do usuário (reprodutível no CI e local).
export function git(root, ...args) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args],
  { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// Repo git com um commit inicial na branch `main`.
export function gitRepo(files = {}) {
  const root = tree(files);
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'init');
  return root;
}
