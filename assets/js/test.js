/* ============================================================
   blank — страница бланка ответов
   ============================================================ */

window.BLANK_TEST_START = function () {
  'use strict';

  var B = window.BLANK;

  var params = {
    subject: B.param('subject'),
    format: B.param('format'),
    year: Number(B.param('year')),
    variant: Number(B.param('variant'))
  };

  var subject = B.getSubject(params.subject);
  var format = B.getFormat(params.format);
  var valid = !!subject && !!format &&
    B.yearsFor(subject.id, params.format).indexOf(params.year) !== -1 &&
    B.variantsFor(subject.id, params.format, params.year).indexOf(params.variant) !== -1;

  var root = document.getElementById('testRoot');
  var mobileBar = document.getElementById('mobileBar');

  if (!valid) {
    if (mobileBar) mobileBar.style.display = 'none';
    root.innerHTML =
      '<div class="wrap"><div class="empty-state">' +
      '<div class="mono" style="color:var(--ink-3);margin-bottom:14px">Ошибка 404 · Вариант не найден</div>' +
      '<h1>Не удалось открыть бланк</h1>' +
      '<p>Проверьте предмет, формат, год и номер варианта — возможно, ссылка устарела.</p>' +
      '<a class="btn btn--solid" href="catalog.html">Перейти в каталог <span class="ar" aria-hidden="true">→</span></a>' +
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
  var timerVal = document.getElementById('timerVal');
  var barTimerVal = document.getElementById('barTimerVal');
  var testLayout = document.getElementById('testLayout');
  var resultView = document.getElementById('resultView');
  var modal = document.getElementById('modal');
  var modalTitle = document.getElementById('modalTitle');
  var modalText = document.getElementById('modalText');
  var modalConfirm = document.getElementById('modalConfirm');
  var modalCancel = document.getElementById('modalCancel');
  var sheetScore = document.querySelector('#sheetAside .sheet__score b');

  /* ---------- параметры страницы ---------- */
  var struct = B.structure(subject.id, params.year, params.format, params.variant);
  var total = struct.a + struct.b;
  var keyStatus = B.variantStatus(subject.id, params.format, params.year, params.variant);
  var fmtLabel = format.label;
  var titleText = subject.name + ' · ' + B.variantLabel(params.variant);

  document.title = subject.name + ' · ' + fmtLabel + ' ' + params.year + ' — blank';
  document.getElementById('testTitle').textContent = titleText;
  document.getElementById('testSub').textContent =
    fmtLabel + ' · ' + params.year + ' · ' + B.taskCount(total) + ' · часть А ' +
    struct.a + ' / часть В ' + struct.b + ' · ' + B.KEY_STATUS_LABEL[keyStatus];
  document.getElementById('crumbSubject').textContent = subject.name;
  document.getElementById('crumbSubject').href = 'subject.html?subject=' + encodeURIComponent(subject.id);
  document.getElementById('crumbVariant').textContent = B.variantLabel(params.variant) + ' · ' + params.year;
  var subjectHref = 'subject.html?subject=' + encodeURIComponent(subject.id);
  document.getElementById('headerExit').href = subjectHref;
  /* На телефоне шапки нет, возврат живёт в липкой строке бланка. */
  var barExit = document.getElementById('barExit');
  if (barExit) barExit.href = subjectHref;
  document.getElementById('sheetForm').textContent = subject.code + ' · ' + fmtLabel + '-' + params.year;

  /* ---------- состояние ---------- */
  var questions = B.buildQuestions(subject.id, params.year, params.format, params.variant);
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
          if (selected.length) a[q.id] = selected;
        }
      } else {
        var value = answers.b[q.id];
        if (typeof value === 'string' && value.trim()) b[q.id] = value;
      }
    });
    answers = { a: a, b: b };
  })();

  /* ---------- таймер ----------
     Считаем не «от метки старта», а накопленное время: когда приложение
     уходит в фон (свернули, переключились), счёт ставится на паузу.
     Так «время решения» не растёт, пока бланк закрыт. */
  var saved = B.readTimer(params);
  var elapsedBase = saved ? saved.elapsed : 0;
  if (elapsedBase > 12 * 60 * 60) elapsedBase = 0;
  var paused = document.hidden;
  var runStart = Date.now();

  function elapsedNow() {
    return paused ? elapsedBase : elapsedBase + (Date.now() - runStart) / 1000;
  }

  function pauseTimer() {
    if (paused) return;
    elapsedBase = elapsedNow();
    paused = true;
    B.writeTimer(params, elapsedBase);
  }

  function resumeTimer() {
    if (!paused) return;
    paused = false;
    runStart = Date.now();
    tick();
  }

  function tick() {
    if (document.hidden || paused) return;
    var text = B.formatTime(elapsedNow());
    timerVal.textContent = text;
    if (barTimerVal) barTimerVal.textContent = text;
  }
  tick();
  var timerInterval = window.setInterval(tick, 1000);
  /* Раз в 15 секунд сохраняем накопленное время: если приложение закроют
     без события pagehide, потеряется не больше этих секунд. */
  window.setInterval(function () {
    if (!paused && !document.hidden) B.writeTimer(params, elapsedNow());
  }, 15000);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) pauseTimer();
    else resumeTimer();
  });
  window.addEventListener('pagehide', pauseTimer);

  /* Пока идёт решение, service worker не должен перезагружать страницу
     посреди работы: обновление применится при следующем заходе. */
  window.BLANK_TEST_ACTIVE = true;

  /* Кнопка режима чтения — только в APK (в браузере её нет в разметке). */
  var focusToggle = document.getElementById('focusToggle');
  if (focusToggle) {
    focusToggle.addEventListener('click', function () {
      var focused = document.body.classList.toggle('is-focus');
      focusToggle.setAttribute('aria-pressed', focused ? 'true' : 'false');
    });
  }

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
      prompt.textContent = 'Отметьте номера верных ответов';
      body.appendChild(prompt);

      var opts = document.createElement('div');
      opts.className = 'opts';
      if (q.media && q.media.options && q.media.options.length) opts.className += ' opts--text';
      q.options.forEach(function (n) {
        var label = document.createElement('label');
        label.className = 'opt';
        if (q.media && q.media.options && q.media.options.length) label.className += ' opt--text';
        var input = document.createElement('input');
        input.type = 'checkbox';
        input.name = 'q-' + q.id;
        input.value = String(n);
        input.checked = (answers.a[q.id] || []).indexOf(n) !== -1;
        input.setAttribute('aria-label', 'Задание А' + q.n + ', ответ ' + n);
        var txt = document.createElement('span');
        var option = null;
        if (q.media && q.media.options) {
          q.media.options.forEach(function (item) { if (item.n === n) option = item; });
        }
        if (option && option.html) txt.innerHTML = n + ') ' + option.html;
        else txt.textContent = option ? n + ') ' + option.text : n;
        label.appendChild(input);
        label.appendChild(txt);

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
        Array.prototype.forEach.call(art.querySelectorAll('input[type="checkbox"]'), function (el) {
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

  function noteText() {
    var prof = B.profile(subject.id, params.year);
    var approx = prof && prof.approximate;
    if (keyStatus === 'ready') {
      if (!prof) {
        return '<span>Ключи ответов подключены</span><span>Перевод баллов для этого года не заведён</span>';
      }
      return approx
        ? '<span>Ключи ответов подключены</span><span>Для этого года балл ориентировочный: ±5–10</span>'
        : '<span>Ключи ответов подключены</span><span>Часть А — ' + struct.a + ', часть В — ' + struct.b + ' · схема ' + params.year + ' года</span>';
    }
    if (keyStatus === 'draft') {
      return '<span>Черновые ключи</span><span>Ответы восстановлены из сканов и не сверены полностью — балл может быть неточным</span>';
    }
    if (keyStatus === 'incomplete') {
      return '<span>Ключи восстановлены не полностью</span><span>Балл не считается, пока не найдены все ответы варианта</span>';
    }
    return '<span>Ключи ответов не подключены</span><span>Бланк можно заполнить и сохранить, балл пока не считается</span>';
  }

  function renderQuestions() {
    questionsEl.innerHTML = '';

    var note = document.createElement('div');
    note.className = 'test-note';
    note.innerHTML = noteText();
    questionsEl.appendChild(note);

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
  function scheduleSave() {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(function () {
      B.writeAnswers(params, answers);
      saveState.textContent = 'Сохранено';
    }, 250);
  }

  window.addEventListener('beforeunload', function () {
    B.writeAnswers(params, answers);
  });

  /* ---------- навигация по бланку ---------- */
  function jumpTo(id) {
    closeSheet();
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
  function openSheet() {
    sheetAside.classList.add('is-open');
    scrim.classList.add('is-on');
    document.body.style.overflow = 'hidden';
  }
  function closeSheet() {
    sheetAside.classList.remove('is-open');
    scrim.classList.remove('is-on');
    if (!modal.classList.contains('is-open')) document.body.style.overflow = '';
  }

  document.getElementById('openSheet').addEventListener('click', openSheet);
  document.getElementById('closeSheet').addEventListener('click', closeSheet);
  scrim.addEventListener('click', closeSheet);

  /* ---------- модальное окно ---------- */
  var modalAction = null;

  function openModal(opts) {
    closeSheet();
    modalTitle.textContent = opts.title;
    modalText.textContent = opts.text;
    modalConfirm.textContent = opts.confirm || 'Завершить';
    modalCancel.textContent = opts.cancel || 'Вернуться';
    modalAction = opts.onConfirm || null;
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    modal.classList.remove('is-open');
    document.body.style.overflow = '';
    modalAction = null;
  }

  modalConfirm.addEventListener('click', function () {
    var action = modalAction;
    closeModal();
    if (action) action();
  });
  modalCancel.addEventListener('click', closeModal);
  document.getElementById('modalX').addEventListener('click', closeModal);
  modal.addEventListener('click', function (e) {
    if (e.target === modal) closeModal();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (modal.classList.contains('is-open')) closeModal();
      else if (sheetAside.classList.contains('is-open')) closeSheet();
    }
  });

  /* ---------- завершение ---------- */
  function openSubmit() {
    var c = counts();
    var unfilled = total - (c.aFilled + c.bFilled);
    openModal({
      title: 'Завершить бланк?',
      text: unfilled
        ? 'Осталось заполнить: ' + unfilled + '. Незаполненные задания будут считаться пропущенными.'
        : 'Все поля заполнены. Бланк можно завершить и посмотреть итог.',
      confirm: 'Завершить',
      cancel: 'Вернуться',
      onConfirm: showResults
    });
  }

  document.getElementById('submitBtn').addEventListener('click', openSubmit);
  document.getElementById('submitBtnBottom').addEventListener('click', openSubmit);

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
        ? '<i class="res-tr__flag" title="Ключ требует проверки">?</i>'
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

    return '<div class="res-breakdown">' +
      '<div class="sec-num mono"><span>Разбор</span><i></i><span>' +
        'верно ' + score.correct + ' · частично ' + score.partial +
        ' · ошибки ' + score.wrong + ' · без ответа ' + score.unknown +
      '</span></div>' +
      '<div class="res-table">' +
        '<div class="res-tr res-tr--head">' +
          '<span>№</span><span>Ваш ответ</span><span>Ключ</span><span>Балл</span>' +
        '</div>' +
        rows +
      '</div>' +
    '</div>';
  }

  function sources(score) {
    var list = (score.profile && score.profile.sources) || [];
    if (!list.length) return '';
    var items = list.map(function (src) {
      return '<li><a href="' + esc(src.url) + '" target="_blank" rel="noopener">' +
        esc(src.label) + ' <span aria-hidden="true">↗</span></a></li>';
    }).join('');
    return '<div class="res-sources">' +
      '<span class="mono">Источники схемы и таблицы</span>' +
      '<ul>' + items + '</ul>' +
    '</div>';
  }

  function resultNote(score) {
    if (!score.available) {
      var text;
      if (score.reason === 'incomplete') {
        text = '<strong>Ключи восстановлены не полностью.</strong> Не хватает ответов на ' +
          score.missing + ' ' + B.plural(score.missing, 'задание', 'задания', 'заданий') +
          '. По правилам проекта балл не масштабируется по известной части — ' +
          'поэтому расчёт недоступен. Ответы сохранены.';
      } else if (score.reason === 'keys') {
        text = '<strong>Ключи ответов не подключены.</strong> Для этого варианта ещё нет проверенных ' +
          'официальных ответов, поэтому балл не считается. Ответы сохранены — бланк можно открыть снова.';
      } else if (score.reason === 'format') {
        text = '<strong>Такого экзамена в этом году не было.</strong> Проверьте формат: ЦЭ проводится с 2023 года.';
      } else if (score.reason === 'error') {
        text = '<strong>Не удалось рассчитать балл.</strong> Обновите страницу и попробуйте снова. Ответы сохранены.';
      } else if (score.reason === 'profile') {
        text = '<strong>Перевод баллов для этого года не заведён.</strong> Ключи ответов есть — ' +
          'можно сверить ответы по разбору, но тестовый балл не считается.';
      } else {
        text = '<strong>Нет профиля расчёта.</strong> Для выбранного года не найдена схема начисления и таблица перевода.';
      }
      return '<div class="note note--plain"><span class="note__ico">!</span><p>' + text + '</p></div>';
    }

    if (score.approximate) {
      return '<div class="note note--plain"><span class="note__ico">≈</span><p><strong>Ориентировочный балл.</strong> ' +
        'Для ЦТ до 2019 года официальной таблицы перевода нет: используется усреднённая модель по весам заданий. ' +
        'Погрешность — ±5–10 баллов.' +
        (score.status === 'draft' ? ' Ключи ответов черновые и ещё не сверены полностью.' : '') +
        '</p></div>';
    }

    if (score.status === 'draft') {
      return '<div class="note note--plain"><span class="note__ico">!</span><p><strong>Черновые ключи.</strong> ' +
        'Ответы восстановлены из сканов и ещё не сверены полностью' +
        (score.uncertain ? ' (под вопросом ' + score.uncertain + ')' : '') +
        '. Балл может быть неточным.</p></div>';
    }

    return '<div class="note note--plain"><span class="note__ico">i</span><p><strong>Балл рассчитан по официальной схеме ' +
      params.year + ' года.</strong> Первичный балл — сумма начисленных баллов за задания, тестовый — ' +
      'перевод по таблице соответствия РИКЗ.</p></div>';
  }

  function showResults() {
    B.writeAnswers(params, answers);
    pauseTimer();
    /* Результаты показываем с полным интерфейсом. */
    document.body.classList.remove('is-focus');
    var elapsed = Math.floor(elapsedNow());
    var c = counts();
    var filled = c.aFilled + c.bFilled;

    var score;
    try {
      score = B.calculateScore({
        subject: subject.id,
        format: params.format,
        year: params.year,
        variant: params.variant,
        answers: JSON.parse(JSON.stringify(answers)),
        elapsed: elapsed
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
      ? (score.approximate ? 'Ориентировочно' : (score.status === 'ready' ? 'Проверено' : 'Черновые ключи'))
      : 'Бланк сдан';

    var primaryCaption = ok
      ? (score.approximate
        ? 'взвешенный балл по модели года'
        : 'начислено по схеме ' + params.year + ' года')
      : (score.reason === 'profile'
        ? 'схема начисления для этого года не заведена'
        : 'балл не начислен');
    var testCaption = ok
      ? 'перевод по таблице ' + params.year + ' года'
      : 'перевод баллов не заведён';

    var stats = ok
      ? '<div class="result__stats result__stats--4">' +
          '<div class="result__stat"><span class="lbl">Верно</span><span class="val">' + score.correct + ' / ' + total + '</span></div>' +
          '<div class="result__stat"><span class="lbl">Частично</span><span class="val">' + score.partial + '</span></div>' +
          '<div class="result__stat"><span class="lbl">Ошибки</span><span class="val">' + score.wrong + '</span></div>' +
          '<div class="result__stat"><span class="lbl">Без ответа</span><span class="val">' + score.unknown + '</span></div>' +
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
              '<div class="sec-num mono"><span>Итог</span><i></i><span>' + fmtLabel + ' · ' + params.year + ' · ' + B.variantLabel(params.variant) + '</span></div>' +
              '<h2 class="display">' + heading + '</h2>' +
              '<p>' + subject.name + ' · ' + B.taskCount(total) + ' · время ' + B.formatTime(elapsed) + '. Ответы сохранены в браузере.</p>' +
            '</div>' +
            '<div class="result__stamp">' + stamp + '</div>' +
          '</div>' +
          '<div class="result__scores">' +
            '<div class="result__score">' +
              '<div class="result__label">Первичный балл</div>' +
              '<div class="result__value">' + primaryHtml + '</div>' +
              '<small>' + primaryCaption + '</small>' +
            '</div>' +
            '<div class="result__score">' +
              '<div class="result__label">Тестовый балл</div>' +
              '<div class="result__value">' + testHtml + '</div>' +
              '<small>' + testCaption + '</small>' +
            '</div>' +
          '</div>' +
          stats +
          '<div class="result__body">' +
            resultNote(score) +
            (ok ? breakdown(score) : '') +
            (ok ? sources(score) : '') +
            '<div class="result__actions">' +
              '<button class="btn" type="button" id="backToTest">Вернуться к бланку</button>' +
              '<a class="btn btn--solid" href="subject.html?subject=' + encodeURIComponent(subject.id) + '">Другой вариант <span class="ar" aria-hidden="true">→</span></a>' +
              '<a class="link-underline" href="catalog.html" style="align-self:center">Все предметы</a>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    submitted = true;
    window.clearInterval(timerInterval);
    window.BLANK_TEST_ACTIVE = false;
    timerVal.textContent = B.formatTime(elapsed);
    if (barTimerVal) barTimerVal.textContent = timerVal.textContent;
    if (ok) sheetScore.textContent = String(score.test);

    document.body.classList.add('is-result');
    testLayout.hidden = true;
    resultView.hidden = false;
    window.scrollTo(0, 0);

    var back = document.getElementById('backToTest');
    if (back) {
      back.addEventListener('click', function () {
        document.body.classList.remove('is-result');
        testLayout.hidden = false;
        resultView.hidden = true;
        submitted = false;
        window.BLANK_TEST_ACTIVE = true;
        elapsedBase = elapsed;
        paused = false;
        runStart = Date.now();
        B.writeTimer(params, elapsedBase);
        timerInterval = window.setInterval(tick, 1000);
        tick();
        window.scrollTo(0, 0);
      });
    }
  }

  /* ---------- сброс ---------- */
  document.getElementById('resetBtn').addEventListener('click', function () {
    openModal({
      title: 'Очистить бланк?',
      text: 'Все отметки и введённые ответы будут удалены. Это действие нельзя отменить.',
      confirm: 'Очистить',
      cancel: 'Оставить',
      onConfirm: function () {
        B.clearAnswers(params);
        answers = { a: {}, b: {} };
        elapsedBase = 0;
        paused = false;
        runStart = Date.now();
        B.writeTimer(params, 0);
        tick();

        Array.prototype.forEach.call(questionsEl.querySelectorAll('input[type="checkbox"]'), function (el) {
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
        toast('Бланк очищен');
      }
    });
  });

  /* ---------- копия ответов ---------- */
  function exportAnswers() {
    B.writeAnswers(params, answers);
    var payload = {
      app: 'blank',
      version: 1,
      subject: params.subject,
      format: params.format,
      year: params.year,
      variant: params.variant,
      savedAt: new Date().toISOString(),
      answers: answers
    };
    var stamp = payload.savedAt.slice(0, 10);
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'blank-' + params.subject + '-' + params.format + '-' +
      params.year + '-' + params.variant + '-' + stamp + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Копия ответов сохранена');
  }

  function importLabel(data) {
    var subject = B.getSubject(String(data.subject || ''));
    var format = B.getFormat(String(data.format || ''));
    var name = subject ? subject.name : 'неизвестный предмет';
    var exam = format ? format.label : '—';
    return name + ' · ' + exam + ' ' + (data.year || '—') +
      ' · вариант ' + (data.variant || '—');
  }

  function applyImported(source) {
    var clean = { a: {}, b: {} };
    questions.forEach(function (q) {
      if (q.part === 'A') {
        var list = Array.isArray(source.a && source.a[q.id]) ? source.a[q.id] : [];
        var picked = [];
        list.forEach(function (value) {
          var n = Number(value);
          if (q.options.indexOf(n) !== -1 && picked.indexOf(n) === -1) picked.push(n);
        });
        if (picked.length) clean.a[q.id] = picked;
      } else {
        var value = source.b && source.b[q.id];
        if (typeof value === 'string' && value.trim()) {
          clean.b[q.id] = value.trim().slice(0, 80);
        }
      }
    });

    answers = clean;
    B.writeAnswers(params, answers);

    questions.forEach(function (q) {
      var art = document.getElementById('q-' + q.id);
      if (!art) return;
      if (q.part === 'A') {
        Array.prototype.forEach.call(art.querySelectorAll('input[type="checkbox"]'), function (input) {
          input.checked = (answers.a[q.id] || []).indexOf(Number(input.value)) !== -1;
        });
      } else {
        var input = art.querySelector('.binput');
        if (input) input.value = answers.b[q.id] || '';
      }
      updateQuestionState(art, q);
    });

    renderSheet();
    updateProgress();
    saveState.textContent = 'Сохранено';
    toast('Ответы загружены');
  }

  var MAX_COPY_BYTES = 1024 * 1024;

  function readImport(file) {
    if (file.size > MAX_COPY_BYTES) {
      toast('Файл больше 1 МБ — это не копия ответов');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var data;
      try {
        data = JSON.parse(String(reader.result || ''));
      } catch (e) {
        toast('Файл не похож на копию ответов');
        return;
      }
      var source = data && data.answers;
      if (!source || typeof source !== 'object') {
        toast('В файле нет ответов');
        return;
      }
      var same = String(data.subject) === params.subject &&
        String(data.format) === params.format &&
        Number(data.year) === params.year &&
        Number(data.variant) === params.variant;
      if (!same) {
        openModal({
          title: 'Другая работа',
          text: 'Копия сохранена для ' + importLabel(data) +
            '. Загрузить ответы в текущий бланк? Совпадающие задания заполнятся, остальные не изменятся.',
          confirm: 'Загрузить',
          cancel: 'Отмена',
          onConfirm: function () { applyImported(source); }
        });
        return;
      }
      applyImported(source);
    };
    reader.onerror = function () { toast('Не удалось прочитать файл'); };
    reader.readAsText(file, 'utf-8');
  }

  document.getElementById('exportBtn').addEventListener('click', exportAnswers);
  var importFile = document.getElementById('importFile');
  document.getElementById('importBtn').addEventListener('click', function () {
    importFile.value = '';
    importFile.click();
  });
  importFile.addEventListener('change', function () {
    var file = importFile.files && importFile.files[0];
    if (file) readImport(file);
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

  /* ---------- запуск ---------- */
  renderQuestions();
  renderSheet();
  updateProgress();
};
