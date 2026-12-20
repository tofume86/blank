# blank — дизайн и движок

Эта папка содержит оформление сайта **blank**, движок подсчёта баллов и
настольное приложение на Tauri 2. Инфраструктура рассчитана на все основные
предметы ЦТ и ЦЭ; русский язык, математика и физика уже импортированы вместе
с заданиями, ключами и локальными копиями картинок. Остальные предметы
добавляются в реестр и наполняются по мере готовности.

## Что включено

| Путь | Назначение |
| --- | --- |
| `index.html`, `catalog.html`, `subject.html`, `test.html` | Страницы сайта: главная, каталог, выбор предмета и года, бланк ответов. |
| `assets/css/style.css` | Вся вёрстка и оформление. |
| `assets/js/data.js` | Загрузка предмета по требованию, структура бланка, чтение и запись ответов в `localStorage`. |
| `assets/js/engine.js` | Расчёт первичного и тестового балла по профилю года. |
| `assets/js/test.js` | Отрисовка бланка, проверка ответов, автосохранение. |
| `assets/js/catalog.js` | Карточки предметов на главной и в каталоге из `assets/data/subjects.js`. |
| `assets/js/app-home.js` | Главный экран приложения (APK и мобильная PWA): «Продолжить» и плитки предметов. |
| `assets/js/theme.js` | Светлая/тёмная тема, переключатель, ночной знак и favicon. |
| `assets/js/pwa.js` | Регистрация service worker и подсказка установки на iPhone. |
| `offline.html` | Заглушка при отсутствии сети для непосещённых страниц. |
| `sw.js` | Service worker; генерируется `tools/build_sw.py`, версия — хеш оболочки. |
| `content/subjects.json` | Единый реестр предметов: названия, части, число вариантов ответа, адреса импорта. |
| `assets/data/subjects.js` | Сборка реестра для сайта; генерируется `tools/build_subjects.py`. |
| `assets/data/scoring.js` | Официальные профили и таблицы перевода первичных баллов 2023–2026. |
| `content/<subject>.json` | Исходники импортированных предметов: задания и ключи. |
| `assets/data/<subject>.js` | Индекс предмета: годы, варианты, структура и ключи (60–90 КБ); генерируется `tools/build_data.py`. |
| `assets/data/<subject>-<fmt>-<год>-<N>.js` | Задания одного варианта (25–40 КБ); грузятся только при открытии бланка. |
| `media/` | Локальные картинки и формулы, скачанные по `content/media-map.json`. |
| `assets/fonts/` | Локальные woff2 (только cyrillic + latin), `fonts.css` и тексты лицензий OFL. |
| `tools/fetch_media.py` | Скачивание картинок в `media/` и карта URL → файл. |
| `tools/ai-debug.mjs` | AI-отладка: CDP-управление веб-приложением и Android WebView (снимки UI, клики, ввод, скриншоты, ошибки, аудит, обход страниц). |
| `tools/patch_android_webview_debug.py` | Патч `MainActivity.kt` для APK: включает WebView remote debugging по файлу-маркеру `webview_debug`. |
| `tools/fetch_fonts.py` | Обновление `assets/fonts`: Unbounded, Golos Text, JetBrains Mono. |
| `tools/build_subjects.py` | Проверка `content/subjects.json` и сборка `assets/data/subjects.js`. |
| `tools/build_scoring.py` | Сборка `assets/data/scoring.js` из `ct/core/scoring.json`. |
| `tools/build_data.py` | Разбивка `content/<subject>.json` на индекс и файлы вариантов. |
| `tools/build_site.py` | Сборка `dist/site`: страницы и локальные медиа для Tauri. |
| `tools/import_sdamgia.py` | Импорт вариантов с sdamgia.ru в `content/` и `assets/data/`. |
| `src-tauri/` | Обёртка Tauri 2: конфиг, права окна, Rust-код. |
| `assets/blnk-mark.svg`, `assets/blnk-mark-night.svg`, `assets/blnk-insignia-square.png` | Логотип для светлой и тёмной темы, исходник иконки. |

## Контент

