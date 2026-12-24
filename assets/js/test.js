/* ============================================================
   blank — страница бланка ответов
   ============================================================ */

window.BLANK_TEST_START = function () {
  'use strict';

  var B = window.BLANK;

  var formatId = B.param('format');
  var isRt = formatId === 'rt';
  var rawStage = B.param('stage');
  var params = {
    subject: B.param('subject'),
    format: formatId,
    year: isRt ? String(B.param('year') || '') : Number(B.param('year')),
    stage: isRt && rawStage ? Number(rawStage) : null,
    variant: Number(B.param('variant'))
  };
  if (params.stage !== null && (!isFinite(params.stage) || params.stage <= 0)) params.stage = null;

  var subject = B.getSubject(params.subject);
  var format = B.getFormat(params.format);
  /* У английского, биологии, обществоведения и истории в части А
     всегда один верный ответ: там радиокнопки, а не флажки. */
  var singleChoice = !!(subject && subject.singleAnswer);
  var valid = !!subject && !!format &&
    B.yearsFor(subject.id, params.format).indexOf(params.year) !== -1 &&
    (params.format !== 'rt' ||
      (params.stage !== null &&
       B.stagesFor(subject.id, params.format, params.year).indexOf(params.stage) !== -1)) &&
    B.variantsFor(subject.id, params.format, params.year, params.stage).indexOf(params.variant) !== -1;

  /* Бланк открыли — запоминаем вариант, чтобы «вернуться» вело сюда же. */
  if (valid) {
    B.writeLast(subject.id, {
      format: params.format,
      year: params.year,
      stage: params.stage,
      variant: params.variant
    });
    /* Раз за сессию убираем старые ключи таймера. */
    try {
      if (!window.sessionStorage.getItem('blank:timer-cleaned')) {
        B.cleanupTimerKeys();
        window.sessionStorage.setItem('blank:timer-cleaned', '1');
      }
    } catch (error) { /* приватный режим — не страшно */ }
  }

  var root = document.getElementById('testRoot');
  var mobileBar = document.getElementById('mobileBar');

  if (!valid) {
    if (mobileBar) mobileBar.style.display = 'none';
    root.innerHTML =
      '<div class="empty-state-screen"><div class="empty-state">' +
      '<div class="mono" style="color:var(--ink-3);margin-bottom:14px">Ошибка 404 · Вариант не найден</div>' +
      '<h1>Не удалось открыть бланк</h1>' +
      '<p>Проверьте предмет, формат, год' + (params.format === 'rt' ? ', этап' : '') +
        ' и номер варианта — возможно, ссылка устарела.</p>' +
      '<div class="empty-state__actions">' +
        '<a class="btn btn--solid" href="catalog.html">Перейти в каталог <span class="ar" aria-hidden="true">→</span></a>' +
        '<a class="link-underline" href="index.html">На главную</a>' +
      '</div>' +
      '</div></div>';
    return;
  }

  /* ---------- элементы ---------- */
  var questionsEl = document.getElementById('questions');
  var sheetBody = document.getElementById('sheetBody');
  var sheetAside = document.getElementById('sheetAside');
  var scrim = document.getElementById('scrim');
  var mobileProgress = document.getElementById('mobileProgress');
  var sheetProgress = document.getElementById('sheetProgress');
  var progress = document.getElementById('progress');
  var progressBar = document.getElementById('progressBar');
  var progressCount = document.getElementById('progressCount');
  var saveState = document.getElementById('saveState');
  var testLayout = document.getElementById('testLayout');
  var resultView = document.getElementById('resultView');
  var modal = document.getElementById('modal');
  var modalTitle = document.getElementById('modalTitle');
  var modalText = document.getElementById('modalText');
  var modalConfirm = document.getElementById('modalConfirm');
  var modalCancel = document.getElementById('modalCancel');
  var sheetScore = document.querySelector('#sheetAside .sheet__score b');

  /* ---------- параметры страницы ---------- */
  var struct = B.structure(subject.id, params.year, params.format, params.variant, params.stage);
  var total = struct.a + struct.b;
  var keyStatus = B.variantStatus(subject.id, params.format, params.year, params.variant, params.stage);
  var fmtLabel = format.label;
  var stageSuffix = params.format === 'rt' && params.stage
    ? ', ' + B.stageTitle(params.stage).toLowerCase()
    : '';
  var stageHead = params.format === 'rt' && params.stage
    ? ' · ' + B.stageTitle(params.stage)
    : '';
  var titleText = subject.name + ' · ' + B.variantLabel(params.variant);

  document.title = subject.name + ' · ' + fmtLabel + ' ' + params.year + stageHead + ' — blank';
  var pageDesc = 'Бланк ответов ' + fmtLabel + ' ' + params.year + stageHead +
    ' по предмету «' + subject.name + '»: ' + B.taskCount(total) + ', часть А и часть В.';
  var pageMeta = document.querySelector('meta[name="description"]');
  if (pageMeta) pageMeta.setAttribute('content', pageDesc);
  [['meta[property="og:title"]', document.title],
   ['meta[property="og:description"]', pageDesc],
   ['meta[name="twitter:title"]', document.title],
   ['meta[name="twitter:description"]', pageDesc]].forEach(function (pair) {
    var el = document.querySelector(pair[0]);
    if (el) el.setAttribute('content', pair[1]);
  });
  document.getElementById('testTitle').textContent = titleText;
  var subText = fmtLabel + ' · ' + params.year + stageHead + ' · ' + B.taskCount(total) + ' · часть А ' +
    struct.a + ' / часть В ' + struct.b + ' · ' + B.KEY_STATUS_LABEL[keyStatus];
  /* В приложении и на телефоне под заголовком оставляем только формат,
     год, этап РТ и число заданий. */
  var compactHead = document.body.classList.contains('is-app') ||
    (window.matchMedia && window.matchMedia('(max-width: 820px)').matches);
  if (compactHead) {
    subText = fmtLabel + ' · ' + params.year + stageHead + ' · ' + B.taskCount(total);
  }
  document.getElementById('testSub').textContent = subText;
  document.getElementById('crumbSubject').textContent = subject.name;
  document.getElementById('crumbVariant').textContent = B.variantLabel(params.variant) + ' · ' + params.year + stageHead;
  var subjectHref = 'subject.html?subject=' + encodeURIComponent(subject.id);

  /* Ссылки «К предмету» должны вести себя как системный Back: если пришли
     со страницы этого предмета — history.back() (без новой записи в истории,
     чтобы следующий Back вёл на главную), иначе заменяем текущую запись. */
  function bindReturnToSubject(el) {
    if (!el) return;
    el.href = subjectHref;
    el.addEventListener('click', function (event) {
      var fromSubject = false;
      try {
        var ref = new URL(document.referrer);
        var here = new URL(window.location.href);
        fromSubject = ref.origin === here.origin &&
          ref.pathname.split('/').pop() === 'subject.html' &&
          ref.searchParams.get('subject') === subject.id;
      } catch (error) { /* нет referrer — заменим запись */ }
      event.preventDefault();
      if (fromSubject && window.history.length > 1) window.history.back();
      else window.location.replace(subjectHref);
    });
  }
  bindReturnToSubject(document.getElementById('crumbSubject'));
  bindReturnToSubject(document.getElementById('headerExit'));
  /* На телефоне шапки нет, возврат живёт в липкой строке бланка. */
  var barExit = document.getElementById('barExit');
  bindReturnToSubject(barExit);
  document.getElementById('sheetForm').textContent = subject.code + ' · ' + fmtLabel + '-' + params.year +
    (params.format === 'rt' && params.stage ? ' · ' + B.stageTitle(params.stage) : '');

  /* ---------- состояние ---------- */
  var questions = B.buildQuestions(subject.id, params.year, params.format, params.variant, params.stage);
  var passageOf = buildPassageMap(questions);
  var answers = B.readAnswers(params);
  var saveTimer = null;
  var submitted = false;

  // чистим сохранённые ответы от лишних ключей и значений
  (function sanitize() {
    var a = {};
    var b = {};
    questions.forEach(function (q) {
      if (q.part === 'A') {
        var selected = answers.a[q.id];
        if (Array.isArray(selected)) {
          selected = selected
            .map(Number)
            .filter(function (n) { return q.options.indexOf(n) !== -1; })
            .sort(function (x, y) { return x - y; });
          if (singleChoice && selected.length > 1) selected = selected.slice(0, 1);
          if (selected.length) a[q.id] = selected;
        }
      } else {
        var value = answers.b[q.id];
        if (typeof value === 'string' && value.trim()) b[q.id] = value;
      }
    });
    answers = { a: a, b: b };
  })();

  /* Пока идёт решение, service worker не должен перезагружать страницу
     посреди работы: обновление применится при следующем заходе. */
  window.BLANK_TEST_ACTIVE = true;

  /* Кнопка режима чтения — только в APK (в браузере её нет в разметке). */
  var focusToggle = document.getElementById('focusToggle');

  /* Фон системной полосы навигации под нижней чёрной плашкой бланка.
     В APK нативный слой красит полосу под панель навигации в цвет плашки,
     чтобы она не оставалась бумажной. */
  function syncBottomScrim() {
    try {
      if (!window.BlankSystemBars || typeof window.BlankSystemBars.bottomScrim !== 'function') return;
      var bar = document.querySelector('.test-mobilebar');
      var visible = !!bar && !document.body.classList.contains('is-result') &&
        window.getComputedStyle(bar).display !== 'none';
      if (!visible) {
        window.BlankSystemBars.bottomScrim(false, '');
        return;
      }
      var rgb = String(window.getComputedStyle(bar).backgroundColor).match(/\d+/g);
      var color = '#12120E';
      if (rgb && rgb.length >= 3) {
        color = '#' + [0, 1, 2].map(function (i) {
          var part = Number(rgb[i]).toString(16);
          return part.length < 2 ? '0' + part : part;
        }).join('');
      }
      window.BlankSystemBars.bottomScrim(true, color);
    } catch (error) { /* моста нет — не страшно */ }
  }

  /* В APK режим чтения прячет и системные панели Android: через мост
     BlankSystemBars. Свайп от края возвращает их на время. */
  function applySystemBars(focused) {
    try {
      if (window.BlankSystemBars) {
        if (focused) window.BlankSystemBars.hide();
        else window.BlankSystemBars.show();
      }
    } catch (error) { /* моста нет — не страшно */ }
    syncBottomScrim();
  }
  applySystemBars(document.body.classList.contains('is-focus'));

  if (focusToggle) {
    focusToggle.addEventListener('click', function () {
      var focused = document.body.classList.toggle('is-focus');
      focusToggle.setAttribute('aria-pressed', focused ? 'true' : 'false');
      applySystemBars(focused);
    });
  }
  window.addEventListener('resize', syncBottomScrim);
  document.addEventListener('blank:theme', syncBottomScrim);

  function isFilled(q) {
    if (q.part === 'A') return (answers.a[q.id] || []).length > 0;
    return !!(answers.b[q.id] || '').trim();
  }

  function counts() {
    var aTotal = 0, aFilled = 0, bTotal = 0, bFilled = 0;
    questions.forEach(function (q) {
      if (q.part === 'A') {
        aTotal++;
        if (isFilled(q)) aFilled++;
      } else {
        bTotal++;
        if (isFilled(q)) bFilled++;
      }
    });
    return { aTotal: aTotal, aFilled: aFilled, bTotal: bTotal, bFilled: bFilled };
  }

  /* ---------- вопросы ---------- */

  /* Рисунки заданий лежат на сторонних хостах: офлайн их отдаёт HTTP-кэш
     браузера (источники разрешают 15 и 90 дней). Если снимка нет — вместо
     сломанной иконки показываем пояснение. */
  function pictureFallback(img) {
    var note = document.createElement('span');
    note.className = 'q__missing';
    note.textContent = 'Рисунок не сохранён на устройстве — откройте задание один раз с интернетом.';
    var frame = img.closest ? img.closest('figure') : null;
    if (frame) {
      var link = img.parentNode;
      if (link && link.tagName === 'A') link.remove();
      frame.appendChild(note);
      return;
    }
    if (img.parentNode) img.parentNode.replaceChild(note, img);
  }

  function watchPicture(img) {
    img.addEventListener('error', function () {
      pictureFallback(img);
    });
    if (img.complete && img.naturalWidth === 0) pictureFallback(img);
  }

  function accessibleText(node) {
    var out = '';
    for (var child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) out += child.nodeValue;
      else if (child.nodeType === 1) {
        if (child.tagName === 'IMG') out += ' ' + (child.getAttribute('alt') || '') + ' ';
        else out += accessibleText(child);
      }
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  /* Общий текст к группе заданий лежит в первом задании группы
     (класс q__passage). Для остальных заданий группы запоминаем, к какому
     тексту они относятся, чтобы показать ссылку «К тексту». */
  function plainText(html) {
    return String(html || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&[a-z0-9#]+;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function refersToPassage(html) {
    var text = plainText(html);
    if (!text) return false;
    if (text.indexOf('текст') !== -1) return true;
    return /предложени[а-яё]*\s*(?:№\s*)?\d/.test(text) ||
      /\d\s*[-−–]\s*\d+[а-яё]*\s+предложени/.test(text) ||
      /предложени[а-яё]*\s+\d+\s*[-−–]/.test(text) ||
      /(?:^|\s)(?:в|из|во)\s+\d+(?:-[а-яё]+)?\s+предложени/.test(text);
  }

  function buildPassageMap(list) {
    var map = {};
    var current = null;
    list.forEach(function (q) {
      var html = (q.media && q.media.html) || '';
      if (!html) {
        current = null;
        return;
      }
      if (html.indexOf('q__passage') !== -1) {
        current = q;
        return;
      }
      if (current && refersToPassage(html)) map[q.id] = current;
      else current = null;
    });
    return map;
  }

  function createQuestion(q) {
    var art = document.createElement('article');
    art.className = 'q';
    art.id = 'q-' + q.id;

    var head = document.createElement('div');
    head.className = 'q__head';
    head.innerHTML =
      '<div class="q__label">' +
        '<span class="q__no">' + (q.part === 'A' ? 'А' : 'В') + q.n + '</span>' +
        '<span class="q__tag">Часть ' + q.part + '</span>' +
      '</div>' +
      '<span class="q__state" data-state>не заполнено</span>';
    var passage = passageOf[q.id];
    if (passage) {
      var passageNo = (passage.part === 'A' ? 'А' : 'В') + passage.n;
      var toText = document.createElement('button');
      toText.type = 'button';
      toText.className = 'q__to-text';
      toText.setAttribute('aria-label', 'К тексту к заданию ' + passageNo);
      toText.textContent = 'К тексту · ' + passageNo + ' ↑';
      toText.addEventListener('click', function () { jumpTo(passage.id); });
      head.querySelector('.q__label').appendChild(toText);
    }
    art.appendChild(head);

    var body = document.createElement('div');
    body.className = 'q__body';

    if (q.media && q.media.html) {
      var text = document.createElement('div');
      text.className = 'q__text';
      text.innerHTML = q.media.html;
      /* Картинки приходят из HTML задания без alt и без ленивой загрузки. */
      var pictures = text.querySelectorAll('img');
      var taskLabel = 'Рисунок к заданию ' + (q.part === 'A' ? 'А' : 'В') + q.n;
      for (var p = 0; p < pictures.length; p++) {
        if (!pictures[p].getAttribute('alt')) pictures[p].alt = taskLabel;
        if (!pictures[p].getAttribute('loading')) pictures[p].loading = 'lazy';
        if (!pictures[p].getAttribute('decoding')) pictures[p].decoding = 'async';
        watchPicture(pictures[p]);
      }
      body.appendChild(text);
    } else if (q.media) {
      var figure = document.createElement('figure');
      figure.className = 'q__media';
      var link = document.createElement('a');
      link.href = q.media.src;
      link.target = '_blank';
      link.rel = 'noopener';
      link.title = 'Открыть изображение задания';
      var picture = document.createElement('img');
      picture.src = q.media.src;
      picture.width = q.media.w;
      picture.height = q.media.h;
      picture.loading = 'lazy';
      picture.decoding = 'async';
      picture.alt = 'Задание ' + (q.part === 'A' ? 'А' : 'В') + q.n;
      link.appendChild(picture);
      figure.appendChild(link);
      body.appendChild(figure);
      watchPicture(picture);
    } else {
      var stub = document.createElement('div');
      stub.className = 'q__stub';
      stub.setAttribute('aria-hidden', 'true');
      stub.innerHTML = '<span></span><span></span><span></span>';
      body.appendChild(stub);
    }

    var prompt = document.createElement('div');
    prompt.className = 'q__prompt';

    if (q.part === 'A') {
      prompt.textContent = singleChoice
        ? 'Выберите один вариант ответа'
        : 'Отметьте номера верных ответов';
      body.appendChild(prompt);

      var opts = document.createElement('div');
      opts.className = 'opts';
      if (q.media && q.media.options && q.media.options.length) opts.className += ' opts--text';
      q.options.forEach(function (n) {
        var label = document.createElement('label');
        label.className = 'opt';
        if (q.media && q.media.options && q.media.options.length) label.className += ' opt--text';
        var input = document.createElement('input');
        input.type = singleChoice ? 'radio' : 'checkbox';
        input.name = 'q-' + q.id;
        input.value = String(n);
        input.checked = (answers.a[q.id] || []).indexOf(n) !== -1;
        var txt = document.createElement('span');
        var option = null;
        if (q.media && q.media.options) {
          q.media.options.forEach(function (item) { if (item.n === n) option = item; });
        }
        if (option && option.html) txt.innerHTML = n + ') ' + option.html;
        else txt.textContent = option ? n + ') ' + option.text : n;
        label.appendChild(input);
        label.appendChild(txt);
        var optionText = accessibleText(txt).replace(/^\d+\)\s*/, '');
        input.setAttribute('aria-label', 'Задание А' + q.n + ', ответ ' + n +
          (optionText ? ': ' + optionText : ''));

        input.addEventListener('change', function () {
          var selected = Array.prototype.slice
            .call(opts.querySelectorAll('input:checked'))
            .map(function (el) { return Number(el.value); })
            .sort(function (x, y) { return x - y; });
          if (selected.length) answers.a[q.id] = selected;
          else delete answers.a[q.id];
          afterChange(art, q);
        });

        opts.appendChild(label);
      });
      body.appendChild(opts);
    } else {
      prompt.textContent = 'Впишите краткий ответ';
      body.appendChild(prompt);

      var row = document.createElement('div');
      row.className = 'brow';
      var input = document.createElement('input');
      input.className = 'binput';
      input.type = 'text';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = 'Ответ';
      input.value = answers.b[q.id] || '';
      input.setAttribute('aria-label', 'Ответ на задание В' + q.n);
      input.addEventListener('input', function () {
        if (input.value.trim()) answers.b[q.id] = input.value;
        else delete answers.b[q.id];
        afterChange(art, q);
      });
      row.appendChild(input);
      body.appendChild(row);
    }

    art.appendChild(body);

    var foot = document.createElement('div');
    foot.className = 'q__foot';
    var clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'q__clear';
    clear.textContent = 'Очистить';
    clear.hidden = !isFilled(q);
    clear.addEventListener('click', function () {
      if (q.part === 'A') {
        Array.prototype.forEach.call(art.querySelectorAll('input[type="checkbox"], input[type="radio"]'), function (el) {
          el.checked = false;
        });
        delete answers.a[q.id];
      } else {
        var bInput = art.querySelector('.binput');
        if (bInput) bInput.value = '';
        delete answers.b[q.id];
      }
      afterChange(art, q);
    });
    foot.appendChild(clear);
    art.appendChild(foot);

    updateQuestionState(art, q);
    return art;
  }

  function updateQuestionState(art, q) {
    var filled = isFilled(q);
    var state = art.querySelector('[data-state]');
    var clear = art.querySelector('.q__clear');

    art.classList.toggle('is-filled', filled);
    if (state) {
      if (q.part === 'A') {
        var n = (answers.a[q.id] || []).length;
        state.textContent = n ? 'отмечено ' + n : 'не заполнено';
      } else {
        state.textContent = filled ? 'заполнено' : 'не заполнено';
      }
      state.classList.toggle('is-ok', filled);
    }
    if (clear) clear.hidden = !filled;
  }

  function afterChange(art, q) {
    updateQuestionState(art, q);
    renderSheet();
    updateProgress();
    scheduleSave();
  }

  function renderQuestions() {
    questionsEl.innerHTML = '';

    ['A', 'B'].forEach(function (part) {
      var partQuestions = questions.filter(function (q) { return q.part === part; });
      if (!partQuestions.length) return;

      var group = document.createElement('div');
      group.className = 'qgroup';
      var label = part === 'A' ? 'А' : 'В';
      group.innerHTML =
        '<span>Часть ' + label + ' · ' + partQuestions.length + ' заданий</span>' +
        '<i></i>' +
        '<span>' + label + '1 — ' + label + partQuestions.length + '</span>';
      questionsEl.appendChild(group);

      partQuestions.forEach(function (q) {
        questionsEl.appendChild(createQuestion(q));
      });
    });

    /* Первому рисунку на странице — приоритет: он обычно выше сгиба,
       остальные грузятся лениво по мере прокрутки. */
    var firstPicture = questionsEl.querySelector('.q__text img, .q__media img');
    if (firstPicture) {
      firstPicture.loading = 'eager';
      firstPicture.setAttribute('fetchpriority', 'high');
    }
  }

  /* ---------- бланк в сайдбаре ---------- */
  function makePartLabel(text) {
    var el = document.createElement('div');
    el.className = 'sheet__part';
    el.innerHTML = text + ' <i></i>';
    return el;
  }

  function renderSheet() {
    sheetBody.innerHTML = '';

    var aQuestions = questions.filter(function (q) { return q.part === 'A'; });
    var bQuestions = questions.filter(function (q) { return q.part === 'B'; });

    if (aQuestions.length) {
      sheetBody.appendChild(makePartLabel('Часть А'));
      var rows = document.createElement('div');
      rows.className = 'srows';

      aQuestions.forEach(function (q) {
        var selected = answers.a[q.id] || [];
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'srow';
        btn.setAttribute('data-goto', q.id);
        btn.setAttribute('aria-label', 'Перейти к заданию А' + q.n);

        var num = document.createElement('span');
        num.className = 'srow__n';
        num.textContent = 'А' + q.n;
        btn.appendChild(num);

        for (var n = 1; n <= q.options.length; n++) {
          var cell = document.createElement('span');
          cell.className = 'mini' + (selected.indexOf(n) !== -1 ? ' is-on' : '');
          btn.appendChild(cell);
        }
        rows.appendChild(btn);
      });
      sheetBody.appendChild(rows);
    }

    if (bQuestions.length) {
      sheetBody.appendChild(makePartLabel('Часть В'));
      var chips = document.createElement('div');
      chips.className = 'bchips';

      bQuestions.forEach(function (q) {
        var value = (answers.b[q.id] || '').trim();
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bchip';
        btn.setAttribute('data-goto', q.id);
        btn.setAttribute('aria-label', 'Перейти к заданию В' + q.n);

        var num = document.createElement('span');
        num.className = 'bchip__n';
        num.textContent = 'В' + q.n;

        var val = document.createElement('span');
        val.className = 'bchip__v' + (value ? '' : ' is-empty');
        val.textContent = value || '—';

        btn.appendChild(num);
        btn.appendChild(val);
        chips.appendChild(btn);
      });
      sheetBody.appendChild(chips);
    }
  }

  /* ---------- прогресс ---------- */
  function updateProgress() {
    var c = counts();
    var filled = c.aFilled + c.bFilled;
    var pct = total ? Math.round(filled / total * 100) : 0;
    var text = filled + ' / ' + total;

    progressBar.style.width = pct + '%';
    progressCount.textContent = text;
    progress.setAttribute('aria-valuenow', String(pct));
    mobileProgress.textContent = text;
    sheetProgress.textContent = text;
  }

  /* ---------- сохранение ---------- */
  function saveStamp() {
    var now = new Date();
    var hh = now.getHours();
    var mm = now.getMinutes();
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }

  function persist() {
    B.writeAnswers(params, answers);
    saveState.textContent = 'Сохранено в ' + saveStamp();
  }

  /* Задержка короткая: ответ должен быть на диске почти сразу, но без
     записи на каждый символ при наборе в части В. */
  function scheduleSave() {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(persist, 120);
  }

  /* Закрытие, сворачивание, переключение приложения: пишем сразу. */
  function flushSave() {
    window.clearTimeout(saveTimer);
    persist();
  }
  window.addEventListener('beforeunload', flushSave);
  window.addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) flushSave();
  });

  /* ---------- навигация по бланку ---------- */
  function jumpTo(id) {
    closeSheet(false);
    var el = document.getElementById('q-' + id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('is-flash');
    window.setTimeout(function () { el.classList.remove('is-flash'); }, 1300);
  }

  sheetBody.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-goto]');
    if (btn) jumpTo(btn.getAttribute('data-goto'));
  });

  /* ---------- мобильный бланк ---------- */
  var sheetReturnFocus = null;

  function focusableIn(root) {
    var list = root.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
      'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    return Array.prototype.filter.call(list, function (el) {
      return el.getClientRects().length > 0;
    });
  }

  function focusQuietly(el) {
    if (!el || typeof el.focus !== 'function') return;
    try { el.focus({ preventScroll: true }); } catch (error) { el.focus(); }
  }

  function openSheet(opener) {
    sheetReturnFocus = opener || (document.activeElement && document.activeElement !== document.body
      ? document.activeElement : document.getElementById('openSheet'));
    sheetAside.classList.add('is-open');
    scrim.classList.add('is-on');
    document.body.style.overflow = 'hidden';
    var sheetOpener = document.getElementById('openSheet');
    if (sheetOpener) sheetOpener.setAttribute('aria-expanded', 'true');
    var closeBtn = document.getElementById('closeSheet');
    if (closeBtn) focusQuietly(closeBtn);
  }
  function closeSheet(restoreFocus) {
    var wasOpen = sheetAside.classList.contains('is-open');
    sheetAside.classList.remove('is-open');
    scrim.classList.remove('is-on');
    var sheetOpener = document.getElementById('openSheet');
    if (sheetOpener) sheetOpener.setAttribute('aria-expanded', 'false');
    if (!modal.classList.contains('is-open')) document.body.style.overflow = '';
    if (wasOpen && restoreFocus !== false) {
      var target = sheetReturnFocus && document.contains(sheetReturnFocus) && sheetReturnFocus.getClientRects().length
        ? sheetReturnFocus : document.getElementById('openSheet');
      if (target && target.getClientRects().length) focusQuietly(target);
    }
    sheetReturnFocus = null;
  }

  document.getElementById('openSheet').addEventListener('click', function () { openSheet(this); });
  document.getElementById('closeSheet').addEventListener('click', function () { closeSheet(); });
  scrim.addEventListener('click', function () { closeSheet(); });

  /* ---------- модальное окно ---------- */
  var modalAction = null;
  var modalReturnFocus = null;

  function openModal(opts) {
    closeSheet(false);
    modalReturnFocus = opts.returnFocus || (document.activeElement && document.activeElement !== document.body
      ? document.activeElement : null);
    modalTitle.textContent = opts.title;
    modalText.textContent = opts.text;
    modalConfirm.textContent = opts.confirm || 'Завершить';
    modalCancel.textContent = opts.cancel || 'Вернуться';
    modalAction = opts.onConfirm || null;
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    focusQuietly(modalCancel);
  }

  function closeModal(restoreFocus) {
    var wasOpen = modal.classList.contains('is-open');
    modal.classList.remove('is-open');
    document.body.style.overflow = '';
    modalAction = null;
    if (wasOpen && restoreFocus !== false && modalReturnFocus &&
        document.contains(modalReturnFocus) && modalReturnFocus.getClientRects().length) {
      focusQuietly(modalReturnFocus);
    }
    modalReturnFocus = null;
  }

  modalConfirm.addEventListener('click', function () {
    var action = modalAction;
    closeModal(false);
    if (action) action();
  });
  modalCancel.addEventListener('click', function () { closeModal(); });
  document.getElementById('modalX').addEventListener('click', function () { closeModal(); });
  modal.addEventListener('click', function (e) {
    if (e.target === modal) closeModal();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (modal.classList.contains('is-open')) { closeModal(); return; }
      if (sheetAside.classList.contains('is-open')) { closeSheet(); return; }
    }
    if (e.key !== 'Tab') return;
    var root = modal.classList.contains('is-open') ? modal
      : (sheetAside.classList.contains('is-open') ? sheetAside : null);
    if (!root) return;
    var items = focusableIn(root);
    if (!items.length) { e.preventDefault(); return; }
    var first = items[0];
    var last = items[items.length - 1];
    var active = document.activeElement;
    if (!root.contains(active)) { e.preventDefault(); first.focus(); return; }
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  });

  /* ---------- завершение ---------- */
  function openSubmit(opener) {
    var c = counts();
    var unfilled = total - (c.aFilled + c.bFilled);
    openModal({
      title: 'Завершить бланк?',
      returnFocus: opener || null,
      text: unfilled
        ? 'Осталось заполнить: ' + unfilled + '. Незаполненные задания будут считаться пропущенными.'
        : 'Все поля заполнены. Бланк можно завершить и посмотреть итог.',
      confirm: 'Завершить',
      cancel: 'Вернуться',
      onConfirm: showResults
    });
  }

  document.getElementById('submitBtn').addEventListener('click', function () { openSubmit(this); });
  document.getElementById('submitBtnBottom').addEventListener('click', function () { openSubmit(this); });

  /* ---------- вывод результата ---------- */
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function breakdown(score) {
    if (!score.available || !score.rows.length) return '';

    var rows = score.rows.map(function (row) {
      var flag = row.uncertain
        ? '<i class="res-tr__flag" title="Ответ требует проверки">?</i>'
        : '';
      var given = row.given ? esc(row.given) : '—';
      var points = score.approximate
        ? B.formatNumber(row.points) + ' / ' + B.formatNumber(row.max)
        : row.points + ' / ' + row.max;
      return '<div class="res-tr is-' + row.status + '">' +
        '<span class="res-tr__no">' + row.label + flag + '</span>' +
        '<span class="res-tr__given">' + given + '</span>' +
        '<span class="res-tr__key">' + (row.correct ? esc(row.correct) : '—') + '</span>' +
        '<span class="res-tr__pts">' + points + '</span>' +
      '</div>';
    }).join('');

    return '<details class="res-details">' +
      '<summary>' +
        '<span>Разбор всех заданий</span>' +
        '<span class="res-details__meta">' + score.rows.length + ' шт.</span>' +
        '<span class="res-details__action">' +
          '<span class="res-details__show">Показать</span>' +
          '<span class="res-details__hide">Скрыть</span>' +
        '</span>' +
      '</summary>' +
      '<div class="res-table">' +
        '<div class="res-tr res-tr--head">' +
          '<span>№</span><span>Ваш ответ</span><span>Ответ</span><span>Балл</span>' +
        '</div>' +
        rows +
      '</div>' +
    '</details>';
  }

  /* Балл → что неверно → сколько потеряно → что повторить. */
  function focusSection(score) {
    if (!score.available || !score.rows || !score.rows.length) return '';
    var rows = score.rows || [];
    var bad = rows.filter(function (r) {
      return !!r.given && (r.status === 'wrong' || r.status === 'partial');
    });
    var missed = rows.filter(function (r) { return !r.given && !!r.correct; });
    var noKey = rows.filter(function (r) { return !r.correct; });
    var uncertain = rows.filter(function (r) { return r.uncertain; });
    var lost = Math.max(0, (Number(score.maxPrimary) || 0) - (Number(score.primary) || 0));
    var lostText = lost > 0
      ? 'Потеряно ' + B.formatNumber(lost) + ' из ' + score.maxPrimaryLabel + ' первичных'
      : 'Первичных потерь нет';

    function mistakes(list, missedCount) {
      if (!list.length) {
        return '<p class="res-focus__empty">' +
          (missedCount
            ? 'Ошибок нет — остались только задания без ответа.'
            : 'Ошибок нет — все ответы верные.') +
          '</p>';
      }
      var shown = list.slice(0, 6);
      var html = '<div class="res-mistakes">' + shown.map(function (row) {
        var lostRow = Math.max(0, (Number(row.max) || 0) - (Number(row.points) || 0));
        return '<div class="res-mistake">' +
          '<span class="res-mistake__no">' + esc(row.label) + '</span>' +
          '<span class="res-mistake__given">Ваш: ' + (row.given ? esc(row.given) : '—') + '</span>' +
          '<span class="res-mistake__key">Ответ: ' + (row.correct ? esc(row.correct) : '—') + '</span>' +
          '<span class="res-mistake__pts">' + (lostRow > 0 ? '−' + B.formatNumber(lostRow) : '0') + '</span>' +
        '</div>';
      }).join('') + '</div>';
      if (list.length > shown.length) {
        html += '<p class="res-focus__hint">Ещё ' + (list.length - shown.length) + ' — в полном разборе ниже.</p>';
      }
      return html;
    }

    function missedList(list) {
      if (!list.length) return '<p class="res-focus__empty">Все задания с ответом.</p>';
      var shown = list.slice(0, 12);
      var chips = shown.map(function (row) {
        return '<span class="res-chip">' + esc(row.label) + '</span>';
      }).join('');
      var more = list.length > shown.length
        ? '<span class="res-chip res-chip--more">+' + (list.length - shown.length) + '</span>'
        : '';
      return '<div class="res-chips">' + chips + more + '</div>' +
        '<p class="res-focus__hint">Их тоже стоит пройти заново — они входят в потерю баллов.</p>';
    }

    return '<section class="res-focus" aria-labelledby="resFocusTitle">' +
      '<div class="res-focus__head">' +
        '<h3 id="resFocusTitle">Что повторить</h3>' +
        '<span class="res-focus__loss">' + lostText + '</span>' +
      '</div>' +
      '<div class="res-focus__grid">' +
        '<div class="res-focus__card">' +
          '<div class="res-focus__title mono"><span>Ошибки и частичные</span><b>' + bad.length + '</b></div>' +
          mistakes(bad, missed.length) +
        '</div>' +
        '<div class="res-focus__card">' +
          '<div class="res-focus__title mono"><span>Без ответа</span><b>' + missed.length + '</b></div>' +
          missedList(missed) +
        '</div>' +
      '</div>' +
      (uncertain.length
        ? '<p class="res-focus__hint">Неточные ответы: ' + uncertain.length +
          ' — ответы по таким заданиям могут быть неточными.</p>'
        : '') +
      (noKey.length
        ? '<p class="res-focus__hint">Нет ответа в источнике: ' + noKey.length +
          ' — такие задания не входят в расчёт балла.</p>'
        : '') +
    '</section>';
  }

  function resultNote(score) {
    if (!score.available) {
      var text;
      if (score.reason === 'incomplete') {
        text = '<strong>Ответы восстановлены не полностью.</strong> Не хватает ответов на ' +
          score.missing + ' ' + B.plural(score.missing, 'задание', 'задания', 'заданий') +
          '. По правилам проекта балл не масштабируется по известной части — ' +
          'поэтому расчёт недоступен. Ответы сохранены.';
      } else if (score.reason === 'keys') {
        text = '<strong>Ответы не подключены.</strong> Для этого варианта ещё нет проверенных ' +
          'официальных ответов, поэтому балл не считается. Ответы сохранены — бланк можно открыть снова.';
      } else if (score.reason === 'format') {
        text = '<strong>Такого экзамена в этом году не было.</strong> Проверьте формат: ЦЭ проводится с 2023 года.';
      } else if (score.reason === 'error') {
        text = '<strong>Не удалось рассчитать балл.</strong> Обновите страницу и попробуйте снова. Ответы сохранены.';
      } else if (score.reason === 'profile') {
        text = '<strong>Перевод баллов для этого года не заведён.</strong> Ответы есть — ' +
          'можно сверить ответы по разбору, но тестовый балл не считается.';
      } else {
        text = '<strong>Нет профиля расчёта.</strong> Для выбранного года не найдена схема начисления и таблица перевода.';
      }
      return '<div class="note note--plain"><span class="note__ico">!</span><p>' + text + '</p></div>';
    }

    if (score.model === 'fallback') {
      return '<div class="note note--plain"><span class="note__ico">!</span><p>' +
        '<strong>Официальной схемы для этого года нет.</strong> Балл ориентировочный: ' +
        'часть А — 1 балл, часть В — 2 балла за точный ответ, частичные баллы не начисляются. ' +
        'Тестовый балл пересчитан по шкале ЦТ 2019 по этому предмету.</p></div>';
    }

    /* Для успешного расчёта плашку «откуда взят балл» не показываем:
       официальность/ориентировочность уже видны в заголовке и штампе. */
    return '';
  }

  function showResults() {
    /* Результаты показываем с полным интерфейсом и системными панелями. */
    document.body.classList.remove('is-focus');
    applySystemBars(false);
    var c = counts();
    var filled = c.aFilled + c.bFilled;

    var score;
    try {
      score = B.calculateScore({
        subject: subject.id,
        format: params.format,
        year: params.year,
        stage: params.stage,
        variant: params.variant,
        answers: JSON.parse(JSON.stringify(answers))
      });
    } catch (e) {
      score = { available: false, reason: 'error' };
    }

    var ok = !!score.available;
    var primaryHtml = ok
      ? '<b>' + score.primaryLabel + '</b><em>/ ' + score.maxPrimaryLabel + '</em>'
      : '<b class="is-empty">—</b>';
    var testHtml = ok
      ? '<b>' + score.test + '</b><em>/100</em>'
      : '<b class="is-empty">—</b>';

    var heading = ok
      ? (score.approximate ? 'Балл рассчитан ориентировочно' : 'Балл рассчитан')
      : 'Бланк заполнен';

    var stamp = ok
      ? (score.approximate ? 'Ориентировочно' : (score.status === 'ready' ? 'Проверено' : ''))
      : 'Бланк сдан';

    var fallbackModel = ok && score.model === 'fallback';
    var primaryCaption = ok
      ? (score.approximate
        ? (fallbackModel ? 'условный балл: А1, В2' : 'взвешенный балл по модели года')
        : 'начислено по схеме ' + (params.format === 'rt' ? 'РТ ' : '') +
          params.year + stageSuffix)
      : (score.reason === 'profile'
        ? 'схема начисления для этого года не заведена'
        : 'балл не начислен');
    var testCaption = ok
      ? (fallbackModel
        ? 'ориентировочно по шкале ЦТ 2019'
        : (score.approximate
          ? 'ориентировочный перевод'
          : 'перевод по таблице ' + (params.format === 'rt' ? 'РТ ' : '') + params.year))
      : 'перевод баллов не заведён';

    var resultRows = ok ? (score.rows || []) : [];
    var wrongAnswered = resultRows.filter(function (r) {
      return !!r.given && r.status === 'wrong';
    }).length;
    var unanswered = resultRows.filter(function (r) {
      return !r.given && !!r.correct;
    }).length;

    /* Сводка по частям А/В для статистики за несколько попыток. */
    var partStats = {};
    ['A', 'B'].forEach(function (part) {
      var partRows = resultRows.filter(function (r) {
        return r.part === part && !!r.correct;
      });
      partStats[part] = {
        total: partRows.length,
        correct: partRows.filter(function (r) { return r.status === 'correct'; }).length,
        partial: partRows.filter(function (r) { return r.status === 'partial'; }).length,
        wrong: partRows.filter(function (r) {
          return !!r.given && r.status === 'wrong';
        }).length,
        unanswered: partRows.filter(function (r) {
          return !r.given && !!r.correct;
        }).length
      };
    });

    if (ok && B.recordAttempt) {
      B.recordAttempt({
        subject: subject.id,
        format: params.format,
        year: params.year,
        stage: params.stage,
        variant: params.variant,
        test: score.test,
        primary: score.primary,
        maxPrimary: score.maxPrimary,
        correct: score.correct,
        partial: score.partial,
        wrong: wrongAnswered,
        unanswered: unanswered,
        total: total,
        approximate: !!score.approximate,
        parts: partStats,
        errors: resultRows.filter(function (r) {
          return !!r.correct && (r.status === 'wrong' || r.status === 'partial');
        }).map(function (r) {
          return { label: r.label, given: r.given, key: r.correct };
        })
      });
    }

    var stats = ok
      ? '<div class="result__stats result__stats--4">' +
          '<div class="result__stat"><span class="lbl">Верно</span><span class="val">' + score.correct + ' / ' + total + '</span></div>' +
          '<div class="result__stat"><span class="lbl">Частично</span><span class="val">' + score.partial + '</span></div>' +
          '<div class="result__stat"><span class="lbl">Ошибки</span><span class="val">' + wrongAnswered + '</span></div>' +
          '<div class="result__stat"><span class="lbl">Без ответа</span><span class="val">' + unanswered + '</span></div>' +
        '</div>'
      : '<div class="result__stats">' +
          '<div class="result__stat"><span class="lbl">Заполнено</span><span class="val">' + filled + ' / ' + total + '</span></div>' +
          '<div class="result__stat"><span class="lbl">Часть А</span><span class="val">' + c.aFilled + ' / ' + c.aTotal + '</span></div>' +
          '<div class="result__stat"><span class="lbl">Часть В</span><span class="val">' + c.bFilled + ' / ' + c.bTotal + '</span></div>' +
        '</div>';

    resultView.innerHTML =
      '<div class="wrap">' +
        '<div class="result">' +
          '<div class="result__top">' +
            '<div>' +
              '<div class="sec-num mono"><span>Итог</span><i></i><span>' + fmtLabel + ' · ' + params.year + stageHead + ' · ' + B.variantLabel(params.variant) + '</span></div>' +
              '<h2 class="display">' + heading + '</h2>' +
              '<p>' + subject.name + ' · ' + B.taskCount(total) + '. Бланк очищен — результат можно посмотреть в истории.</p>' +
            '</div>' +
            (stamp ? '<div class="result__stamp">' + stamp + '</div>' : '') +
          '</div>' +
          '<div class="result__scores">' +
            '<div class="result__score result__score--main">' +
              '<div class="result__label">Тестовый балл</div>' +
              '<div class="result__value">' + testHtml + '</div>' +
              '<small>' + testCaption + '</small>' +
            '</div>' +
            '<div class="result__score result__score--secondary">' +
              '<div class="result__label">Первичный балл</div>' +
              '<div class="result__value">' + primaryHtml + '</div>' +
              '<small>' + primaryCaption + '</small>' +
            '</div>' +
          '</div>' +
          stats +
          '<div class="result__body">' +
            resultNote(score) +
            focusSection(score) +
            (ok ? breakdown(score) : '') +
            '<div class="result__actions">' +
              '<a class="btn" href="catalog.html">Все предметы</a>' +
              '<a class="btn btn--solid" href="subject.html?subject=' + encodeURIComponent(subject.id) + '">Другой вариант <span class="ar" aria-hidden="true">→</span></a>' +
              '<button class="link-underline" type="button" id="backToTest">Вернуться к бланку</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    submitted = true;
    window.BLANK_TEST_ACTIVE = false;
    if (ok) sheetScore.textContent = String(score.test);
    /* После получения результата черновик больше не нужен: очищаем бланк,
       чтобы «Вернуться к бланку» и повторный заход открывали пустой лист. */
    clearBlankState();

    document.body.classList.add('is-result');
    testLayout.hidden = true;
    resultView.hidden = false;
    syncBottomScrim();
    window.scrollTo(0, 0);

    var back = document.getElementById('backToTest');
    if (back) {
      back.addEventListener('click', function () {
        document.body.classList.remove('is-result');
        testLayout.hidden = false;
        resultView.hidden = true;
        submitted = false;
        window.BLANK_TEST_ACTIVE = true;
        syncBottomScrim();
        window.scrollTo(0, 0);
      });
    }
  }

  /* ---------- сброс ---------- */
  function clearBlankState() {
    window.clearTimeout(saveTimer);
    B.clearAnswers(params);
    answers = { a: {}, b: {} };

    Array.prototype.forEach.call(questionsEl.querySelectorAll('input[type="checkbox"], input[type="radio"]'), function (el) {
      el.checked = false;
    });
    Array.prototype.forEach.call(questionsEl.querySelectorAll('.binput'), function (el) {
      el.value = '';
    });
    questions.forEach(function (q) {
      var art = document.getElementById('q-' + q.id);
      if (art) updateQuestionState(art, q);
    });

    renderSheet();
    updateProgress();
    saveState.textContent = 'Автосохранение';
    sheetScore.textContent = '—';
  }

  document.getElementById('resetBtn').addEventListener('click', function () {
    openModal({
      title: 'Очистить бланк?',
      returnFocus: this,
      text: 'Все отметки и введённые ответы будут удалены. Это действие нельзя отменить.',
      confirm: 'Очистить',
      cancel: 'Оставить',
      onConfirm: function () {
        clearBlankState();
        toast('Бланк очищен');
      }
    });
  });

  /* ---------- вспомогательное ---------- */
  var toastEl = document.getElementById('toast');
  var toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toastEl.classList.remove('is-on');
    }, 2200);
  }

  /* В режиме чтения в APK шапка бланка скрыта визуально, но её h1 должен
     оставаться доступным для скринридеров: прячем через .sr-only. */
  function syncFocusHead() {
    var head = document.querySelector('.test-head');
    if (!head) return;
    var hidden = document.body.classList.contains('is-tauri') &&
      document.body.classList.contains('is-focus');
    head.classList.toggle('sr-only', hidden);
  }
  if (window.MutationObserver) {
    new MutationObserver(syncFocusHead).observe(document.body, {
      attributes: true,
      attributeFilter: ['class']
    });
  }
  syncFocusHead();

  /* ---------- запуск ---------- */
  renderQuestions();
  renderSheet();
  updateProgress();
  ['submitBtn', 'submitBtnBottom', 'resetBtn'].forEach(function (id) {
    var btn = document.getElementById(id);
    if (btn) btn.disabled = false;
  });
  syncFocusHead();
};
