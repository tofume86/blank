/* Optional adapter: export an ai-debug scenario as a @playwright/test spec. */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgv, fatal, ensureDir } from './util.mjs';

function tokenizeStepCli(s) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]));
  return out;
}

function cmdExportPlaywright(args, flags) {
  if (!args.length) fatal('export-playwright: pass scenario JSON file');
  const file = path.resolve(process.cwd(), args[0]);
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { fatal('cannot read scenario: ' + e.message); }
  const scenario = Array.isArray(doc) ? { name: path.basename(file, '.json'), steps: doc } : doc;
  const name = String(scenario.name || path.basename(file, '.json'));
  const out = flags.out
    ? path.resolve(process.cwd(), String(flags.out))
    : path.resolve(process.cwd(), '.aidebug', 'playwright-' + name.replace(/[^\w.-]+/g, '_') + '.spec.mjs');
  const normStep = (st) => {
    if (typeof st === 'string') { const p = parseArgv(tokenizeStepCli(st)); return { cmd: p.args.shift(), args: p.args, flags: p.flags }; }
    if (Array.isArray(st)) return { cmd: String(st[0]), args: st.slice(1).map(String), flags: {} };
    return { cmd: String(st.cmd), args: (st.args || []).map((x) => typeof x === 'string' ? x : JSON.stringify(x)), flags: st.flags || {} };
  };
  const stepLines = [];
  for (let i = 0; i < (scenario.steps || []).length; i++) {
    const st = normStep(scenario.steps[i]);
    const a = st.args || [], f = st.flags || {}, c = st.cmd;
    const q = (v) => JSON.stringify(String(v));
    let code = '';
    if (c === 'goto' || c === 'navigate') code = `await page.goto(new URL(${q(a[0])}, BASE_URL).href);`;
    else if (c === 'reload') code = 'await page.reload();';
    else if (c === 'back') code = 'await page.goBack();';
    else if (c === 'click') {
      code = `await clickLocator(page, ${q(a[0])}).click();`;
      if (f.touch) code = `await clickLocator(page, ${q(a[0])}).tap();`;
      if (f.wait) code += ` await page.waitForTimeout(${Number(f.wait) || 0});`;
    } else if (c === 'fill') code = `await fieldLocator(page, ${q(a[0])}).fill(${q(a[1])});`;
    else if (c === 'press') code = `await page.keyboard.press(${q(a[0])});`;
    else if (c === 'focus') code = `await clickLocator(page, ${q(a[0])}).focus();`;
    else if (c === 'wait') code = `await page.waitForTimeout(${Number(a[0]) || 0});`;
    else if (c === 'wait-idle') code = "await page.waitForLoadState('networkidle');";
    else if (c === 'wait-for') code = `await clickLocator(page, ${q(a[0])}).waitFor({ state: 'visible', timeout: ${Number(f.timeout) || 5000} });`;
    else if (c === 'scroll') {
      if (a[0] === 'top') code = 'await page.evaluate(() => window.scrollTo(0, 0));';
      else if (a[0] === 'bottom') code = 'await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));';
      else if (a[0] === 'to' || a[0] === 'to=') code = `await clickLocator(page, ${q(a[1])}).scrollIntoViewIfNeeded();`;
      else code = `await page.evaluate(() => window.scrollBy(${Number(a[0]) || 0}, ${Number(a[1]) || 0}));`;
    } else if (c === 'scrollto') code = `await clickLocator(page, ${q(a[0])}).scrollIntoViewIfNeeded();`;
    else if (c === 'eval') code = `await page.evaluate(${q(a.join(' '))});`;
    else if (c === 'storage') {
      const sub = a[0] || 'dump';
      const store = f.session ? 'sessionStorage' : 'localStorage';
      if (sub === 'clear') code = a[1] === 'all' ? 'await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} });' : `await page.evaluate(() => { try { ${store}.clear(); } catch (e) {} });`;
      else if (sub === 'set') code = `await page.evaluate(([k, v]) => ${store}.setItem(k, v), [${q(a[1])}, ${q(a.slice(2).join(' '))}]);`;
      else if (sub === 'remove') code = `await page.evaluate((k) => ${store}.removeItem(k), ${q(a[1])});`;
      else throw new Error('export-playwright: storage ' + sub + ' is not supported; use clear/set/remove');
    } else if (c === 'expect-visible') code = `await expect(clickLocator(page, ${q(a[0])})).toBeVisible();`;
    else if (c === 'expect-hidden') code = `await expect(clickLocator(page, ${q(a[0])})).toBeHidden();`;
    else if (c === 'expect-checked') code = `await expect(checkLocator(page, ${q(a[0])})).toBeChecked();`;
    else if (c === 'expect-unchecked') code = `await expect(checkLocator(page, ${q(a[0])})).not.toBeChecked();`;
    else if (c === 'expect-count') code = `await expect(page.locator(${q(a[0])})).toHaveCount(${Number(a[1] !== undefined ? a[1] : f.equals) || 0});`;
    else if (c === 'expect-no-errors') code = 'expect(errors).toEqual([]);';
    else if (c === 'expect-url') {
      let exp = a.length >= 2 ? a[1] : (f.equals || f.contains || f.regex || a[0]);
      if (f.exact || typeof f.equals === 'string') code = `expect(page.url()).toBe(${q(exp)});`;
      else if (f.regex || typeof f.regex === 'string') code = `expect(page.url()).toMatch(new RegExp(${q(exp)}));`;
      else code = `expect(page.url()).toContain(${q(exp)});`;
    } else if (c === 'expect-text') {
      let exp = a.length >= 2 ? a[1] : (f.equals || f.contains || f.regex || f.exact);
      if (f.exact === true || typeof f.equals === 'string') code = `expect(await clickLocator(page, ${q(a[0])}).innerText()).toBe(${q(exp)});`;
      else if (f.regex === true || typeof f.regex === 'string') code = `expect(await clickLocator(page, ${q(a[0])}).innerText()).toMatch(new RegExp(${q(exp)}));`;
      else code = `expect(await clickLocator(page, ${q(a[0])}).innerText()).toContain(${q(exp)});`;
    } else if (c === 'expect-value') {
      let exp = a.length >= 2 ? a[1] : (f.equals || f.contains || f.regex || f.exact);
      if (f.contains === true || typeof f.contains === 'string') code = `expect(await fieldLocator(page, ${q(a[0])}).inputValue()).toContain(${q(exp)});`;
      else if (f.regex === true || typeof f.regex === 'string') code = `expect(await fieldLocator(page, ${q(a[0])}).inputValue()).toMatch(new RegExp(${q(exp)}));`;
      else code = `await expect(fieldLocator(page, ${q(a[0])})).toHaveValue(${q(exp)});`;
    } else if (c === 'screenshot') {
      const pth = a[0] ? a[0] : '.aidebug/screens/pw-' + (i + 1) + '.png';
      code = `await page.screenshot({ path: ${q(pth)}${f.full ? ', fullPage: true' : ''} });`;
    } else {
      throw new Error('export-playwright: unsupported step #' + (i + 1) + ': ' + c);
    }
    stepLines.push('  ' + code);
  }
  const js = `// Generated by ai-debug export-playwright from tools/ai-scenarios/${path.basename(file)}
// Run: npx playwright test ${path.basename(out)}  (BASE_URL defaults to http://127.0.0.1:4173)
import { test, expect } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:4173';

function targetParts(target) {
  const t = String(target || '');
  if (/^e\\d+$/.test(t)) throw new Error('runtime ref cannot be used in Playwright: ' + t);
  if (t.startsWith('css=')) return { sel: t.slice(4), text: '' };
  if (t.startsWith('text=')) return { sel: '', text: t.slice(5) };
  if (/^(#|\\.|\\[)/.test(t) || t.includes('>')) return { sel: t, text: '' };
  return { sel: '', text: t };
}
function clickLocator(page, target) {
  const p = targetParts(target);
  return p.sel ? page.locator(p.sel).first() : page.getByText(p.text, { exact: false }).first();
}
function fieldLocator(page, target) {
  const p = targetParts(target);
  return p.sel ? page.locator(p.sel).first() : page.getByLabel(p.text, { exact: false }).or(page.getByPlaceholder(p.text, { exact: false })).first();
}
function checkLocator(page, target) {
  const p = targetParts(target);
  return p.sel ? page.locator(p.sel).first() : page.locator('label', { hasText: p.text }).first().locator('input').first();
}

test(${JSON.stringify(name)}, async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
${scenario.url ? '  await page.goto(new URL(' + JSON.stringify(String(scenario.url)) + ', BASE_URL).href);\n' : ''}${stepLines.join('\n')}
});
`;
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, js);
  if (flags.json) console.log(JSON.stringify({ path: out, steps: stepLines.length }, null, 2));
  else console.log('Playwright spec: ' + out + ' (' + stepLines.length + ' steps)');
}

export { tokenizeStepCli, cmdExportPlaywright };
