/* ============================================================
   blank — данные, структура бланка и расчёт баллов
   ------------------------------------------------------------
   Профили года и таблицы перевода — assets/data/scoring.js,
   ключи ответов — assets/data/keys.js (генерируются из ct/core).
   Тексты заданий на сайт не переносятся: бланк заполняется по
   официальному сборнику, сайт проверяет ответы и считает балл.
   ============================================================ */

(function () {
  'use strict';

  var SCORING = window.BLANK_SCORING || { meta: { years: [] }, profiles: {} };
  var KEYS = window.BLANK_KEYS || {};
  var CONTENT = {
    physics: window.BLANK_PHYSICS || {},
    russian: window.BLANK_RUSSIAN || {},
    math: window.BLANK_MATH || {}
  };

  var FORMATS = {
    ct: {
      id: 'ct',
      label: 'ЦТ',
      full: 'Централизованное тестирование'
    },
    ce: {
      id: 'ce',
      label: 'ЦЭ',
      full: 'Централизованный экзамен'
    }
  };

  var SUBJECTS = [
    {
      id: 'russian',
      code: 'РУС',
      index: '01',
      name: 'Русский язык',
      short: 'Русский',
      desc: 'Орфография, пунктуация, лексика и культура речи.',
      parts: { a: 18, b: 22 },
      status: 'ready'
    },
    {
      id: 'math',
      code: 'МАТ',
      index: '02',
      name: 'Математика',
      short: 'Математика',
      desc: 'Числа и вычисления, уравнения и неравенства, функции, геометрия.',
      parts: { a: 10, b: 20 },
      status: 'ready'
    },
    {
      id: 'physics',
      code: 'ФИЗ',
      index: '03',
      name: 'Физика',
      short: 'Физика',
      desc: 'Механика, молекулярная физика и термодинамика, электричество, оптика.',
      parts: { a: 10, b: 20 },
      status: 'ready'
    }
  ];

  /* Предметы, которых пока нет в каталоге. */
  var SOON = [
    {
      id: 'biology',
      code: 'БИО',
      index: '04',
      name: 'Биология',
      desc: 'Ботаника, зоология, анатомия человека, общая биология.',
      parts: { a: 18, b: 12 }
    },
    {
      id: 'history',
      code: 'ИСТ',
      index: '05',
      name: 'История',
      desc: 'История Беларуси и всемирная история в датах и событиях.',
      parts: { a: 18, b: 12 }
    },
    {
      id: 'english',
      code: 'АНГ',
      index: '06',
      name: 'Английский язык',
      desc: 'Лексика, грамматика и понимание прочитанного.',
      parts: { a: 18, b: 12 }
    }
  ];

  var DEFAULT_VARIANTS = [1, 2, 3, 4];
  var KEY_STATUS_LABEL = {
    ready: 'Ключи проверены',
    draft: 'Черновые ключи',
    incomplete: 'Ключи неполные',
    missing: 'Нет ключей'
  };

  function getSubject(id) {
    for (var i = 0; i < SUBJECTS.length; i++) {
      if (SUBJECTS[i].id === id) return SUBJECTS[i];
    }
    return null;
  }

  function getFormat(id) {
    return FORMATS[id] || null;
  }

  function profilesFor(subjectId) {
    return (SCORING.profiles && SCORING.profiles[subjectId]) || {};
  }

  function profile(subjectId, year) {
    return profilesFor(subjectId)[String(year)] || null;
  }

  function profileSupports(prof, formatId) {
    if (!prof) return false;
    var exam = prof.exam || 'ЦТ';
    return formatId === 'ce' ? exam.indexOf('ЦЭ') !== -1 : exam.indexOf('ЦТ') !== -1;
  }

  function yearsFor(subjectId, formatId) {
    var all = profilesFor(subjectId);
    var out = [];
    for (var year in all) {
      if (!Object.prototype.hasOwnProperty.call(all, year)) continue;
      if (profileSupports(all[year], formatId)) out.push(Number(year));
    }
    var contentYears = yearsWithContent(subjectId, formatId);
    if (contentYears.length) {
      out = out.filter(function (year) { return contentYears.indexOf(year) !== -1; });
    }
    return out.sort(function (a, b) { return b - a; });
  }

  function yearsWithContent(subjectId, formatId) {
    var byYear = CONTENT[subjectId];
    if (!byYear) return [];
    return Object.keys(byYear).filter(function (year) {
      return byYear[year][formatId];
    }).map(Number);
  }

  function contentFor(subjectId, formatId, year, variant) {
    var byYear = CONTENT[subjectId];
    var byFormat = byYear && byYear[String(year)];
    var byVariant = byFormat && byFormat[formatId];
    return (byVariant && byVariant[String(variant)]) || null;
  }

  /* Структура бланка берётся из профиля конкретного года. */
  function structure(subjectId, year) {
    var prof = profile(subjectId, year);
    if (prof && prof.structure) {
      return {
        a: prof.structure.partA,
        b: prof.structure.partB,
        options: prof.structure.options || 5,
        approximate: !!prof.approximate
      };
    }
    var subject = getSubject(subjectId);
    var parts = subject ? subject.parts : { a: 18, b: 12 };
    return { a: parts.a, b: parts.b, options: 5, approximate: false };
  }

  function totalTasks(subjectId, year) {
    var s = structure(subjectId, year);
    return s.a + s.b;
  }

  /* Структура бланка: задания без текстов, только номера и часть. */
  function buildQuestions(subjectId, year, formatId, variant) {
    var s = structure(subjectId, year);
    var list = [];
    var i;
    var opts = [];
    for (i = 1; i <= s.options; i++) opts.push(i);

    var content = contentFor(subjectId, formatId, year, variant);
    var media = {};
    if (content) {
      content.forEach(function (task) {
        media[task.part + task.n] = task;
      });
    }

    for (i = 1; i <= s.a; i++) {
      list.push({ id: 'a' + i, part: 'A', n: i, options: opts.slice(), media: media['A' + i] || null });
    }
    for (i = 1; i <= s.b; i++) {
      list.push({ id: 'b' + i, part: 'B', n: i, media: media['B' + i] || null });
    }
    return list;
  }

  /* ---------- ключи ответов ---------- */

  function keysFor(subjectId, formatId, year, variant) {
    var bySubject = KEYS[subjectId];
    var byFormat = bySubject && bySubject[formatId];
    var byYear = byFormat && byFormat[String(year)];
    var entry = (byYear && byYear[String(variant)]) || null;
    if (entry) return entry;

    // Для физики 2023+ ключи могут быть записаны под ЦЭ, а вариант открыт как ЦТ:
    // схема и таблица у этих экзаменов совпадают.
    if (contentFor(subjectId, formatId, year, variant)) {
      var other = formatId === 'ce' ? 'ct' : 'ce';
      var otherFormat = bySubject && bySubject[other];
      var otherYear = otherFormat && otherFormat[String(year)];
      return (otherYear && otherYear[String(variant)]) || null;
    }
    return null;
  }

  function variantStatus(subjectId, formatId, year, variant) {
    var keys = keysFor(subjectId, formatId, year, variant);
    return keys ? keys.status : 'missing';
  }

  function variantsFor(subjectId, formatId, year) {
    var content = CONTENT[subjectId];
    var byFormat = content && content[String(year)] && content[String(year)][formatId];
    if (byFormat) {
      return Object.keys(byFormat).map(Number).sort(function (a, b) { return a - b; });
    }

    var bySubject = KEYS[subjectId];
    var keysFormat = bySubject && bySubject[formatId];
    var byYear = keysFormat && keysFormat[String(year)];
    var list = [];
    if (byYear) {
      for (var num in byYear) {
        if (Object.prototype.hasOwnProperty.call(byYear, num)) list.push(Number(num));
      }
    }
    if (!list.length) return DEFAULT_VARIANTS.slice();
    return list.sort(function (a, b) { return a - b; });
  }

  /* Стартовая подстановка: самый свежий вариант с лучшими ключами. */
  var STATUS_WEIGHT = { ready: 3, draft: 2, incomplete: 1, missing: 0 };

  function statusWeight(status) {
    return STATUS_WEIGHT[status] || 0;
  }

  function bestPick(subjectId) {
    var content = CONTENT[subjectId];
    if (content) {
      var contentYears = Object.keys(content).map(Number).sort(function (a, b) { return b - a; });
      for (var i = 0; i < contentYears.length; i++) {
        var year = contentYears[i];
        var byFormat = content[String(year)];
        var formats = ['ct', 'ce'];
        for (var j = 0; j < formats.length; j++) {
          var variants = byFormat[formats[j]];
          if (variants) {
            var numbers = Object.keys(variants).map(Number).sort(function (a, b) { return a - b; });
            return { format: formats[j], year: year, variant: numbers[0], weight: 3 };
          }
        }
      }
    }

    var best = null;
    var bySubject = KEYS[subjectId] || {};

    ['ct', 'ce'].forEach(function (fmt) {
      var byFormat = bySubject[fmt] || {};
      Object.keys(byFormat).forEach(function (year) {
        var byYear = byFormat[year] || {};
        Object.keys(byYear).forEach(function (num) {
          var weight = STATUS_WEIGHT[byYear[num].status] || 0;
          var yearNum = Number(year);
          if (!best || weight > best.weight ||
              (weight === best.weight && yearNum > best.year)) {
            best = { format: fmt, year: yearNum, variant: Number(num), weight: weight };
          }
        });
      });
    });

    if (best) return best;

    var years = yearsFor(subjectId, 'ct');
    return { format: 'ct', year: years[0] || 2026, variant: 1, weight: 0 };
  }

  /* ---------- расчёт ---------- */

  function formatNumber(value) {
    if (typeof value !== 'number' || !isFinite(value)) return null;
    var rounded = Math.round(value * 100) / 100;
    return String(rounded).replace('.', ',');
  }

  function plural(n, one, few, many) {
    var mod10 = n % 10;
    var mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function taskCount(n) {
    return n + ' ' + plural(n, 'задание', 'задания', 'заданий');
  }

  function calculateScore(payload) {
    var Engine = window.CTEngine;
    if (!Engine) return { available: false, reason: 'engine' };

    var prof = profile(payload.subject, payload.year);
    if (!prof) return { available: false, reason: 'profile' };
    if (!profileSupports(prof, payload.format)) return { available: false, reason: 'format' };

    var keys = keysFor(payload.subject, payload.format, payload.year, payload.variant);
    if (!keys) return { available: false, reason: 'keys' };
    if (keys.status === 'incomplete') {
      return {
        available: false,
        reason: 'incomplete',
        missing: keys.missing,
        uncertain: keys.uncertain
      };
    }

    var questions = buildQuestions(payload.subject, payload.year);
    var tasks = [];
    var answersA = new Array(questions.length);
    var answersB = new Array(questions.length);

    questions.forEach(function (q, i) {
      var key = keys.tasks[i] || { n: q.n, p: q.part, a: '', u: false };
      tasks.push({
        num: q.n,
        part: q.part,
        answer: key.a,
        answerUncertain: !!key.u
      });
      /* Ядро индексирует оба массива номером задания в варианте,
         поэтому длины совпадают с числом заданий: пустые места — заглушки. */
      if (q.part === 'A') {
        answersA[i] = ((payload.answers.a || {})[q.id] || []).map(Number);
        answersB[i] = '';
      } else {
        answersA[i] = [];
        answersB[i] = (payload.answers.b || {})[q.id] || '';
      }
    });

    var result = Engine.scoreWithProfile(prof, tasks, { a: answersA, b: answersB });
    if (!result || !result.profileFound) return { available: false, reason: 'profile' };

    var rows = questions.map(function (q, i) {
      var task = tasks[i];
      var per = result.perTask[i] || { status: 'unknown', points: 0, max: 0 };
      var given = q.part === 'A'
        ? (((payload.answers.a || {})[q.id] || []).join(', '))
        : String((payload.answers.b || {})[q.id] || '').trim();
      return {
        label: (q.part === 'A' ? 'А' : 'В') + q.n,
        part: q.part,
        n: q.n,
        given: given,
        correct: task.answer,
        uncertain: !!task.answerUncertain,
        points: per.points,
        max: per.max,
        status: per.status
      };
    });

    return {
      available: true,
      status: keys.status,
      approximate: !!result.approximate,
      primary: result.primary,
      primaryLabel: formatNumber(result.primary),
      maxPrimary: result.maxPrimary,
      maxPrimaryLabel: formatNumber(result.maxPrimary),
      test: result.test,
      percent: result.percent,
      correct: result.correct,
      partial: result.partial,
      wrong: result.wrong,
      unknown: result.unknown,
      uncertain: result.uncertain,
      rows: rows,
      profile: {
        id: String(payload.year),
        label: prof.label,
        exam: prof.exam,
        sources: prof.sources || []
      }
    };
  }

  /* ---------- вспомогательное ---------- */

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatTime(seconds) {
    var s = Math.max(0, Math.floor(seconds));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    if (h > 0) return h + ':' + pad2(m) + ':' + pad2(sec);
    return pad2(m) + ':' + pad2(sec);
  }

  function variantLabel(v) {
    return 'Вариант ' + v;
  }

  function param(name) {
    try {
      return new URLSearchParams(window.location.search).get(name);
    } catch (e) {
      return null;
    }
  }

  /* ---------- хранилище ---------- */
  var PREFIX = 'blank:v1:';

  function answersKey(params) {
    return PREFIX + 'answers:' + params.subject + ':' + params.format + ':' + params.year + ':' + params.variant;
  }

  function timerKey(params) {
    return PREFIX + 'timer:' + params.subject + ':' + params.format + ':' + params.year + ':' + params.variant;
  }

  function readJSON(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* приватный режим — просто не сохраняем */ }
  }

  function readAnswers(params) {
    var data = readJSON(answersKey(params), { a: {}, b: {} });
    if (!data || typeof data !== 'object') return { a: {}, b: {} };
    if (!data.a || typeof data.a !== 'object') data.a = {};
    if (!data.b || typeof data.b !== 'object') data.b = {};
    return data;
  }

  function writeAnswers(params, data) {
    writeJSON(answersKey(params), data);
  }

  function clearAnswers(params) {
    try {
      window.localStorage.removeItem(answersKey(params));
      window.localStorage.removeItem(timerKey(params));
    } catch (e) { /* noop */ }
  }

  function readTimer(params) {
    var started = readJSON(timerKey(params), null);
    return typeof started === 'number' ? started : null;
  }

  function writeTimer(params, startedAt) {
    writeJSON(timerKey(params), startedAt);
  }

  function clearTimer(params) {
    try {
      window.localStorage.removeItem(timerKey(params));
    } catch (e) { /* noop */ }
  }

  window.BLANK = {
    FORMATS: FORMATS,
    SUBJECTS: SUBJECTS,
    SOON: SOON,
    VARIANTS: DEFAULT_VARIANTS,
    getSubject: getSubject,
    getFormat: getFormat,
    profile: profile,
    profileSupports: profileSupports,
    yearsFor: yearsFor,
    structure: structure,
    totalTasks: totalTasks,
    buildQuestions: buildQuestions,
    keysFor: keysFor,
    contentFor: contentFor,
    variantStatus: variantStatus,
    statusWeight: statusWeight,
    variantsFor: variantsFor,
    bestPick: bestPick,
    KEY_STATUS_LABEL: KEY_STATUS_LABEL,
    variantLabel: variantLabel,
    formatTime: formatTime,
    formatNumber: formatNumber,
    plural: plural,
    taskCount: taskCount,
    param: param,
    readAnswers: readAnswers,
    writeAnswers: writeAnswers,
    clearAnswers: clearAnswers,
    readTimer: readTimer,
    writeTimer: writeTimer,
    clearTimer: clearTimer,
    answersKey: answersKey,
    calculateScore: calculateScore
  };
})();
