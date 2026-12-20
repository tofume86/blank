## AI-отладка (ai-debug)

`tools/ai-debug/index.mjs` — инструмент без npm-зависимостей (нужен Node 22+ и
Chrome/Edge для локального запуска; для телефона — `adb`) для управления
приложением и поиска багов. Работает через Chrome DevTools Protocol: строит
компактную карту интерфейса со стабильными ссылками `e1`, `e2`, …, кликает по
ним, вводит текст, делает скриншоты, собирает ошибки консоли/сети, проверяет
вёрстку и доступность, прогоняет готовые сценарии. Служебные файлы (сессия,
скриншоты, отчёты) лежат в `.aidebug/` (в git не попадает).

Инструмент лежит в `tools/ai-debug/` (точка входа `index.mjs`); старый путь
`tools/ai-debug.mjs` оставлен тонкой обёрткой для совместимости.

- `index.mjs` — CLI и справка; `daemon.mjs` — демон сессии и команды;
- `page.mjs` — функции, выполняемые внутри страницы; `cdp.mjs` — Chrome/CDP;
- `util.mjs`, `allowlist.mjs`, `png.mjs`, `client.mjs`, `session.mjs`, `doctor.mjs`;
- `mcp.mjs` и `playwright.mjs` — отдельные тестовые адаптеры (не ядро);
- `tests/` — собственные тесты (`node --test tools/ai-debug/tests/`).

Безопасность на реальном телефоне: `bugtest fuzz` и `visual` по умолчанию не
нажимают деструктивные кнопки («Очистить», «Завершить», «Удалить» и т.п.) и
сохраняют/восстанавливают `localStorage` и `sessionStorage` в `finally`.
`--fresh` очищает хранилище перед прогоном (оригинал всё равно вернётся),
`--no-isolate` отключает резервное копирование, `--allow-destructive` снимает
защиту от деструктивных кликов (только осознанно).

Allowlist: `tools/ai-scenarios/allowlist.txt` подхватывается автоматически для
`audit`, `a11y`, `explore` и `bugtest`; `--allowlist FILE` добавляет свой файл.
Подавленные находки не считаются ошибками, но их число выводится в отчёте.

Visual-эталоны лежат в `tools/ai-baselines/visual/<name>/` и попадают в git;
отчёты, диффы и скриншоты по-прежнему в игнорируемом `.aidebug/`.

MCP-сервер (`mcp`) и экспорт в Playwright (`export-playwright`) — отдельные
инструменты только для тестов: MCP работает через stdio и вызывает CLI, портов
не открывает; на ядро и продакшн-код не влияют.

Локально (встроенный сервер + headless Chrome 412×915; `--app` включает режим
установленной PWA `body.is-app`, `--tauri` — режим APK, `--dark` — тёмную
схему):

```sh
node tools/ai-debug/index.mjs doctor                    # проверка Node, Chrome, adb, устройства, сессии
node tools/ai-debug/index.mjs start --app
node tools/ai-debug/index.mjs snapshot                  # [e1] link "Русский" … стабильные refs
node tools/ai-debug/index.mjs snapshot --within e5      # только поддерево вопроса
node tools/ai-debug/index.mjs snapshot --role checkbox --limit 10 --offset 0
node tools/ai-debug/index.mjs click e8 --snap
node tools/ai-debug/index.mjs find "Ответ на задание В1"
node tools/ai-debug/index.mjs fill e1 "привет"          # ввод текста (--append — дописать)
node tools/ai-debug/index.mjs press Enter
node tools/ai-debug/index.mjs screenshot shot.png --annotate   # скриншот с рамками и refs
node tools/ai-debug/index.mjs screenshot new.png --compare baseline.png --threshold 0.5
node tools/ai-debug/index.mjs audit                     # картинки (включая lazy), ссылки, контраст, overflow, мелкие/немые кнопки, клавиатура, ошибки
node tools/ai-debug/index.mjs audit --both-themes       # светлая + тёмная prefers-color-scheme
node tools/ai-debug/index.mjs explore --max-pages 12 --shots --links
node tools/ai-debug/index.mjs errors --clear            # ошибки консоли/исключения/сеть
node tools/ai-debug/index.mjs mark                      # запомнить позицию ошибок
node tools/ai-debug/index.mjs errors --since-mark       # только новые ошибки
node tools/ai-debug/index.mjs stop
```

