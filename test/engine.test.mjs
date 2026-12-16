// Transversais do engine: glob, supressão inline, severity/because, waivers, extends, erros.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { globToRegex, resolveConfig, runAudit } from '../src/engine.mjs';
import { tree, runRule } from './_helpers.mjs';

const EMPTY_CATCH = 'catch\\s*(\\([^)]*\\))?\\s*\\{\\s*\\}';
const rule = { id: 'empty-catch', type: 'forbidden-pattern', include: ['**/*.ts'], pattern: EMPTY_CATCH };

describe('globToRegex', () => {
  const cases = [
    ['**/*.ts', 'a.ts', true], ['**/*.ts', 'src/deep/a.ts', true], ['**/*.ts', 'a.tsx', false],
    ['src/*.ts', 'src/a.ts', true], ['src/*.ts', 'src/x/a.ts', false],
    ['**/test/**', 'test/a.mjs', true], ['**/test/**', 'pkg/test/a.mjs', true],
    ['a.b', 'aXb', false], ['src/**/*.md', 'src/x.md', true],
  ];
  for (const [glob, file, want] of cases) {
    test(`${glob} ${want ? 'casa' : 'não casa'} ${file}`, () => assert.equal(globToRegex(glob).test(file), want));
  }
});

describe('supressão inline (ttechspec-ignore)', () => {
  test('na mesma linha ou na anterior, conta como suprimido', () => {
    const root = tree({
      'a.ts': 'catch (e) {} // ttechspec-ignore: empty-catch\n// ttechspec-ignore: empty-catch\ncatch (e) {}\n',
    });
    const r = runRule(root, rule);
    assert.equal(r.ok, true);
    assert.equal(r.suppressed, 2);
  });

  test('`*` suprime qualquer regra; lista separada por vírgula', () => {
    const root = tree({ 'a.ts': 'catch (e) {} // ttechspec-ignore: *\ncatch (e) {} // ttechspec-ignore: outra, empty-catch\n' });
    assert.equal(runRule(root, rule).ok, true);
  });

  test('id de outra regra não suprime', () => {
    const r = runRule(tree({ 'a.ts': 'catch (e) {} // ttechspec-ignore: outra\n' }), rule);
    assert.equal(r.ok, false);
  });

  test('vale também pro baseline-count', () => {
    const root = tree({ 'a.ts': 'let a: any // ttechspec-ignore: n\n' });
    const r = runRule(root, { id: 'n', type: 'baseline-count', include: ['**/*.ts'], pattern: ':\\s*any', baseline: 0 });
    assert.equal(r.ok, true);
    assert.equal(r.suppressed, 1);
  });
});

describe('severity e because', () => {
  test('severity da regra sobrescreve o default; because surfado', () => {
    const r = runRule(tree({ 'a.ts': 'catch (e) {}\n' }), { ...rule, severity: 'warn', because: 'engole erro' });
    assert.equal(r.severity, 'warn');
    assert.equal(r.because, 'engole erro');
  });

  test('hits vazios quando ok', () => {
    assert.deepEqual(runRule(tree({ 'a.ts': 'x\n' }), rule).hits, []);
  });
});

describe('waivers', () => {
  const root = tree({ 'a.ts': 'catch (e) {}\n' });

  test('waiver ativo marca o resultado (motivo + expires)', () => {
    const r = runRule(root, rule, { waivers: [{ rule: 'empty-catch', reason: 'legado TT-1', expires: '2999-12-31' }] });
    assert.equal(r.ok, false);
    assert.deepEqual(r.waived, { reason: 'legado TT-1', expires: '2999-12-31' });
  });

  test('waiver sem expires vale', () => {
    const r = runRule(root, rule, { waivers: [{ rule: 'empty-catch', reason: 'x' }] });
    assert.ok(r.waived);
  });

  test('waiver expirado volta a reprovar', () => {
    const r = runRule(root, rule, { waivers: [{ rule: 'empty-catch', reason: 'x', expires: '2000-01-01' }] });
    assert.equal(r.waived, undefined);
  });

  test('waiver de outra regra não se aplica', () => {
    assert.equal(runRule(root, rule, { waivers: [{ rule: 'outra' }] }).waived, undefined);
  });
});

describe('resolveConfig (extends)', () => {
  test('herda preset do .ttechspec/presets do consumidor, merge por id', () => {
    const repoDir = tree({
      '.ttechspec/presets/base.json': JSON.stringify({ rules: [
        { id: 'r1', type: 'forbidden-pattern', pattern: 'a', severity: 'fail' },
        { id: 'r2', type: 'forbidden-pattern', pattern: 'b' },
      ] }),
    });
    const cfg = resolveConfig({ extends: ['base'], rules: [{ id: 'r1', severity: 'warn' }, { id: 'r3', type: 'script', run: 'true' }] }, { repoDir });
    assert.equal(cfg.extends, undefined);
    assert.deepEqual(cfg.rules.map((r) => r.id), ['r1', 'r2', 'r3']);
    assert.deepEqual(cfg.rules[0], { id: 'r1', type: 'forbidden-pattern', pattern: 'a', severity: 'warn' });
  });

  test('preset pode estender preset; caminho relativo .json', () => {
    const repoDir = tree({
      '.ttechspec/presets/base.json': JSON.stringify({ rules: [{ id: 'b', type: 'script', run: 'true' }] }),
      'shared/team.json': JSON.stringify({ extends: ['base'], rules: [{ id: 't', type: 'script', run: 'true' }] }),
    });
    const cfg = resolveConfig({ extends: ['shared/team.json'] }, { repoDir });
    assert.deepEqual(cfg.rules.map((r) => r.id), ['b', 't']);
  });
});

describe('runAudit', () => {
  test('tipo desconhecido reprova com detalhe', () => {
    const [r] = runAudit({ rules: [{ id: 'x', type: 'nao-existe' }] }, tree());
    assert.equal(r.ok, false);
    assert.equal(r.severity, 'fail');
    assert.match(r.detail, /tipo desconhecido: nao-existe/);
  });

  test('erro dentro do runner vira fail (não derruba o audit)', () => {
    const results = runAudit({ rules: [
      { id: 'bad-regex', type: 'forbidden-pattern', include: ['**/*.ts'], pattern: '(' },
      { id: 'ok', type: 'script', run: 'true' },
    ] }, tree({ 'a.ts': 'x\n' }));
    assert.equal(results.length, 2);
    assert.equal(results[0].ok, false);
    assert.match(results[0].detail, /^erro: /);
    assert.equal(results[1].ok, true);
  });

  test('config sem rules devolve lista vazia', () => {
    assert.deepEqual(runAudit({}, tree()), []);
  });
});
