# Рекомендуемая схема данных v2

Одна схема для web и Android; контент — версионированные JSON-файлы, проверяемые
JSON Schema. Всё, что публикуется, проходит `reviewStatus: approved`.

## Предмет / вариант

```json
{
  "id": "phys-ct-2024-v1",
  "subject": "physics",
  "examType": "ЦТ",
  "year": 2024,
  "date": "2024-06-03",
  "stage": null,
  "variant": 1,
  "structure": { "partA": 10, "partB": 20, "options": 5 },
  "scoringProfile": "ct-2024-ct",
  "source": {
    "pdf": "phys-2024.pdf",
    "pages": [2, 3, 4],
    "url": "https://..."
  },
  "reviewStatus": "approved",
  "tasks": []
}
```

- `examType`: `ЦЭ` | `ЦТ` | `РТ`;
- `scoringProfile` — id профиля из `data/scoring/` (собран в `ct/core/scoring.json`): год/дата/тип экзамена;
- `reviewStatus`: `draft` | `needs-review` | `approved` | `rejected`.

## Задание

```json
{
  "num": 1,
  "part": "A",
  "type": "single-choice",
  "statement": {
    "text": "Найдите значение выражения …",
    "media": [
      { "kind": "image", "src": "assets/phys/2024/1/a1.webp", "width": 1200, "height": 300 }
    ]
  },
  "options": [
    { "label": "1", "text": "…" },
    { "label": "2", "text": "…" }
  ],
  "answer": {
    "correct": ["2"],
    "accepted": ["2"],
    "normalization": "digits"
  },
  "scoring": { "rule": "A-single", "max": 1 },
  "reviewStatus": "approved",
  "notes": null
}
```

Типы заданий:
- `single-choice` — один верный вариант (часть А, 1/0);
- `multi-choice` — несколько верных (часть А, 2/1/0);
- `short-text` — слово/словосочетание (часть В, 2/0);
- `short-number` — число (2/0);
- `matching` / `sequence` — соответствие/последовательность (2/1/0);
- для физики/математики возможен `media-only` — задание целиком картинкой.

## Ответы и проверка

- `answer.correct` — эталон; `answer.accepted` — допустимые варианты написания
  (ё/е, дефисы, слитно/раздельно, ведущие нули, эквивалентные формы).
- `normalization`: `digits` | `text` | `number` | `sequence`.
- Частичный зачёт задаётся правилом профиля (`scoring.partialRule`), а не хранится
  в задании. Задание ссылается на правило, профиль задаёт max и условия.

## Профиль расчёта (scoring.json)

```json
{
  "id": "ct-2024-ct",
  "label": "ЦТ 2024",
  "subject": "physics",
  "examType": "ЦТ",
  "structure": { "partA": 10, "partB": 20 },
  "maxPrimary": 50,
  "rules": {
    "A": { "max": 1, "partial": false },
    "B": { "max": 2, "partialTasks": [1, 2] }
  },
  "scale": [0, 5, 10, "..."],
  "approximate": false,
  "sources": [{ "label": "…", "url": "…" }]
}
```

- `scale[primary] = test`; длина = `maxPrimary + 1`.
- Для 2010–2018: `approximate: true`, `scale` — усреднённая шкала по проценту
  выполнения (индекс 0..100), в `rules.approx` — веса/частичные задания.

## Инварианты (проверять автоматически)

1. `sum(max по заданиям) == profile.maxPrimary`.
2. Все задания имеют непустой `answer.correct`.
3. Для каждого варианта `reviewStatus == approved` только если все ключи проверены.
4. `variant.scoringProfile` существует в `scoring.json`.
5. Медиафайлы существуют, размеры/форматы валидны.
6. Нет дублей вариантов (`subject+year+examType+date+variant` уникальны).
7. Для неполных ключей вариант **не получает балл** (никакого масштабирования).