- русский язык — 56 вариантов: ЦТ 2011–2025, ЦЭ 2023–2025;
- математика — 61 вариант: ЦТ 2011–2026, ЦЭ 2023–2025;
- физика — 60 вариантов: ЦТ 2011–2026, ЦЭ 2023–2026;
- химия — 58 вариантов: ЦТ 2011–2026, ЦЭ 2023–2025;
- обществоведение — 56 вариантов: ЦТ 2011–2025, ЦЭ 2023–2025;
- биология — 60 вариантов: ЦТ 2011–2026, ЦЭ 2023–2026;
- английский язык — 57 вариантов: ЦТ 2011–2026, ЦЭ 2023–2026;
- история Беларуси — 57 вариантов: ЦТ 2011–2025, ЦЭ 2023–2025.

`assets/data/keys.js` остался пустым: ключи лежат в индексе предмета
(`assets/data/<subject>.js`).
В русском 2025 года одно задание (А7) без опубликованного ответа — «Черновые
ключи». В ЦТ 2016, вариант 5, на источнике только 38 заданий из 40 — «Ключи
неполные». Математика ЦТ 2025, варианты 3–4, и ЦЭ 2025, вариант 1, требуют
авторизации на sdamgia и пропущены. Вариантов за 2010 год на sdamgia нет,
поэтому импорт начинается с 2011.

В английском ЦТ 2017, вариант 2, задание А43: источник даёт ответ «5», хотя
вариантов ответа четыре. Правильный ответ восстановить нельзя, ключ обнулён,
вариант помечен «Черновые ключи». В биологии ЦТ 2012, вариант 3, А2: картинка
на источнике отдаёт 404, вместо неё пометка «рисунок недоступен».
У английского в части А бывает три и четыре варианта ответа — импорт сохраняет
их как есть.

В истории Беларуси ЦТ 2014, вариант 1: на источнике 49 заданий из 50, вариант
помечен «Ключи неполные». С 2026 года предмет в РИКЗ называется «История
Беларуси в контексте всемирной истории» — это те же задания, сменилось только
название.

Белорусский язык на sdamgia не выложен: страница вариантов пустая, а в ответах
поддержки сказано «пока не планируем открывать белорусский язык». Карточка
остаётся в статусе «Скоро».

У химии, обществоведения, биологии, английского и истории Беларуси структура
менялась по годам: до 2020 года 50 (у английского 60) заданий, в 2021–2022 —
44 (48), с 2023 — 38 (40). Поэтому граница частей при импорте не берётся из
одного числа в реестре: сначала используется структура года
(`ct/core/scoring.json`), а если её нет — часть А определяется по самим
заданиям (с вариантами ответа — А, без них — В). Ручной `--partA` остался для
разового разбора спорного варианта. Вариантов ЦЭ 2026 на sdamgia ещё нет
у химии и обществоведения.

Балл считается только по официальным схемам и таблицам перевода 2023–2026.
Для старых лет задания и ключи доступны, бланк заполняется и проверяется,
но тестовый балл не начисляется: в интерфейсе написано «Перевод баллов для
этого года не заведён». Приблизительные профили не используются.

У химии (2023–2026), обществоведения (2023) и биологии (2023, 2025) схемы ЦТ и
ЦЭ отличаются: одно и то же задание части В может давать частичный балл в одном
формате и не давать в другом. Поэтому в профиле года есть необязательный блок
`byFormat` — он переопределяет часть полей, когда открыт ЦЭ. У остальных
профилей схемы форматов совпадают, блок не нужен. У английского частичного
балла нет вовсе: В1–В22 оцениваются 2 или 0.

## Добавить предмет

1. Допишите предмет в `content/subjects.json`: `id`, `code`, `index`, `name`,
   `desc`, `icon`, `parts`, `options`, `status` и адреса `import.ct` / `import.ce`.
2. Положите исходники в `content/<id>.json` (это делает импорт ниже).
3. Соберите реестр и данные для сайта:

```sh
python3 tools/build_subjects.py
python3 tools/build_scoring.py
python3 tools/build_data.py
python3 tools/fetch_media.py
python3 tools/build_site.py
```

`tools/build_subjects.py` проверяет реестр и пересобирает
`assets/data/subjects.js`: карточки на главной и в каталоге появляются сами,
HTML править не нужно. Пока у предмета нет контента, ставьте `"status": "soon"`;
после импорта смените на `"ready"`.

