# data/scoring — исходники профилей расчёта баллов

Здесь лежат схемы начисления и таблицы перевода в удобном для правки виде.
`tools/build_scoring.py` собирает из них два файла:

- `ct/core/scoring.json` — полный агрегат для импорта и эталонных тестов ядра;
- `assets/data/scoring.js` — компактные профили для сайта (официальные ЦТ/ЦЭ
  с 2019, приблизительные ЦТ 2010–2018 для русского, математики и физики,
  все профили РТ).

## Файлы

- `common.json` — общие годы, порядок предметов, `officialFrom`, а также общие
  таблицы и источники:
  - `tables.ct-approx` — приблизительная шкала ЦТ 2010–2018 (одна на русский,
    математику и физику);
  - `tables.rt-approx` — приблизительная шкала старых лет РТ по новой системе;
  - `sources.ct-approx` — источники методики 2015/2016;
  - `sources.rt` — страницы РИКЗ с таблицами и схемами РТ.
- `russian.json`, `math.json`, `physics.json`, `chemistry.json`, `biology.json`,
  `english.json`, `social.json`, `history.json` — профили предметов.

## Формат файла предмета

```json
{
  "subject": "russian",
  "tables": {
    "2022-2026": [0, 1, 2, "..."]
  },
  "templates": {
    "ct-approx": {
      "from": 2010,
      "to": 2018,
      "label": "ЦТ {year}",
      "exam": "ЦТ",
      "approximate": true,
      "structure": { "partA": 30, "partB": 10, "options": 5 },
      "approx": { "aPartial": true, "bPartial": [7, 8, 9, 10] },
      "table": "ct-approx",
      "sources": "ct-approx"
    }
  },
  "years": {
    "2019": { "label": "ЦТ 2019", "exam": "ЦТ", "table": [0, "..."], "sources": [{ "label": "...", "url": "https://..." }] },
    "rt:2024/25": { "label": "РТ 2024/25", "exam": "РТ", "table": "2022-2026", "sources": "rt" }
  }
}
```

- `table` и `sources` могут быть массивом или строкой-ссылкой: сначала ищется в
  `tables`/`sources` файла предмета, затем в `common.json`.
- Шаблон в `templates` разворачивается в годы из `from`/`to` или из списка
  `years`; `{year}` в `label` заменяется на год.
- Профили РТ хранятся под ключом `rt:<учебный год>` (например `rt:2024/25`);
  этапы задаются в `byStage` внутри профиля.

После правки запустите:

```sh
python3 tools/build_scoring.py
python3 tools/build_scoring.py --check
```
