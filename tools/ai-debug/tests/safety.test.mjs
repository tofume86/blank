import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAvoidRegex, isDestructiveText, DEFAULT_AVOID } from '../safety.mjs';

test('default avoid list covers destructive blank controls', () => {
  for (const label of ['Очистить бланк', 'Завершить бланк →', 'Удалить', 'Reset', 'Submit', 'Подтвердить', 'Выйти']) {
    assert.ok(isDestructiveText(label), label);
  }
  assert.ok(DEFAULT_AVOID.test('resetBtn'));
});

test('default avoid list does not block safe navigation controls', () => {
  for (const label of ['Продолжить бланк', 'Открыть бланк', 'Выбрать предмет', 'Ответить', 'Назад']) {
    assert.ok(!isDestructiveText(label), label);
  }
});

test('buildAvoidRegex extends defaults with --avoid and lifts only with --allow-destructive', () => {
  const extended = buildAvoidRegex({ avoid: 'danger-zone' });
  assert.ok(extended.test('Очистить бланк'));
  assert.ok(extended.test('my danger-zone button'));

  const unsafe = buildAvoidRegex({ 'allow-destructive': true });
  assert.equal(unsafe, null);

  const unsafeExtra = buildAvoidRegex({ 'allow-destructive': true, avoid: 'danger-zone' });
  assert.ok(unsafeExtra && unsafeExtra.test('danger-zone'));
  assert.ok(!unsafeExtra.test('Очистить бланк'));
});