`tools/build_data.py` раскладывает `content/<id>.json` на индекс
`assets/data/<id>.js` (годы, варианты, структура и ключи) и отдельные файлы
заданий `assets/data/<id>-<fmt>-<год>-<N>.js`. Страница предмета грузит только
индекс, бланк — ещё один вариант. Структура варианта берётся из профиля года,
затем из индекса, затем из реестра — поэтому новый предмет с нестандартным
числом заданий или вариантов ответа работает без правки JavaScript.

## Импорт предметов

Скрипт скачивает варианты по странице методиста, вытаскивает задания, варианты
ответов и ключи. Предмет и адреса по умолчанию берутся из
`content/subjects.json`, поэтому для новых предметов достаточно указать `id`:

```sh
python3 tools/import_sdamgia.py \
  --methodist https://rus-ct.sdamgia.ru/methodist \
  --methodist https://rus-ce.sdamgia.ru/methodist \
  --subject russian --years 2010-2026

python3 tools/import_sdamgia.py \
  --methodist https://math-ct.sdamgia.ru/methodist \
  --methodist https://math-ce.sdamgia.ru/methodist \
  --subject math --years 2010-2026

python3 tools/import_sdamgia.py \
  --methodist https://phys-ct.sdamgia.ru/methodist \
  --methodist https://phys-ce.sdamgia.ru/methodist \
  --subject physics --years 2010-2026

# химия и обществоведение: часть А определяется по профилю года,
# а для старых лет — по наличию вариантов ответа (флаг не нужен)
python3 tools/import_sdamgia.py \
  --methodist https://chem-ct.sdamgia.ru/methodist \
  --methodist https://chem-ce.sdamgia.ru/methodist \
  --subject chemistry --years 2011-2026

python3 tools/import_sdamgia.py \
  --methodist https://soc-ct.sdamgia.ru/methodist \
  --methodist https://soc-ce.sdamgia.ru/methodist \
  --subject social --years 2011-2026
```

Повторный запуск обновляет `content/<subject>.json`, индекс
`assets/data/<subject>.js` и файлы вариантов. После импорта пересоберите
реестр, профили (если появились новые годы), докачайте картинки и соберите
сайт:

```sh
python3 tools/build_subjects.py
python3 tools/build_scoring.py
python3 tools/build_data.py
python3 tools/fetch_media.py
python3 tools/build_site.py
```

Материалы скачаны для личного использования; публиковать их без разрешения
правообладателя нельзя.

## Проверка данных

Перед публикацией CI проверяет синтаксис JS и сверяет сгенерированные файлы
с исходниками:

```sh
for file in assets/js/*.js assets/data/*.js; do node --check "$file"; done
python3 tools/build_subjects.py --check
python3 tools/build_scoring.py --check
python3 tools/build_data.py --check
```

Если `assets/data/subjects.js`, `assets/data/scoring.js` или файлы данных
предметов устарели, шаг падает: значит, после правки `content/` не запустили
генератор. `build_scoring.py` дополнительно проверяет, что таблица перевода
начинается с 0, заканчивается 100 и не убывает.

`build_data.py` перед сборкой проверяет и смысл данных, а не только свежесть
файлов: номера заданий без пропусков и повторов, части А и В, непустой текст
задания, варианты ответа 1…N, ответы ключей внутри диапазона, отсутствие
ключей от другого варианта. Такая ошибка останавливает и локальную сборку, и
CI: лучше не опубликовать, чем показать бланк с пустым заданием. Файл
`content/*.json`, который вообще не читается (опечатка, BOM), тоже считается
ошибкой, а не молча пропускается.

## Офлайн и установка (PWA)

`tools/build_sw.py` собирает `sw.js`: в оболочку кэша входят страницы, стили,
скрипты, реестр предметов, иконки и локальные шрифты. Версия кэша — хеш
содержимого оболочки, поэтому `sw.js` лежит в репозитории и меняется только
вместе с этими файлами:

```sh
python3 tools/build_sw.py          # пересобрать после правки оболочки
python3 tools/build_sw.py --check  # проверка в CI
```

Стратегии: навигация — сеть с таймаутом 3,5 с (запрос отменяется через
`AbortController`) и откатом на сохранённую или precache-страницу, затем
`offline.html`; корень сайта (`/` и `/blank/`) кэшируется как `index.html`,
поэтому установленное приложение стартует офлайн сразу; данные предметов — из
кэша с обновлением в фоне; медиа — кэш на 300 файлов; остальные файлы
`assets/` — из оболочки.

