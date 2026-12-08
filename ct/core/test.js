#!/usr/bin/env node
/* Проверка ядра: 10 примеров из core/tests.json. */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
const scoring = JSON.parse(fs.readFileSync(path.join(__dirname, 'scoring.json'), 'utf8')).scoring;
const tests = JSON.parse(fs.readFileSync(path.join(__dirname, 'tests.json'), 'utf8'));
const Engine = require(path.join(__dirname, 'engine.js'));

const byId = {};
for (const subject of Object.keys(data.variants)) {
  for (const v of data.variants[subject]) byId[v.id] = { subject, v };
}

let failed = 0;
for (const t of tests) {
  const found = byId[t.variantId];
  if (!found) { console.error('FAIL: variant not found', t.variantId); failed++; continue; }
  const result = Engine.checkVariant({
    scoring, subject: found.subject, year: found.v.year,
    tasks: found.v.tasks, answers: t.answers,
  });
  const problems = [];
  for (const key of Object.keys(t.expected)) {
    if (result[key] !== t.expected[key]) {
      problems.push(`${key}: expected ${JSON.stringify(t.expected[key])}, got ${JSON.stringify(result[key])}`);
    }
  }
  if (problems.length) {
    failed++;
    console.error('FAIL:', t.name);
    problems.forEach(p => console.error('  ', p));
  } else {
    console.log('ok:', t.name, '→', result.primary, '/', result.test);
  }
}
if (failed) { console.error(`\n${failed} test(s) failed`); process.exit(1); }
console.log(`\nAll ${tests.length} tests passed`);