Основные команды: `snapshot`, `find`, `click`, `tap`, `fill`, `press`, `focus`,
`scroll`, `scrollto`, `wait`, `wait-for`, `wait-idle`, `goto`, `back`,
`reload`, `screenshot`, `eval`, `storage` (`dump|get|set|remove|clear`),
`logs`, `errors`, `network`, `targets`/`use` (переключение вкладок CDP),
`scheme dark|light|auto`, `offline on|off`, `throttle off|slow|3g|4g`,
`block <pattern>` / `block --clear`, `status`. Почти у всех есть `--json`.
Ссылки `eN` стабильны до перезагрузки/перехода на другую страницу
(`WeakMap`), поэтому `find` и повторные `snapshot` их не сбрасывают.

Проверки-ассерты (возвращают код 1 при провале):
`expect-visible`, `expect-hidden`, `expect-text` (`--exact`/`--regex`),
`expect-value`, `expect-checked`/`expect-unchecked`, `expect-url`,
`expect-count`, `expect-no-errors` (`--strict` — с предупреждениями).

Сценарии (`tools/ai-scenarios/*.json`): `run blank-smoke.json` выполняет шаги
(`cmd` + `args` + необязательные `flags`) и пишет JSON, markdown и (с
`--junit`) JUnit-отчёт в `.aidebug/reports/`; при падении сохраняет скриншот.
`--keep-going` продолжает после ошибки. `record on <path>` записывает действия
и ассерты в новый сценарий, `record off` сохраняет. Готовые сценарии:
`blank-smoke`, `blank-test-flow` (ответы А/В, прогресс, черновик после
перезагрузки), `blank-404`, `blank-themes`.

Android (телефон, USB-отладка, установлен APK из свежей сборки workflow):

```sh
node tools/ai-debug/index.mjs android --serial 2A131FDH200HHT
node tools/ai-debug/index.mjs doctor --android
node tools/ai-debug/index.mjs snapshot
node tools/ai-debug/index.mjs click e5 --snap
node tools/ai-debug/index.mjs audit
node tools/ai-debug/index.mjs logcat --level E --limit 80
node tools/ai-debug/index.mjs stop                      # убирает adb forward
```

`android` создаёт маркер `/sdcard/Android/data/by.blank/files/webview_debug`,
перезапускает приложение, находит сокет `webview_devtools_remote_<pid>`, делает
`adb forward` и подключается к WebView по CDP. Вызов
`WebView.setWebContentsDebuggingEnabled(true)` в `MainActivity` появляется
только при наличии маркера (`tools/patch_android_webview_debug.py`, шаг
workflow «Patch Android WebView debug»). Если WebView-отладка недоступна
(старый APK без патча), `android` автоматически переходит в **ADB-only
режим**: `snapshot`/`ui` (uiautomator dump), `click uN|text`, `tap`, `swipe`,
`text`, `fill`, `press`, `back`, `home`, `screenshot`, `logcat`, `status`.
Для полного CDP-режима пересоберите APK через Actions → «Build Android APK».

### Тестер багов, доступность и интеграции