При установке в отдельный кэш скачиваются индексы готовых предметов (годы,
варианты, структура, ключи), поэтому страница предмета открывается офлайн сразу,
без первого захода. Задания варианта сохраняются при первом открытии бланка:
офлайн доступны те варианты, которые хотя бы раз открывали с интернетом. Кэш
вариантов ограничен 250 файлами — при переполнении удаляются самые давние
добавленные.

В APK service worker не нужен: `build_site.py` убирает `pwa.js` из страниц.

Установка: на Android и в настольном Chrome появляется своя кнопка «Установить»
(через `beforeinstallprompt`), на iPhone — подсказка Safari → «Поделиться» →
«На экран „Домой“» (показывается один раз). Закрытая плашка установки не
возвращается 30 дней, а на бланке не показывается вовсе, чтобы не закрывать
нижнюю кнопку «Завершить». На странице предмета есть метка «Доступно офлайн
после первого открытия».

### Сохранение ответов

Ответы хранятся только в `localStorage` браузера и записываются автоматически
(с задержкой ~120 мс, а также при уходе со страницы). Очистка данных сайта их
удаляет. Отдельных кнопок «сохранить/загрузить копию» в бланке нет: они
занимали место рядом с заданиями, а черновик и так переживает закрытие
вкладки. Освободившееся место отдано самим заданиям, а «Очистить бланк»
сделана заметной кнопкой с подтверждением.

### Тема оформления

Две темы: **светлая по умолчанию** и тёмная. Автотемы нет — системная
настройка не учитывается. Переключатель в шапке идёт по кругу
светлая → тёмная; иконка показывает текущее состояние: солнце или луна.
Выбор хранится в `localStorage` (`blank:theme`). Если ключа нет, сайт
открывается в светлой.

Тёмная палитра — «ночная бумага»: тёплый графит `#15140F`, кремовый текст,
приглушённый жёлтый `#E3C24B`. Токены заданы в начале `assets/css/style.css`,
включая отдельные цвета для тёмных полос (шапка-полоса, подвал, CTA), полей
бланка и основных кнопок. В тёмной теме кнопки-действия жёлтые, а не
кремовые, чтобы не было ярких белых пятен.

Вместе с темой меняется знак внутри приложения: в шапке, на заставке и в
favicon используется `assets/blnk-mark-night.svg` (кремовый диск, приглушённая
комета). Иконка в лончере при этом одна и та же — APK не умеет менять её
вместе с настройкой темы.

## Медиа и офлайн

На GitHub Pages картинки и формулы грузятся напрямую с sdamgia/reshu: деплой
остаётся быстрым и не зависит от доступности сторонних хостов. Локальный
`media/` нужен для APK и офлайна:

```sh
python3 tools/fetch_media.py
python3 tools/build_site.py
```

`media/` и `dist/` не коммитятся, а `content/media-map.json` хранит
соответствие ссылок локальным файлам. `android.yml` скачивает медиа и собирает
`dist/site` перед сборкой APK. Если понадобится полностью локальный сайт на
Pages, те же команды нужно добавить в публикацию и кэшировать `media/`, но
тогда каждая публикация будет зависеть от источников картинок.

### Шрифты

Unbounded, Golos Text и JetBrains Mono распространяются по SIL OFL 1.1, поэтому
их копии лежат прямо в репозитории: `assets/fonts/fonts.css`, шесть `woff2` с
кириллицей и латиницей (~178 КБ) и тексты лицензий. Страницы подключают только
локальный CSS, внешних запросов к `fonts.googleapis.com` и `fonts.gstatic.com`
нет; шрифты входят в precache service worker и работают офлайн с первого
запуска. Обновить набор: `python3 tools/fetch_fonts.py`, затем пересобрать
`sw.js`.

### Картинки офлайн

Задания, ключи и вёрстка работают офлайн через service worker. Рисунки лежат на
`sdamgia.ru` и `reshu.by`, поэтому их кэширует браузер по обычным правилам
HTTP: источники разрешают хранить их 15 и 90 дней. Пока этот срок не истёк и
кэш браузера не очищен, рисунки открываются без сети.

