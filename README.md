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
| `assets/js/test.js` | Отрисовка бланка, проверка ответов, автосохранение и таймер. |
| `assets/js/catalog.js` | Карточки предметов на главной и в каталоге из `assets/data/subjects.js`. |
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
| `tools/fetch_fonts.py` | Обновление `assets/fonts`: Unbounded, Golos Text, JetBrains Mono. |
| `tools/build_subjects.py` | Проверка `content/subjects.json` и сборка `assets/data/subjects.js`. |
| `tools/build_scoring.py` | Сборка `assets/data/scoring.js` из `ct/core/scoring.json`. |
| `tools/build_data.py` | Разбивка `content/<subject>.json` на индекс и файлы вариантов. |
| `tools/build_site.py` | Сборка `dist/site`: страницы и локальные медиа для Tauri. |
| `tools/import_sdamgia.py` | Импорт вариантов с sdamgia.ru в `content/` и `assets/data/`. |
| `src-tauri/` | Обёртка Tauri 2: конфиг, права окна, Rust-код. |
| `assets/blnk-mark.svg`, `assets/blnk-insignia-square.png` | Логотип и иконка. |

## Контент

- русский язык — 56 вариантов: ЦТ 2011–2025, ЦЭ 2023–2025;
- математика — 61 вариант: ЦТ 2011–2026, ЦЭ 2023–2025;
- физика — 60 вариантов: ЦТ 2011–2026, ЦЭ 2023–2026.

`assets/data/keys.js` остался пустым: ключи лежат в индексе предмета
(`assets/data/<subject>.js`).
В русском 2025 года одно задание (А7) без опубликованного ответа — «Черновые
ключи». В ЦТ 2016, вариант 5, на источнике только 38 заданий из 40 — «Ключи
неполные». Математика ЦТ 2025, варианты 3–4, и ЦЭ 2025, вариант 1, требуют
авторизации на sdamgia и пропущены. Вариантов за 2010 год на sdamgia нет,
поэтому импорт начинается с 2011.

Балл считается только по официальным схемам и таблицам перевода 2023–2026.
Для старых лет задания и ключи доступны, бланк заполняется и проверяется,
но тестовый балл не начисляется: в интерфейсе написано «Перевод баллов для
этого года не заведён». Приблизительные профили не используются.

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

# новый предмет: адреса ct/ce уже есть в реестре
python3 tools/import_sdamgia.py \
  --methodist https://chem-ct.sdamgia.ru/methodist \
  --methodist https://chem-ce.sdamgia.ru/methodist \
  --subject chemistry --years 2011-2026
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

### Копия ответов

Ответы хранятся только в `localStorage` браузера, поэтому очистка данных сайта
их удаляет. На бланке есть «Сохранить копию ответов»: скачивается JSON с
предметом, форматом, годом, вариантом и отметками. «Загрузить копию» возвращает
их после очистки или переносит на другое устройство. Если файл от другой
работы, сайт попросит подтверждение и заполнит только совпадающие задания.
Файлы больше 1 МБ не читаются: настоящая копия весит единицы килобайт, а
случайно выбранное видео не должно подвешивать вкладку.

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
системных панелей — тёмный `#12120E`, как шапка и подвал, иконки светлые.
Работает и с жестовой навигацией, и с тремя кнопками.

## Что не включено

- Исходные материалы, скрипты извлечения и исследования: `research/`, `ct/`, `Сборники ЦЭ,ЦТ/`.
