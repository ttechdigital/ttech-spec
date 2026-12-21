// Suíte dos 9 tipos de regra do engine. Cada tipo prova os dois lados do gate:
// PASSA numa árvore limpa e MORDE (ok=false) num caso violado.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { tree, write, runRule, git, gitRepo } from './_helpers.mjs';

const EMPTY_CATCH = 'catch\\s*(\\([^)]*\\))?\\s*\\{\\s*\\}';

describe('forbidden-pattern', () => {
  const rule = { id: 'empty-catch', type: 'forbidden-pattern', include: ['**/*.ts'], pattern: EMPTY_CATCH };

  test('passa sem ocorrência', () => {
    const r = runRule(tree({ 'src/a.ts': 'try { x() } catch (e) { log(e) }\n' }), rule);
    assert.equal(r.ok, true);
    assert.deepEqual(r.hits, []);
  });

  test('morde e aponta arquivo:linha', () => {
    const r = runRule(tree({ 'src/a.ts': 'ok()\ntry { x() } catch (e) {}\n' }), rule);
    assert.equal(r.ok, false);
    assert.equal(r.severity, 'fail');
    assert.deepEqual(r.hits, ['src/a.ts:2']);
  });

  test('respeita include e exclude', () => {
    const root = tree({
      'src/a.js': 'catch (e) {}\n',          // fora do include
      'src/gen/b.ts': 'catch (e) {}\n',      // excluído
    });
    assert.equal(runRule(root, { ...rule, exclude: ['src/gen/**'] }).ok, true);
  });

  test('flags do regex (case-insensitive)', () => {
    const root = tree({ 'a.ts': 'CONSOLE.LOG(1)\n' });
    const base = { id: 'no-log', type: 'forbidden-pattern', include: ['**/*.ts'], pattern: 'console\\.log' };
    assert.equal(runRule(root, base).ok, true);
    assert.equal(runRule(root, { ...base, flags: 'i' }).ok, false);
  });

  test('ignora diretórios pulados (node_modules, .git, dist)', () => {
    const r = runRule(tree({ 'node_modules/x/a.ts': 'catch (e) {}\n', 'dist/a.ts': 'catch (e) {}\n' }), rule);
    assert.equal(r.ok, true);
  });
});

