#!/usr/bin/env node
/* ai-debug entrypoint: CLI parsing and dispatch. */
import { parseArgv, fatal } from './util.mjs';
import { callDaemon, stopSession } from './client.mjs';
import { runDaemon } from './daemon.mjs';
import { cmdStart, cmdAndroid } from './session.mjs';
import { cmdDoctor } from './doctor.mjs';
import { cmdExportPlaywright } from './playwright.mjs';
import { runMcpServer } from './mcp.mjs';

function help() {
  console.log(`ai-debug - inspect/control/audit web apps and Android WebView via CDP

Usage:
  node tools/ai-debug/index.mjs <command> [args] [--flags]

Sessions:
  start [--app] [--desktop] [--headed] [--url URL] [--root DIR] [--chrome PATH]
        [--width N --height N --scale N] [--standalone] [--tauri] [--dark|--scheme dark]
                                serve repo + launch headless Chrome (default mobile 412x915)
                                --app = mobile + standalone PWA emulation (body.is-app)
  android [--serial S] [--pkg by.blank] [--port 9223] [--adb PATH] [--no-launch]
                                create webview_debug marker, launch app, adb forward, attach CDP
                                falls back to ADB-only mode if WebView debugging is unavailable
  doctor [--android] [--json]  check Node, Chrome, adb, device, package, marker, socket, session
  stop                          stop session (daemon, Chrome, adb forward)
  status                        connection, page, viewport, emulation, runtime issue counts

Inspection:
  snapshot [--full] [--limit N] [--offset N] [--max-text N] [--filter TEXT]
           [--within eN] [--role checkbox] [--in-view]
                                compact numbered UI map with stable refs (e1, e2, ...)
  find <text>                   filtered snapshot
  inspect <target>              computed styles, aria, hit-test/blocker, event listeners, locator
  outline <target>              one-line element summary
  locator <target>              best unique CSS selector for element
  screenshot [path] [--full] [--ref eN] [--annotate] [--compare baseline.png [--threshold 0.5]]
  screencast [ms] [out.gif] [--fps 8] [--width 412]   record animated GIF of the page
  eval <js>                     evaluate JavaScript in the page
  storage [dump|get K|set K V|remove K|clear [session|all]] [--session]
  cookies [dump|clear|set name value ...]             CDP cookies (Secure/HttpOnly/SameSite)
  pwa [dump|clear-caches|unregister|offline-reload]   SW, Cache Storage, IndexedDB, offline reload
  appstate save [name] | restore <name> [--reload] | diff <a|current> <b|current>
  errors [--limit N] [--clear] [--since N] [--since-mark]
  logs [--level error|warn|info|log] [--limit N] [--clear]
  network [--failed] [--limit N] [--clear] | har [path] | ws [--limit N] [--clear]
  logcat [--limit N] [--level E|W|I] [--grep TEXT] [--clear]   Android only

Environment emulation:
  scheme <dark|light|auto>      prefers-color-scheme emulation
  media <feature> <value|off>   prefers-reduced-motion, forced-colors, prefers-contrast, ...
  vision <off|deuteranopia|protanopia|tritanopia|achromatopsia|blurredVision|reducedContrast>
  zoom <percent> | zoom reset   reflow/zoom emulation (changes CSS viewport)
  offline <on|off> | throttle <off|slow|3g|4g> | block <pattern...> | block --clear
  mock <pattern> [--status N --body TEXT --body-file F --content-type T --delay-ms N --fail]
  mock off                      Fetch mock/fault injection for requests

Actions (refs are stable until navigation/reload):
  click <eN|css=...|text=...|text> [--nth N] [--touch] [--snap] [--wait MS]
  tap <x> <y> [--touch] | swipe <x1> <y1> <x2> <y2> [ms]   (swipe: adb-only mode)
  fill <eN|css=...> <text> [--append] | text <text> (adb-only)
  press <Enter|Tab|Escape|ArrowDown|...|char>
  scroll [<dy> | <dx> <dy> | top | bottom | to <ref>] | scrollto <ref>
  wait <ms> | wait-for <ref|text> [--timeout MS] | wait-idle [--timeout MS] [--idle MS]
  focus <ref|selector|text>
  goto <url|path> | reload | back
  targets | use <target-id|substr>                switch CDP page target/tab
  mark                                          remember current issue position

Assertions (exit 1 on failure; usable in scenarios; add --timeout MS to retry any expect-*):
  expect-visible <target> | expect-hidden <target> | expect-gone <target>
  expect-text <target> <text> [--exact|--regex|--contains TEXT|--equals TEXT]
  expect-value <target> <value> [--contains]
  expect-checked <target> | expect-unchecked <target>
  expect-url <url|substring> [--exact|--regex] | expect-count <selector> <n>
  expect-attr <target> <attr> [value] | expect-storage <key> [value] [--session]
  expect-change | expect-stable          compare against preceding change-mark
  change-mark                             remember DOM/inputs/URL/storage signature
  expect-eventually <expect-command> ... [--timeout MS]
  expect-request <substr|/regex/> [--method M --status N --min-status N --count N]
  expect-no-failed-requests | expect-no-errors [--strict]

Scenarios:
  run <scenario.json> [--keep-going] [--no-shot] [--junit] [--json]
                                steps = commands or assertions; writes JSON + markdown + optional JUnit
  record on [path] | record off record actions/assertions into a scenario JSON

Automated checks:
  audit [--tap-min 44] [--both-themes] [--no-links] [--allowlist FILE] [--json]
                                broken/lazy images, broken links, overflow, clipped text,
                                tiny targets, unlabeled/not-focusable controls, contrast, duplicate ids, runtime errors;
                                default allowlist: tools/ai-scenarios/allowlist.txt
  explore [--max-pages 12] [--shots] [--links] [--allowlist FILE] [--json]   crawl same-origin links, audit each page
  a11y [selector] [--tags wcag2a,wcag2aa] [--strict] [--no-ax] [--save base.json] [--compare base.json] [--allowlist FILE]
                                axe-core WCAG + AX tree audit, baseline diff
  tab-order [steps] [--shots]   keyboard Tab traversal + focus screenshots
  security [--strict]           mixed content, CSP headers/meta, cookie flags, target=_blank noopener
  visual baseline --name NAME --url PATH [--viewports 360x800,412x915] [--themes light,dark]
                  [--steps "wait 800; click #themeToggle"] [--mask "sel1,sel2"] [--full]
                                baselines live in tools/ai-baselines/visual/<name>/ (tracked)
  visual check --name NAME [--threshold 0.5]             compare screenshots with saved baseline (PNG diff)

Bug tester:
  bugtest crawl [--max-pages 12] [--shots] [--links] [--strict] [--allowlist FILE]
                                crawl pages (with scroll-through), audit + invariants, known-bug filtering
  bugtest fuzz [--seed N] [--steps 50] [--coverage] [--strict] [--avoid REGEX]
               [--viewports WxH,...] [--themes light,dark] [--corpus [DIR]] [--allowlist FILE]
               [--fresh] [--no-isolate] [--allow-destructive]
                                seeded monkey: clicks/typing/keys; runtime errors, dead controls,
                                overlay-covered clicks; repro scenarios + HTML/md/json report.
                                Destructive controls and device storage are protected by default:
                                --allow-destructive lifts the guard, --fresh clears storage first,
                                --no-isolate skips backup/restore of localStorage on Android.
  bugtest props <file.json> [--max-cases N] [--sample --seed N] [--keep-going]
                                property-based cases (cases/dimensions + templated steps + invariants)
  props <file.json>             alias for bugtest props
  bugtest minimize [report] [bugId] [--max-runs N] [--out file]
                                delta-debug a bug repro to minimal steps; saves runnable scenario
  bugtest compare <old.json> [new.json] [--known FILE]    new / fixed / persisted / known bugs
  bugtest report [file]         show latest (or given) bug report from .aidebug/bugs

Integration:
  mcp                           stdio MCP server exposing ai-debug tools to AI clients
  export-playwright <scenario.json> [--out file]   generate @playwright/test spec (optional cross-browser adapter)

Performance / optimization:
  perf [--save baseline.json] [--compare baseline.json [--threshold 25]]
                                FCP/LCP/CLS, long tasks, main-thread/script/layout/style time,
                                JS heap, DOM nodes/listeners, resource weight; saves/compares baseline
  expect-perf [--max-load-ms N] [--max-lcp-ms N] [--max-cls N] [--max-longtask-ms N]
              [--max-longtask-count N] [--max-script-ms N] [--max-heap-mb N]
              [--max-nodes N] [--max-requests N] [--max-transfer-kb N] [--json]
                                budget assertions for scenarios (alias expect-budget)
  profile [start|stop [path]|<ms> [path]] [--top N] [--interval US]
                                CPU profile (.cpuprofile) + top functions by self time
  trace [start|stop [path]|<ms> [path]] [--categories A,B]
                                Chrome trace JSON (open in DevTools Performance)
  coverage start | coverage stop [path]
                                unused JS/CSS bytes (Profiler precise coverage + CSS rule usage)
  waterfall [--limit N] [--sort duration|size|start]   resource waterfall/top slowest/largest
  memory [--gc]                 JS heap used/total + DOM nodes/listeners/elements
  fps [ms]                      rAF frame rate, frame time p95/max, janky frames (alias smooth)
  device-perf [--json]          Android only: PSS, CPU%, battery/temp, gfxinfo frames/jank/percentiles

Global: --json prints structured JSON for most commands. Stdlib only; Node 22+.
`);
}

if (process.argv[2] === '__daemon') {
  await runDaemon(process.argv[3]);
} else {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    help();
    process.exit(0);
  }
  if (argv[0] === '--version' || argv[0] === '-v') {
    console.log('ai-debug 1.3.0');
    process.exit(0);
  }
  const { args, flags } = parseArgv(argv);
  const cmd = args.shift();
  try {
    if (cmd === 'start') await cmdStart(args, flags);
    else if (cmd === 'stop') await stopSession();
    else if (cmd === 'android') await cmdAndroid(args, flags);
    else if (cmd === 'doctor') await cmdDoctor(args, flags);
    else if (cmd === 'export-playwright') cmdExportPlaywright(args, flags);
    else if (cmd === 'mcp') await runMcpServer();
    else await callDaemon(cmd, args, flags);
  } catch (e) {
    fatal(e && e.message ? e.message : String(e));
  }
}