Класть их в Cache Storage нельзя: ответы с чужого домена непрозрачные, и Chrome
считает каждый такой файл за ~6,4 МБ квоты (проверено: 5 картинок = 32 МБ). На
телефоне это быстро упёрлось бы в лимит, поэтому service worker чужие домены
не трогает. Если рисунка в кэше нет, вместо сломанной иконки выводится
пояснение «Рисунок не сохранён — откройте задание один раз с интернетом».

## Публикация

Сайт публикуется из ветки `main` (Settings → Pages → Deploy from a branch):
любой `push` сразу обновляет сайт. Workflow `pages.yml` («Checks») публикацию
не выполняет — он проверяет синтаксис JS, актуальность сгенерированных файлов
и `sw.js`, и его красный статус означает ошибку в коммите, а не сломанный
деплой. Если нужно, чтобы проверки блокировали публикацию, переключите
источник Pages на «GitHub Actions»: тогда деплой нужно вернуть в workflow.

## Запуск

Откройте папку любым статическим сервером, например:

```sh
python3 -m http.server 4173
```

Затем откройте `http://127.0.0.1:4173/`.

## Приложение (Tauri 2)

Нужны Rust, `patchelf` и `webkit2gtk-4.1`:

```sh
sudo pacman -S --needed rustup patchelf webkit2gtk-4.1
rustup default stable
cargo install tauri-cli --version '^2' --locked
```

Сборка:

```sh
python3 tools/fetch_media.py
python3 tools/build_site.py
cd src-tauri && cargo tauri build
```

Готовый файл: `src-tauri/target/release/bundle/appimage/blank_0.1.2_amd64.AppImage`
(~120 МБ). Внутри — те же страницы, локальные шрифты и все картинки, сеть не
нужна. AppImage не содержит WebKitGTK: на целевой машине должен быть пакет
`webkit2gtk-4.1`. Внешние ссылки открываются в системном браузере через
`xdg-open`.

После повторного импорта контента пересоберите приложение: `fetch_media.py`
докачает новые картинки, `build_site.py` обновит `dist/site`, затем
`cargo tauri build`.

### Android

Нужны JDK 17, Android SDK (platform 36, build-tools 36) и NDK 27.0.12077973:

```sh
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk
export ANDROID_HOME=$HOME/Android/Sdk
export NDK_HOME=$HOME/Android/Sdk/ndk/27.0.12077973

cd src-tauri
cargo tauri android init --ci
cargo tauri android build --apk --target aarch64
```

В сгенерированном `src-tauri/gen/android/app/build.gradle.kts` стоят
`compileSdk = 36` и `targetSdk = 36`: шаблон просит 37, но такой платформы ещё
нет в `sdkmanager`.

Сборка выдаёт неподписанный
`gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk`.
Подпись debug-ключом (годится для личной установки, не для Google Play):

```sh
BT=$ANDROID_HOME/build-tools/36.0.0
$BT/zipalign -f 4 app-universal-release-unsigned.apk /tmp/blank.apk
$BT/apksigner sign --ks ~/.android/debug.keystore \
  --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out dist/android/blank-0.1.2-arm64.apk /tmp/blank.apk
```

Готовый APK: `dist/android/blank-0.1.2-arm64.apk` (~25 МБ, только arm64).
Установка: `adb install -r dist/android/blank-0.1.2-arm64.apk` или открыть файл
на телефоне. Внешние ссылки на Android тоже открываются системным браузером.

### APK из CI

APK собирается вручную: вкладка Actions → «Build Android APK» → Run workflow
(или `gh workflow run android.yml`). На каждый пуш он не запускается — сайт и
контент обновляются через Pages, а мобильная сборка занимает ~15 минут.

Собранный APK публикуется в Releases:
<https://github.com/tofume86/blank/releases/latest/download/blank.apk>.

APK подписан ключом из секретов репозитория (`ANDROID_KEY_*`), поэтому новая
версия ставится поверх старой. Android сам такие APK не обновляет — скачать и
установить нужно вручную.

`MainActivity.kt` оставляет поля под строку состояния и панель навигации:
отступы берутся из `WindowInsets` и применяются к контейнеру WebView. Фон
системных панелей в тёмной теме — `#15140F`, в светлой — бумажный, иконки
переключаются вместе с темой. Работает и с жестовой навигацией, и с тремя
кнопками.