describe('baseline-count', () => {
  const rule = { id: 'any-count', type: 'baseline-count', include: ['**/*.ts'], pattern: ':\\s*any\\b', baseline: 2 };

  test('passa no limite do baseline', () => {
    const r = runRule(tree({ 'a.ts': 'let a: any\nlet b: any\n' }), rule);
    assert.equal(r.ok, true);
    assert.match(r.detail, /atual=2 baseline=2/);
  });

  test('morde quando a contagem sobe', () => {
    const r = runRule(tree({ 'a.ts': 'let a: any\nlet b: any\nlet c: any\n' }), rule);
    assert.equal(r.ok, false);
    assert.equal(r.hits.length, 3);
  });

  test('ignoreComments não conta // nem *', () => {
    const root = tree({ 'a.ts': '// ex: let x: any\n * let y: any\nlet a: any\n' });
    assert.equal(runRule(root, { ...rule, baseline: 0 }).ok, false);
    const r = runRule(root, { ...rule, baseline: 1, ignoreComments: true });
    assert.equal(r.ok, true);
    assert.match(r.detail, /atual=1/);
  });

  describe('referenceBranch (ratchet diff-aware)', () => {
    test('legado não conta; só linhas novas vs a ref', () => {
      const root = gitRepo({ 'a.ts': 'let a: any\nlet b: any\nlet c: any\n' });
      git(root, 'checkout', '-q', '-b', 'feature');
      const diffRule = { ...rule, baseline: 0, referenceBranch: 'main' };
      let r = runRule(root, diffRule);
      assert.equal(r.ok, true, 'sem linha nova, legado (3) não reprova');
      assert.match(r.detail, /novas=0 \(vs main\)/);

      write(root, 'a.ts', 'let a: any\nlet b: any\nlet c: any\nlet d: any\n');
      r = runRule(root, diffRule);
      assert.equal(r.ok, false);
      assert.deepEqual(r.hits, ['a.ts:4']);
    });

    test('cai pra origin/<ref> quando o ref local não existe (CI)', () => {
      const root = gitRepo({ 'a.ts': 'let a: any\n' });
      git(root, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
      write(root, 'a.ts', 'let a: any\nlet b: any\n');
      const r = runRule(root, { ...rule, baseline: 0, referenceBranch: 'trunk' });
      assert.equal(r.ok, false);
      assert.match(r.detail, /vs trunk/);
      assert.deepEqual(r.hits, ['a.ts:2']);
    });

    test('sem git/ref volta pro modo contagem-total', () => {
      const r = runRule(tree({ 'a.ts': 'let a: any\n' }), { ...rule, baseline: 1, referenceBranch: 'main' });
      assert.equal(r.ok, true);
      assert.match(r.detail, /atual=1 baseline=1/);
    });
  });
});

describe('paired-file', () => {
  const rule = { id: 'has-test', type: 'paired-file', include: ['src/**/*.ts'], companionSuffix: '.test.ts' };

  test('passa quando todo arquivo tem o par', () => {
    const r = runRule(tree({ 'src/a.ts': '', 'src/a.test.ts': '' }), rule);
    assert.equal(r.ok, true);
  });

  test('morde arquivo sem par e não exige par do próprio par', () => {
    const r = runRule(tree({ 'src/a.ts': '', 'src/a.test.ts': '', 'src/b.ts': '' }), rule);
    assert.equal(r.ok, false);
    assert.deepEqual(r.hits, ['src/b.ts (falta b.test.ts)']);
  });

  test('aceita `primary` no lugar de include', () => {
    const r = runRule(tree({ 'svc/x.cs': '' }), { id: 'p', type: 'paired-file', primary: 'svc/*.cs', companionSuffix: '.md' });
    assert.equal(r.ok, false);
  });
});

describe('spec-clarity', () => {
  const rule = { id: 'spec-clarity', type: 'spec-clarity', include: ['specs/**/*.md'], exclude: ['**/_template.md'] };

  test('passa com spec sem pendência (default severity warn)', () => {
    const r = runRule(tree({ 'specs/a.md': '# A\n\nTudo definido.\n' }), rule);
    assert.equal(r.ok, true);
    assert.equal(r.severity, 'warn');
  });

  test('morde spec com marcadores e ranqueia por pendência', () => {
    const root = tree({
      'specs/a.md': '# A\nTODO x\n',
      'specs/b.md': '# B\n[NEEDS CLARIFICATION] y\n??? z\nTODO w\n',
      'specs/_template.md': 'TODO TODO TODO TODO\n',
    });
    const r = runRule(root, rule);
    assert.equal(r.ok, false);
    assert.deepEqual(r.rows.map((x) => [x.file, x.pend]), [['specs/b.md', 3], ['specs/a.md', 1]]);
    assert.deepEqual(r.hits, ['specs/b.md (3 pendências)', 'specs/a.md (1 pendências)']);
  });

  test('maxPending tolera até o limite', () => {
    assert.equal(runRule(tree({ 'specs/a.md': 'TODO\nTODO\n' }), { ...rule, maxPending: 2 }).ok, true);
  });

  test('Clarifications só conta com conteúdo real; tasks parseadas', () => {
    const root = tree({
      'specs/stub.md': '# S\n## Clarifications\n<!-- dica -->\n\n## Tasks\n',
      'specs/real.md': '# R\n## Clarifications\n- Q: x? A: y\n## Tasks\n- [x] feito\n- [ ] falta\n',
    });
    const rows = Object.fromEntries(runRule(root, rule).rows.map((x) => [x.file, x]));
    assert.equal(rows['specs/stub.md'].hasClar, false);
    assert.equal(rows['specs/real.md'].hasClar, true);
    assert.deepEqual(
      { total: rows['specs/real.md'].tasks.total, done: rows['specs/real.md'].tasks.done },
      { total: 2, done: 1 });
  });
});

describe('spec-traceability', () => {
  const rule = { id: 'trace', type: 'spec-traceability', include: ['specs/*.md'] };
  const spec = (tasks) => `# S\n## Requirements\n- FR-001 login\n- SC-002 rápido\n## Tasks\n${tasks}\n`;

  test('passa quando todo requisito tem task', () => {
    const r = runRule(tree({ 'specs/a.md': spec('- [ ] T1 (FR-001)\n- [ ] T2 (SC-002)') }), rule);
    assert.equal(r.ok, true);
    assert.deepEqual({ defined: r.rows[0].defined, covered: r.rows[0].covered }, { defined: 2, covered: 2 });
  });

  test('morde requisito sem task', () => {
    const r = runRule(tree({ 'specs/a.md': spec('- [ ] T1 (FR-001)') }), rule);
    assert.equal(r.ok, false);
    assert.deepEqual(r.hits, ['specs/a.md: SC-002 sem task']);
  });

  test('maxUncovered tolera; órfão só morde com failOrphans', () => {
    const root = tree({ 'specs/a.md': spec('- [ ] T1 (FR-001)\n- [ ] T3 (NFR-009)') });
    assert.equal(runRule(root, { ...rule, maxUncovered: 1 }).ok, true);
    const r = runRule(root, { ...rule, maxUncovered: 1, failOrphans: true });
    assert.equal(r.ok, false);
    assert.ok(r.hits.includes('specs/a.md: task cita NFR-009 inexistente'));
  });
});

describe('catalog-coverage', () => {
  const rule = { id: 'cov', type: 'catalog-coverage', modulesDir: 'src/Modules', catalogDir: 'catalog' };

  test('passa com todo módulo catalogado (PascalCase → kebab)', () => {
    const root = tree({ 'src/Modules/AiInsights/x.cs': '', 'catalog/ai-insights.yaml': 'slug: ai-insights\n' });
    const r = runRule(root, rule);
    assert.equal(r.ok, true);
    assert.equal(r.detail, '1/1 módulos com catálogo');
  });

  test('morde módulo sem entrada no catálogo', () => {
    const root = tree({ 'src/Modules/Billing/x.cs': '', 'src/Modules/Auth/x.cs': '', 'catalog/auth.yaml': '' });
    const r = runRule(root, rule);
    assert.equal(r.ok, false);
    assert.deepEqual(r.hits, ['src/Modules/Billing (falta billing.yaml em catalog)']);
  });

  test('ext configurável', () => {
    const root = tree({ 'src/Modules/Auth/x.cs': '', 'catalog/auth.md': '' });
    assert.equal(runRule(root, { ...rule, ext: '.md' }).ok, true);
  });
});

describe('catalog-field', () => {
  const rule = { id: 'owner', type: 'catalog-field', catalogDir: 'catalog', field: 'owner' };

  test('passa quando toda entrada tem o campo (ignora _template)', () => {
    const root = tree({ 'catalog/a.yaml': 'slug: a\nowner: time-x\n', 'catalog/_template.yaml': 'slug: t\n' });
    assert.equal(runRule(root, rule).ok, true);
  });

  test('morde entrada sem o campo (inclusive aninhado conta)', () => {
    const root = tree({ 'catalog/a.yml': 'metadata:\n  owner: x\n', 'catalog/b.yaml': 'slug: b\n' });
    const r = runRule(root, rule);
    assert.equal(r.ok, false);
    assert.deepEqual(r.hits, ['catalog/b.yaml (falta campo owner)']);
  });

  test('referenceBranch: só arquivo novo precisa cumprir (ratchet)', () => {
    const root = gitRepo({ 'catalog/legado.yaml': 'slug: legado\n' });
    git(root, 'checkout', '-q', '-b', 'feature');
    const ratchet = { ...rule, referenceBranch: 'main' };
    assert.equal(runRule(root, ratchet).ok, true, 'legado sem owner é grandfathered');

    write(root, 'catalog/novo.yaml', 'slug: novo\n');
    git(root, 'add', '-A');
    const r = runRule(root, ratchet);
    assert.equal(r.ok, false);
    assert.deepEqual(r.hits, ['catalog/novo.yaml (falta campo owner)']);
  });
});

describe('cross-reference', () => {
  const rule = {
    id: 'tools-registered', type: 'cross-reference',
    define: { include: ['src/tools/*.cs'], pattern: 'class\\s+(\\w+)\\s*:\\s*IMcpTool' },
    reference: { include: ['src/Program.cs'], pattern: 'AddTool<{name}>' },
  };

  test('passa quando todo símbolo definido é referenciado', () => {
    const root = tree({
      'src/tools/A.cs': 'public class FooTool : IMcpTool {}\n',
      'src/Program.cs': 'services.AddTool<FooTool>();\n',
    });
    const r = runRule(root, rule);
    assert.equal(r.ok, true);
    assert.equal(r.detail, '1/1 referenciados');
  });

  test('morde símbolo definido e não referenciado', () => {
    const root = tree({
      'src/tools/A.cs': 'public class FooTool : IMcpTool {}\npublic class BarTool : IMcpTool {}\n',
      'src/Program.cs': 'services.AddTool<FooTool>();\n',
    });
    const r = runRule(root, rule);
    assert.equal(r.ok, false);
    assert.deepEqual(r.hits, ['BarTool (src/tools/A.cs:2) não referenciado']);
  });

  test('nome é escapado no regex de referência', () => {
    const root = tree({ 'def.txt': 'def a.b\n', 'ref.txt': 'use aXb\n' });
    const r = runRule(root, {
      id: 'x', type: 'cross-reference',
      define: { include: ['def.txt'], pattern: 'def (\\S+)' },
      reference: { include: ['ref.txt'], pattern: 'use {name}' },
    });
    assert.equal(r.ok, false, '"a.b" não pode casar "aXb"');
  });
});

describe('script', () => {
  test('passa com exit 0', () => {
    const r = runRule(tree(), { id: 's', type: 'script', run: 'true' });
    assert.equal(r.ok, true);
  });

  test('morde com exit != 0 e traz o fim da saída', () => {
    const r = runRule(tree(), { id: 's', type: 'script', run: 'echo quebrou; exit 3' });
    assert.equal(r.ok, false);
    assert.equal(r.detail, 'exit 3');
    assert.deepEqual(r.hits, ['quebrou']);
  });

  test('expectExit inverte a expectativa', () => {
    const root = tree();
    assert.equal(runRule(root, { id: 's', type: 'script', run: 'exit 1', expectExit: 1 }).ok, true);
    assert.equal(runRule(root, { id: 's', type: 'script', run: 'true', expectExit: 1 }).ok, false);
  });

  test('roda no root da árvore', () => {
    const root = tree({ 'marker.txt': 'x' });
    assert.equal(runRule(root, { id: 's', type: 'script', run: 'test -f marker.txt' }).ok, true);
  });
});
