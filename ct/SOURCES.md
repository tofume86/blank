# Официальные источники

Проект должен использовать **только официальные материалы ЦТ/ЦЭ/РТ** (РИКЗ, сборники
«Аверсэв»). Сторонние материалы, «Кедр», консультирование и прочее — не брать.

## Локальный архив

`source-pdfs/russian/`:
- `2015 русский язык сборник цт.pdf`
- `2016 русский язык сборник цт.pdf`
- `2017 русский язык сборник цт.pdf`
- `2018 русский язык сборник цт.pdf`
- `ЦТ-2023 русс.pdf`
- `Русский язык ЦЭ_ЦТ 2024.pdf`

Остальные книги — в облаке по ссылкам ниже (скачивать по мере импорта).

## Google Drive

Корень проекта «Абитура 2.0»:
https://drive.google.com/drive/folders/1hzs4OXuhF1Vh3N_Vt8VDSbKeNM7hfOvS

- **Русский язык**: https://drive.google.com/drive/folders/1f6yvZTNRCOupX8GlELCfcPYXULtWC5Cx
  - «Сборники тестов ЦЭ/ЦТ»: `1KTUoRyBTPzmbFIEKEL_Mksxd3vu7-h-c`
  - «РТ»: `1zRPv_7li1vTZv_sU_bNNMw-U95Icfhjo`
- **Математика**: https://drive.google.com/drive/folders/1xe9XdSGA4yQa71iXvqU6txhhJ_5FIrJ0
  - «ЦТ/ЦЭ»: `1axbrzC9dzNKNHgktSc9tCzI0I9re0Si8`
  - «РТ»: `1EezLJS4KtyJywRuSxZgEAb_vlt3l0SYZ`
- **Физика**: https://drive.google.com/drive/folders/1JJxQRTDy9meNjTxON5CGDrHnHUhlzl9I
  - «физика»: `1-3Tgs3iDi_f1QmmflMRKRBpNTxCUNIrt`

Скачивание файла:
```
https://drive.google.com/uc?export=download&id=<FILE_ID>
```
Листинг папки:
```
https://drive.google.com/embeddedfolderview?id=<FOLDER_ID>#list
```

## Правила и таблицы перевода баллов

Канонический набор — исходники `data/scoring/` (собранные в `core/scoring.json`):
схемы, таблицы, максимумы, ссылки на каждый источник. Кратко, откуда бралось:

- **ЦЭ/ЦТ 2026** — таблицы: https://rikc.by/cctesting/726-tablicy-sootvetstvija-pervichnyh-i-testovyh-ballov-centralizovannogo-jekzamena-i-centralizovannogo-testirovanija-2026-g-po-uchebnym-predmetam.html
  схемы: https://rikc.by/cctesting/727-shema-nachislenija-pervichnyh-ballov-za-vernoe-chastichno-vernoe-vypolnenie-zadanij-ct.html
  (ЦЭ: https://rikc.by/centralizovannyy-jekzamen/728-...)
- **2025** — таблицы: https://rikc.by/ru/2025/01-02.pdf , `/03.pdf`, `/04.pdf`;
  схемы: https://result.rikc.by/ru/testing/2025/schema__2025.pdf , `schema__2025--CT.pdf`
- **2024** — таблицы: https://rikc.by/ru/ce-2024/01-02.pdf , `/03.pdf`, `/04.pdf`;
  схемы: https://result.rikc.by/ru/testing/2024/schema__2024.pdf , `.../CT/schema_2024*.pdf`
- **2023** — таблицы: https://result.rikc.by/ru/testing/2023/ct/01-02-ct.pdf , `03-ct.pdf`, `04-ct.pdf`
  (ЦЭ: `.../ce/01-02.pdf`, `03.pdf`, `04.pdf`);
  схемы: `.../ce/perv_ball-ce.pdf`, `.../ct/perv_ball-2023n.pdf`
- **2019–2021** — официальные схемы и таблицы РИКЗ: 2019 — страницы rikc.by
  (архивные копии 2019 г.), 2020 — PDF result.rikc.by (`perv_ball.pdf`,
  `table_*.pdf`, `perev_tabl_mat.pdf`), 2021 — PDF
  `result.rikc.by/ru/testing/2021/perv_ball.pdf`, `perv_ball_05.pdf`,
  `trans_tab_*.pdf`; детали и ссылки в `data/scoring/*.json`.
- **2022** — архивы result.rikc.by (копии в web.archive.org), детали в `data/scoring/`.
- **РТ 2024/25 и 2025/26** — схемы начисления по этапам I–III:
  `https://rikc.by/ru/rt_2024-25/rt_b-{1,2,3}s.pdf` и
  `https://rikc.by/ru/rt_2025-26/rt_b-{1,2,3}s.pdf`;
  таблицы соответствия `https://rikc.by/ru/rt_2024-25/t_s/*.pdf`
  (`01-02`, `03` физика, `04` математика, `05` химия, `06` биология,
  `07-15` иностранный язык, `11` история Беларуси, `12` обществоведение,
  `16` история Беларуси в контексте всемирной истории); значения совпадают
  с таблицами ЦТ/ЦЭ 2023–2026. Для 2025/26 таблицы — те же; детали и ссылки
  на источники — в `data/scoring/*.json`.
- **2010–2018** — рейтинговая методика: официальные «Правила подсчёта тестового балла»
  (2015) и «Методика подсчёта» (2016), плюс калибровочные данные по средним баллам;
  официальных таблиц «первичный → тестовый» за эти годы не публиковалось.
  Ссылки — в `data/scoring/` и `research/prototypes/`.

Спецификации работ (структура А/В, время, число вариантов):
https://rikc.by/ru/specification/2027/01.pdf , `/03.pdf`, `/04.pdf`
(архивы прошлых лет искать на rikc.by / result.rikc.by).

## Что не брать

- «Кедр» и прочие авторские материалы.
- «Тематическое консультирование» и методички с готовыми решениями (это не тесты).
- РТ без официальных ответов (ключи не опубликованы — вариант нельзя честно оценить).
