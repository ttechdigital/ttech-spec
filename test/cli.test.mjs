// Smoke do CLI ponta a ponta: init → audit passa limpo, morde violado; --json/--sarif/--observe.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tree, write } from './_helpers.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'cli.mjs');
const run = (cwd, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });

function initRepo() {
  const root = tree();
  const r = run(root, 'init');
  assert.equal(r.status, 0, r.stderr);
  return root;
}

describe('cli', () => {
  test('--version bate com o package.json', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(CLI), '..', 'package.json'), 'utf8'));
    assert.equal(run(tree(), '--version').stdout.trim(), pkg.version);
  });

  test('init scaffolda .ttechspec/ + slash commands', () => {
    const root = initRepo();
    for (const p of ['.ttechspec/ttechspec.config.json', '.ttechspec/presets/base.json', '.ttechspec/specs/_template.md',
      '.ttechspec/modules/_template.yaml', '.ttechspec/conventions.md', '.claude/commands/clarify.md']) {
      assert.ok(fs.existsSync(path.join(root, p)), `falta ${p}`);
    }
  });

  test('init é idempotente (não sobrescreve)', () => {
    const root = initRepo();
    const r = run(root, 'init');
    assert.equal(r.status, 0);
    assert.match(r.stderr, /já existe/);
  });

  test('audit sem config sai com 2', () => {
    assert.equal(run(tree(), 'audit').status, 2);
  });

  test('audit PASSA numa árvore limpa', () => {
    const root = initRepo();
    write(root, 'src/a.ts', 'try { x() } catch (e) { log(e) }\n');
    const r = run(root, 'audit');
    assert.equal(r.status, 0, r.stdout);
  });

  test('audit MORDE num caso violado (exit != 0)', () => {
    const root = initRepo();
    write(root, 'src/a.ts', 'try { x() } catch (e) {}\n');
    const r = run(root, 'audit');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /FAIL/);
    assert.match(r.stdout, /src\/a\.ts:1/);
  });

  test('--observe não reprova; --json e --sarif estruturados', () => {
    const root = initRepo();
    write(root, 'src/a.ts', 'catch (e) {}\n');
    assert.equal(run(root, 'audit', '--observe').status, 0);

    const j = run(root, 'audit', '--json');
    assert.equal(j.status, 1);
    const d = JSON.parse(j.stdout);
    assert.equal(d.ok, false);
    assert.equal(d.fails, 1);

    const s = JSON.parse(run(root, 'audit', '--sarif').stdout);
    assert.equal(s.version, '2.1.0');
    const res = s.runs[0].results[0];
    assert.equal(res.ruleId, 'empty-catch');
    assert.equal(res.level, 'error');
    assert.equal(res.locations[0].physicalLocation.artifactLocation.uri, 'src/a.ts');
  });

  test('waiver no config não reprova e aparece no resumo', () => {
    const root = initRepo();
    write(root, 'src/a.ts', 'catch (e) {}\n');
    const cfgPath = path.join(root, '.ttechspec', 'ttechspec.config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.waivers = [{ rule: 'empty-catch', reason: 'legado', expires: '2999-01-01' }];
    fs.writeFileSync(cfgPath, JSON.stringify(cfg));
    const r = run(root, 'audit', '--json');
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.stdout).waived, 1);
  });

  test('clarify --json ranqueia specs e calcula traceability', () => {
    const root = initRepo();
    write(root, '.ttechspec/specs/a.md', '# A\nTODO\n## Requirements\n- FR-001 x\n## Tasks\n- [x] t (FR-001)\n');
    const d = JSON.parse(run(root, 'clarify', '--json').stdout);
    assert.equal(d.specs.length, 1);
    assert.equal(d.pendingTotal, 1);
    assert.equal(d.specs[0].status, 'done');
    assert.equal(d.traceRollup.pct, 100);
  });

  test('catalog --json lê módulos e ignora yaml sem slug', () => {
    const root = initRepo();
    write(root, '.ttechspec/modules/billing.yaml', 'slug: billing\nowner: time-a\nlifecycle: production\ndependsOn:\n  - auth\n');
    write(root, '.ttechspec/modules/architecture.yaml', 'layers: []\n');
    const d = JSON.parse(run(root, 'catalog', '--json').stdout);
    assert.equal(d.total, 1);
    assert.deepEqual(d.modules[0].dependsOn, ['auth']);
  });

  test('state emite snapshot JSON com gate/specs/catalog', () => {
    const root = initRepo();
    const d = JSON.parse(run(root, 'state').stdout);
    for (const k of ['project', 'generatedAt', 'gate', 'specs', 'catalog']) assert.ok(k in d, `falta ${k}`);
    assert.equal(d.gate.ok, true);
  });
});
