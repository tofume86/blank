# Варианты тестеров багов и AI-QA (обзор)

Дата: 2026-12-20. Обзор сделан по открытым источникам и документации проектов;
ссылки ведут на официальные репозитории/сайты. Ничего из внешних платформ в
репозиторий не встроено — это карта вариантов для развития `ai-debug`.

## 1. Свой универсальный тестер (уже частично в `tools/ai-debug/index.mjs`)

- `bugtest crawl` — обход страниц + `audit` + инварианты (мёртвые ссылки,
  вложенные интерактивные элементы, битый JSON в storage, alt/lang/title).
- `bugtest fuzz` — seed-фаззинг: клики/ввод/клавиши/скролл, ловит JS-ошибки,
  сетевые ошибки, «мёртвые» клики; `--coverage` поднимает вес действий,
  открывающих новый код; сохраняет seed, шаги для повтора и скриншоты.
- `bugtest props` / `props` — property-based сценарии с `cases`/`dimensions`,
  подстановкой `{{vars}}` и инвариантами.
- `bugtest report` — сводка последнего отчёта из `.aidebug/bugs`.
- `a11y` — axe-core (WCAG) офлайн из `tools/vendor/axe.min.js`.
- `visual baseline/check` — матрица viewport/тем, PNG-дифф с baseline.
- `mcp` — stdio MCP-сервер для AI-клиентов; `export-playwright` — экспорт
  сценария в `@playwright/test`.
- Плюсы: бесплатно, офлайн, работает с локальным Android WebView по ADB,
  полностью под нашим контролем. Минусы: развиваем сами, нет «из коробки»
  LLM-агента и облачных отчётов.

## 2. Open-source агенты и платформы AI-QA

| Проект | Что делает | Замечания |
| --- | --- | --- |
| [Autonoma](https://github.com/autonoma-ai/autonoma) | AI-агенты ходят по приложению в реальном браузере на каждом PR, ловят регрессии, оставляют видео/скриншоты | Нужны LLM-ключи и инфраструктура preview-окружений |
| [Approxima-OSS](https://github.com/Approxima-AI/Approxima-OSS) | Агентная E2E-платформа: сценарии на естественном языке, браузерный LLM-агент | Ориентирована на веб, не на Android WebView |
| [Crawlix](https://github.com/m-taqii/crawlix) | Автономный QA-агент с «персонами» пользователей, ищет тупики и баги | Требует настройки LLM-провайдера |
| [agentic-test-explorer](https://github.com/srbarrios/agentic-test-explorer) | Исследовательское тестирование веб-приложений агентами по config.yaml | Может быть источником идей для эвристик |
| [qa-agent](https://github.com/billrichards/qa-agent) | Эвристическое исследовательское тестирование (мышь, клавиатура, Tab, стрелки) | Простой Python-агент, полезные сценарии ввода |
| [bugpatrol](https://github.com/agent-labs-dev/bugpatrol) | «Команда агентов» для веб/десктопа/мобильных/API/CLI: находит, чинит, проверяет | Требует LLM и запуск приложений |
| [argus](https://github.com/argus-testing/argus) | Визуальный UI-агент на Playwright: сценарии, таймлайн, скриншоты, отчёты | Браузерный, изолированные контексты |

Вывод: их полезно изучить как референсы (эвристики, формат отчётов,
LLM-планирование), но встраивать в ядро не обязательно — большинству нужны
API-ключи, интернет и веб-браузер, тогда как наш инструмент уже работает
локально и с Android WebView.

## 3. Коммерческие платформы

- **QA Wolf**, **mabl**, **Momentic**, **Functionize**, **Applitools** —
  AI-агенты/запись E2E, визуальное сравнение, поддержка тестов, отчёты в PR.
  Обзоры: [qawolf](https://www.qawolf.com/blog/the-12-best-ai-testing-tools-in-2026),
  [shiplight](https://www.shiplight.ai/blog/best-autonomous-testing-tools-2026).
- Плюс: готовый процесс «настроил и забыл», видео, алерты, масштаб.
  Минус: платно, данные/приложение уходят в облако, локальный Android/офлайн
  и кастомные проверки ограничены.

## 4. MCP и браузерная автоматизация

- [Playwright MCP](https://playwright.dev/mcp/introduction) — MCP-сервер,
  даёт ИИ accessibility-снимки и кросс-браузерность (Chromium/Firefox/WebKit).
- [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) —
  управление Chrome, сеть, консоль, трассировки производительности.
- Наш `ai-debug mcp` закрывает ту же нишу локально и умеет Android WebView;
  `export-playwright` позволяет вынести сценарии в Playwright, если нужна
  кросс-браузерность или параллельный запуск в CI (CI сейчас не настраиваем).

## 5. Специализированные сканеры

- **axe-core** ([dequelabs/axe-core](https://github.com/dequelabs/axe-core)) —
  WCAG 2.0–2.2, лучшие правила доступности; уже встроен в `a11y` (vendored
  `tools/vendor/axe.min.js`, MPL-2.0).
- **Lighthouse** / **Pa11y** — производительность, PWA, доступность, SEO;
  полезны как внешние CLI-проверки, но требуют установки Node-инструментов.
- **Визуальная регрессия**: наш `visual baseline/check`; для больших команд —
  Chromatic/Applitools.

## 6. Android-тестирование

- **Maestro** — YAML-сценарии по UI (Android/iOS/Web), простая запись действий.
- **Appium + UiAutomator2** — классический кросс-платформенный E2E, тяжелее.
- **UI Automator / Espresso** — нативные тесты Android.
- **Monkey/fuzz** — `adb shell monkey` или наш `bugtest fuzz` через ADB-only
  fallback; смотреть краши/ANR в `logcat` и `dumpsys meminfo/gfxinfo`.

## 7. Рекомендуемая последовательность внедрения

1. Пользоваться и развивать `bugtest crawl/fuzz/props` + `visual` + `a11y` —
   это уже покрывает большинство классов багов без внешних зависимостей.
2. `mcp` — подключать ИИ-клиенты напрямую к `ai-debug`.
3. `export-playwright` — при необходимости кросс-браузерных прогонов.
4. Внешние AI-QA платформы — пилот на одном проекте, если понадобятся
   готовые PR-отчёты/видео и не жалко ключей/облака.
5. GitHub Actions и CI-боты не трогаем до отдельного решения.
