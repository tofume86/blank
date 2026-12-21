# core (v1 reference)

- `engine.js` — чистая логика расчёта; референс для TypeScript-порта.
- `scoring.json` — собранный агрегат профилей/таблиц 2010–2026 из `data/scoring/`.
- `tests.json` — 10 эталонов; `test.js` — прогон.
- `data.json` — текущий контент только как фикстуры, не для публикации.

`node core/test.js` → 10/10.