Главный экран приложения (APK и установленная PWA на телефоне) — не лендинг
сайта, а отдельный экран: компактная шапка без меню, карточка «Продолжить» с
последним черновиком и сетка предметов плитками. Он включается классом
`is-app` на `body` (его ставит `boot.js` для APK и для standalone-PWA на
ширине до 820 px), поэтому обычный сайт в браузере остаётся прежним. Секция
`.app-home` в `index.html` пустая и скрытая: разметку главного экрана рисует
`app-home.js` только при `is-app`, так что при обновлении кэша она не
просвечивает в PWA. На странице предмета в приложении прячутся хлебные крошки
и подвал, а шапка остаётся компактной.

В бланке приложения и на мобильной ширине заголовок остаётся, но он
компактный: название предмета и номер варианта, под ним только формат, год и
число заданий. Скрыты подпись «Заполнено», повторяющиеся «Часть А» и
«Отметьте номера верных ответов» у каждого задания, а также «не заполнено» у
пустых карточек. Остаются номер задания, текст, варианты ответа и прогресс в
верхней строке.

Иконки для APK и окна собираются из `assets/blnk-insignia-square.png`:

```sh
python3 tools/make_icons.py
```

Скрипт кладёт фирменный диск на тёмную подложку и обновляет legacy/round/
adaptive-иконки Android, а также PNG и ICO для Windows. У adaptive-иконки
прозрачный передний план и тёмный `ic_launcher_background`, поэтому в
маске лаунчера виден диск целиком, а не кремовый квадрат.

`tauri android init` создаёт проект из шаблона со стандартной иконкой Tauri,
поэтому `android.yml` после инициализации запускает
`python tools/patch_android_icons.py`: скрипт копирует `src-tauri/icons/android`
в `gen/android/app/src/main/res` и добавляет `roundIcon` в манифест.

## AI-отладка (ai-debug)

`tools/ai-debug.mjs` — инструмент без npm-зависимостей (нужен Node 22+ и
Chrome/Edge для локального запуска; для телефона — `adb`) для управления
приложением и поиска багов. Работает через Chrome DevTools Protocol: строит
компактную карту интерфейса со стабильными ссылками `e1`, `e2`, …, кликает по
ним, вводит текст, делает скриншоты, собирает ошибки консоли/сети, проверяет
вёрстку и доступность, прогоняет готовые сценарии. Служебные файлы (сессия,
скриншоты, отчёты) лежат в `.aidebug/` (в git не попадает).

Локально (встроенный сервер + headless Chrome 412×915; `--app` включает режим
установленной PWA `body.is-app`, `--tauri` — режим APK, `--dark` — тёмную
схему):