```sh
node tools/ai-debug/index.mjs bugtest crawl --max-pages 12 --shots  # обход + audit + инварианты
node tools/ai-debug/index.mjs bugtest fuzz --seed 42 --steps 50 --coverage
                                                              # seed-фаззинг, отчёт с repro-шагами и скриншотами
node tools/ai-debug/index.mjs bugtest props tools/ai-scenarios/blank-props.json
                                                              # property-based: cases/dimensions + {{vars}} + инварианты
node tools/ai-debug/index.mjs bugtest report                       # последний отчёт из .aidebug/bugs
node tools/ai-debug/index.mjs a11y                                  # axe-core (WCAG), офлайн из tools/vendor/axe.min.js
node tools/ai-debug/index.mjs a11y "#testRoot" --tags wcag2a,wcag2aa
node tools/ai-debug/index.mjs visual baseline --name home --url /index.html --steps "wait 800" \
  --viewports 360x800,412x915,768x1024,1280x900
node tools/ai-debug/index.mjs visual check --name home --threshold 0.5
                                                              # PNG-дифф с baseline, отчёт и diff-картинки
node tools/ai-debug/index.mjs mcp                                   # stdio MCP-сервер для ИИ-клиентов
node tools/ai-debug/index.mjs export-playwright tools/ai-scenarios/blank-test-flow.json --out flow.spec.mjs
```

- `bugtest fuzz` детерминирован по `--seed`, сохраняет шаги для повторного
  запуска через `run`, пишет отчёты в `.aidebug/bugs/` и `.aidebug/reports/`.
- `bugtest crawl` и `fuzz` возвращают код 1 при ошибках (и предупреждениях с
  `--strict`); `bugtest props` — код 1 при упавшем кейсе.
- `a11y` использует axe-core 4.10.2 (MPL-2.0, `tools/vendor/`), падает при
  critical/serious нарушениях (или любых с `--strict`).
- `visual` сбрасывает localStorage/sessionStorage перед каждым снимком, поэтому
  эталоны воспроизводимы; `--steps` задаёт действия перед скриншотом.
- На реальном Android WebView `Page.captureScreenshot` с `fromSurface:true`
  зависает, поэтому на устройстве используется `fromSurface:false` (и
  запасной `adb screencap`); пустой снимок теперь валит `visual baseline`, а не
  пишет manifest с `undefined`. Перед восстановлением localStorage/sessionStorage
  fuzz/visual уходят на нейтральную `index.html`, чтобы автосохранение
  страницы не перезаписало восстановленный черновик. Клик по `textbox` в fuzz
  не считается `dead-control` (это фокус, а не изменение текста).
- `mcp` отдаёт инструменты `aidebug_status/snapshot/find/click/fill/press/eval/
  navigate/screenshot/audit/perf/errors/storage/run/bugtest` по MCP (stdio).
- `export-playwright` генерирует `@playwright/test` spec из сценария (без
  рантайм-ref `eN`); Playwright ставится отдельно, только если нужен.
- Обзор внешних AI-QA платформ и вариантов — `docs/ai-qa-options.md`.
- Список найденных недочётов и бэклог для дизайн-ИИ — `docs/design-review-backlog.md`.

### Диагностика, доступность, сеть и состояние

Добавлено к `ai-debug` (всё универсально, без привязки к blank):

- **Умные ожидания**: у всех `expect-*` есть `--timeout MS` (повтор до успеха),
  `expect-eventually <expect-*>`, `expect-storage <key> [value]`,
  `expect-attr <target> <attr> [value]`, `expect-gone`; `change-mark` +
  `expect-change` / `expect-stable` проверяют, изменилось ли состояние
  (DOM/поля/URL/storage) после действия.
- **Диагностика элемента**: `inspect <target>` (стили, aria, hit-test и кто
  перекрывает клик, event listeners, locator), `outline <target>`,
  `locator <target>`; `click` ждёт исчезновения временного оверлея и сообщает,
  если цель реально перекрыта.
- **Доступность**: `a11y` теперь объединяет axe-core и проверки по
  `Accessibility.getFullAXTree` (пустые accessible name у контролов/картинок),
  поддерживает `--save baseline.json` / `--compare baseline.json`, `--no-ax`.
  `tab-order [N] [--shots]` проходит Tab-порядок со скриншотами фокуса.
  `media prefers-reduced-motion reduce`, `media forced-colors active`,
  `vision deuteranopia|protanopia|...`, `zoom 200` / `zoom reset` (reflow).