```sh
node tools/ai-debug.mjs doctor                    # проверка Node, Chrome, adb, устройства, сессии
node tools/ai-debug.mjs start --app
node tools/ai-debug.mjs snapshot                  # [e1] link "Русский" … стабильные refs
node tools/ai-debug.mjs snapshot --within e5      # только поддерево вопроса
node tools/ai-debug.mjs snapshot --role checkbox --limit 10 --offset 0
node tools/ai-debug.mjs click e8 --snap
node tools/ai-debug.mjs find "Ответ на задание В1"
node tools/ai-debug.mjs fill e1 "привет"          # ввод текста (--append — дописать)
node tools/ai-debug.mjs press Enter
node tools/ai-debug.mjs screenshot shot.png --annotate   # скриншот с рамками и refs
node tools/ai-debug.mjs screenshot new.png --compare baseline.png --threshold 0.5
node tools/ai-debug.mjs audit                     # картинки (включая lazy), ссылки, контраст, overflow, мелкие/немые кнопки, клавиатура, ошибки
node tools/ai-debug.mjs audit --both-themes       # светлая + тёмная prefers-color-scheme
node tools/ai-debug.mjs explore --max-pages 12 --shots --links
node tools/ai-debug.mjs errors --clear            # ошибки консоли/исключения/сеть
node tools/ai-debug.mjs mark                      # запомнить позицию ошибок
node tools/ai-debug.mjs errors --since-mark       # только новые ошибки
node tools/ai-debug.mjs stop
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
node tools/ai-debug.mjs android --serial 2A131FDH200HHT
node tools/ai-debug.mjs doctor --android
node tools/ai-debug.mjs snapshot
node tools/ai-debug.mjs click e5 --snap
node tools/ai-debug.mjs audit
node tools/ai-debug.mjs logcat --level E --limit 80
node tools/ai-debug.mjs stop                      # убирает adb forward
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
node tools/ai-debug.mjs bugtest crawl --max-pages 12 --shots  # обход + audit + инварианты
node tools/ai-debug.mjs bugtest fuzz --seed 42 --steps 50 --coverage
                                                              # seed-фаззинг, отчёт с repro-шагами и скриншотами
node tools/ai-debug.mjs bugtest props tools/ai-scenarios/blank-props.json
                                                              # property-based: cases/dimensions + {{vars}} + инварианты
node tools/ai-debug.mjs bugtest report                       # последний отчёт из .aidebug/bugs
node tools/ai-debug.mjs a11y                                  # axe-core (WCAG), офлайн из tools/vendor/axe.min.js
node tools/ai-debug.mjs a11y "#testRoot" --tags wcag2a,wcag2aa
node tools/ai-debug.mjs visual baseline --name home --url /index.html --steps "wait 800" \
  --viewports 360x800,412x915,768x1024,1280x900
node tools/ai-debug.mjs visual check --name home --threshold 0.5
                                                              # PNG-дифф с baseline, отчёт и diff-картинки
node tools/ai-debug.mjs mcp                                   # stdio MCP-сервер для ИИ-клиентов
node tools/ai-debug.mjs export-playwright tools/ai-scenarios/blank-test-flow.json --out flow.spec.mjs
```

- `bugtest fuzz` детерминирован по `--seed`, сохраняет шаги для повторного
  запуска через `run`, пишет отчёты в `.aidebug/bugs/` и `.aidebug/reports/`.
- `bugtest crawl` и `fuzz` возвращают код 1 при ошибках (и предупреждениях с
  `--strict`); `bugtest props` — код 1 при упавшем кейсе.
- `a11y` использует axe-core 4.10.2 (MPL-2.0, `tools/vendor/`), падает при
  critical/serious нарушениях (или любых с `--strict`).
- `visual` сбрасывает localStorage/sessionStorage перед каждым снимком, поэтому
  эталоны воспроизводимы; `--steps` задаёт действия перед скриншотом.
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
node tools/ai-debug.mjs perf                         # FCP/LCP/CLS, long tasks, script/layout/style, heap, DOM, вес ресурсов
node tools/ai-debug.mjs perf --save baseline.json    # сохранить замер
node tools/ai-debug.mjs perf --compare baseline.json --threshold 25
                                                      # сравнить с baseline (шумовые колебания отсекаются)
node tools/ai-debug.mjs expect-perf --max-load-ms 1500 --max-lcp-ms 2000 --max-cls 0.1 \
  --max-longtask-ms 50 --max-heap-mb 50 --max-nodes 3000 --max-requests 40
node tools/ai-debug.mjs profile 1000                 # CPU-профиль (.cpuprofile) + топ функций; есть start/stop
node tools/ai-debug.mjs trace 1000                   # Chrome trace JSON для DevTools Performance; есть start/stop
node tools/ai-debug.mjs coverage start               # затем действия/перезагрузка
node tools/ai-debug.mjs coverage stop                # неиспользованные JS/CSS (КБ и %)
node tools/ai-debug.mjs waterfall --limit 20 --sort duration   # ресурсы: transfer/decoded, время, старт
node tools/ai-debug.mjs memory --gc                  # JS heap + DOM nodes/listeners
node tools/ai-debug.mjs fps 1000                     # FPS, avg/p95/max кадра, janky frames
node tools/ai-debug.mjs device-perf                  # Android: PSS, CPU%, батарея/температура, gfxinfo jank/перцентили
```

`expect-perf` (он же `expect-budget`) можно вставлять в сценарии; готовый
пример — `tools/ai-scenarios/blank-perf.json`. Отчёты `perf`, `profile`,
`trace`, `coverage` сохраняются в `.aidebug/reports/` и `.aidebug/profiles/`.

## Что не включено

- Исходные материалы, скрипты извлечения и исследования: `research/`, `ct/`, `Сборники ЦЭ,ЦТ/`.