- **Визуал и записи**: `visual ... --mask "sel1,sel2"` маскирует динамические
  области; `screencast 3000 out.gif --fps 8 --width 412` пишет анимированный
  GIF; отчёты `bugtest`/`visual`/`a11y`/`security` сохраняются в JSON, Markdown
  и единый HTML (`htmlPath`) со встроенными скриншотами и repro-шагами.
- **Сеть и API**: `expect-request <substr|/regex/> [--method --status --min-status
  --count]`, `expect-no-failed-requests`, `har [path]` (HAR), `mock <pattern>
  [--status --body --body-file --content-type --delay-ms --fail]` / `mock off`
  (Fetch mock/fault injection), `ws [--limit --clear]` (WebSocket frames),
  `security` (mixed content, CSP meta/header, nosniff, Referrer-Policy,
  frame protection, cookie Secure/SameSite, `target=_blank` noopener).
- **Состояние и PWA**: `cookies dump|clear|set name value [--secure --http-only
  --same-site ...]`, `pwa dump|clear-caches|unregister|offline-reload
  [--keep-offline]` (SW, Cache Storage, IndexedDB, реальная проверка offline),
  `appstate save [name] | restore <name> [--reload] | diff <a|current> <b|current>`.
- **Fuzz/баги**: `bugtest fuzz` поддерживает `--viewports WxH,...`,
  `--themes light,dark`, обязательный scroll-through, `--corpus [DIR]` (сохраняет
  сценарии для `run`), `--allowlist FILE` (известные баги не валят проверку);
  `bugtest minimize [report] [bugId]` сокращает repro (delta debugging) и
  сохраняет готовый сценарий; `bugtest compare <old> [new]` показывает новые /
  исправленные / оставшиеся / известные баги.

### Проверка оптимизации

Команды работают для любого сайта/WebView (CDP), а `device-perf` — для
любого Android-пакета:

```sh
node tools/ai-debug/index.mjs perf                         # FCP/LCP/CLS, long tasks, script/layout/style, heap, DOM, вес ресурсов
node tools/ai-debug/index.mjs perf --save baseline.json    # сохранить замер
node tools/ai-debug/index.mjs perf --compare baseline.json --threshold 25
                                                      # сравнить с baseline (шумовые колебания отсекаются)
node tools/ai-debug/index.mjs expect-perf --max-load-ms 1500 --max-lcp-ms 2000 --max-cls 0.1 \
  --max-longtask-ms 50 --max-heap-mb 50 --max-nodes 3000 --max-requests 40
node tools/ai-debug/index.mjs profile 1000                 # CPU-профиль (.cpuprofile) + топ функций; есть start/stop
node tools/ai-debug/index.mjs trace 1000                   # Chrome trace JSON для DevTools Performance; есть start/stop
node tools/ai-debug/index.mjs coverage start               # затем действия/перезагрузка
node tools/ai-debug/index.mjs coverage stop                # неиспользованные JS/CSS (КБ и %)
node tools/ai-debug/index.mjs waterfall --limit 20 --sort duration   # ресурсы: transfer/decoded, время, старт
node tools/ai-debug/index.mjs memory --gc                  # JS heap + DOM nodes/listeners
node tools/ai-debug/index.mjs fps 1000                     # FPS, avg/p95/max кадра, janky frames
node tools/ai-debug/index.mjs device-perf                  # Android: PSS, CPU%, батарея/температура, gfxinfo jank/перцентили
```

`expect-perf` (он же `expect-budget`) можно вставлять в сценарии; готовый
пример — `tools/ai-scenarios/blank-perf.json`. Отчёты `perf`, `profile`,
`trace`, `coverage` сохраняются в `.aidebug/reports/` и `.aidebug/profiles/`.
