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
  var REGISTRY = window.BLANK_SUBJECTS || { subjects: [] };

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
    },
    rt: {
      id: 'rt',
      label: 'РТ',
      full: 'Репетиционное тестирование',
      stages: true
    }
  };

  /* Список предметов — из content/subjects.json (assets/data/subjects.js). */
  var SUBJECTS = (REGISTRY.subjects || []).slice();
  var SOON = SUBJECTS.filter(function (subject) {
    return subject.status !== 'ready';
  });

  /* Данные предмета разбиты на две части:
     assets/data/<id>.js — индекс: годы, варианты, структура и ключи;
     assets/data/<id>-<формат>-<год>-<вариант>.js — задания одного варианта.
     Страница предмета грузит только индекс, бланк — ещё и выбранный
     вариант, поэтому первый заход стоит десятки килобайт вместо 2 МБ. */
  function contentRoot(subjectId) {
    var key = 'BLANK_' + String(subjectId || '').toUpperCase();
    return window[key] || null;
  }

  function indexRoot(subjectId) {
    var key = 'BLANK_' + String(subjectId || '').toUpperCase() + '_INDEX';
    return window[key] || null;
  }

  function contentIndex(subjectId) {
    var index = indexRoot(subjectId);
    return (index && index.years) || null;
  }

  function rtIndex(subjectId) {
    var index = indexRoot(subjectId);
    return (index && index.rt) || null;
  }

  function isStageFormat(formatId) {
    return formatId === 'rt';
  }

  function yearOrder(year) {
    var match = String(year == null ? '' : year).match(/\d{4}/);
    return match ? Number(match[0]) : 0;
  }

  function sortYears(list) {
    return list.slice().sort(function (a, b) {
      var byYear = yearOrder(b) - yearOrder(a);
      if (byYear) return byYear;
      return String(b).localeCompare(String(a));
    });
  }

  function stageNumber(stage) {
    var value = Number(stage);
    return isFinite(value) && value > 0 ? value : null;
  }

  function stageLabel(stage) {
    var roman = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
    var value = stageNumber(stage);
    return (value && roman[value]) ? roman[value] : String(stage == null ? '' : stage);
  }

  function stageTitle(stage) {
    var value = stageNumber(stage);
    return value ? 'Этап ' + stageLabel(value) : '';
  }

  function variantKey(subjectId, formatId, year, variant, stage) {
    if (isStageFormat(formatId)) {
      return subjectId + '|rt|' + year + '|' + stage + '|' + variant;
    }
    return subjectId + '|' + formatId + '|' + year + '|' + variant;
  }

  function variantContent(subjectId, formatId, year, variant, stage) {
    var store = window.BLANK_VARIANTS;
    return (store && store[variantKey(subjectId, formatId, year, variant, stage)]) || null;
  }

  var DEFAULT_VARIANTS = [1, 2, 3, 4];
  var KEY_STATUS_LABEL = {
    ready: 'Ответы проверены',
    draft: 'Черновые ответы',
    incomplete: 'Ответы неполные',
    missing: 'Нет ответов'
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

  function hasRtProfiles(subjectId) {
    var all = profilesFor(subjectId);
    for (var key in all) {
      if (Object.prototype.hasOwnProperty.call(all, key) && key.indexOf('rt:') === 0) return true;
    }
    return false;
  }

  /* Форматы, доступные предмету: явный список из реестра, иначе то, что
     реально есть в контенте (РТ — только если для него есть данные). */
  function formatsFor(subjectId) {
    var subject = getSubject(subjectId);
    if (subject && Array.isArray(subject.formats) && subject.formats.length) {
      return subject.formats.filter(function (id) { return !!FORMATS[id]; });
    }
    var out = [];
    ['ct', 'ce'].forEach(function (fmt) {
      if (yearsWithContent(subjectId, fmt).length) out.push(fmt);
    });
    if (yearsWithContent(subjectId, 'rt').length || hasRtProfiles(subjectId)) out.push('rt');
    return out.length ? out : ['ct'];
  }

  function profile(subjectId, year, formatId, stage, variant) {
    var all = profilesFor(subjectId);
    if (formatId === 'rt') {
      var baseRt = all['rt:' + String(year)] || null;
      if (!baseRt) return null;
      var rtProfile = baseRt;
      var override = baseRt.byStage && baseRt.byStage[String(stage)];
      if (override) {
        rtProfile = {};
        for (var rtKey in baseRt) {
          if (Object.prototype.hasOwnProperty.call(baseRt, rtKey)) rtProfile[rtKey] = baseRt[rtKey];
        }
        for (var rtOwn in override) {
          if (Object.prototype.hasOwnProperty.call(override, rtOwn)) rtProfile[rtOwn] = override[rtOwn];
        }
      }
      var variantOverride = rtProfile.byVariant && rtProfile.byVariant[String(variant)];
      if (variantOverride) {
        var byVariant = {};
        for (var varKey in rtProfile) {
          if (Object.prototype.hasOwnProperty.call(rtProfile, varKey)) byVariant[varKey] = rtProfile[varKey];
        }
        for (var varOwn in variantOverride) {
          if (Object.prototype.hasOwnProperty.call(variantOverride, varOwn)) byVariant[varOwn] = variantOverride[varOwn];
        }
        rtProfile = byVariant;
      }
      return rtProfile;
    }
    var base = all[String(year)] || null;
    if (!base || !formatId) return base;
    /* У химии схемы ЦТ и ЦЭ отличаются: какое задание части В даёт
       частичный балл. byFormat переопределяет только эти поля. */
    var fmtOverride = base.byFormat && base.byFormat[formatId];
    if (!fmtOverride) return base;
    var merged = {};
    for (var key in base) {
      if (Object.prototype.hasOwnProperty.call(base, key)) merged[key] = base[key];
    }
    for (var own in fmtOverride) {
      if (Object.prototype.hasOwnProperty.call(fmtOverride, own)) merged[own] = fmtOverride[own];
    }
    return merged;
  }

  function profileSupports(prof, formatId) {
    if (!prof) return false;
    var exam = prof.exam || 'ЦТ';
    if (formatId === 'rt') return exam.indexOf('РТ') !== -1;
    return formatId === 'ce' ? exam.indexOf('ЦЭ') !== -1 : exam.indexOf('ЦТ') !== -1;
  }

  /* Годы: если для предмета есть контент — берём годы из контента,
     иначе — годы из профилей расчёта. Профиль нужен только для балла,
     поэтому контент без профиля (новый предмет) всё равно доступен. */
  function yearsFor(subjectId, formatId) {
    if (formatId === 'rt') {
      var rtYears = yearsWithContent(subjectId, 'rt');
      if (rtYears.length) return sortYears(rtYears);
      var rtProfiles = profilesFor(subjectId);
      var profileYears = {};
      for (var rtKey in rtProfiles) {
        if (rtKey.indexOf('rt:') === 0) profileYears[rtKey.slice(3)] = true;
      }
      return sortYears(Object.keys(profileYears));
    }
    var contentYears = yearsWithContent(subjectId, formatId);
    if (contentYears.length) {
      return contentYears.sort(function (a, b) { return b - a; });
    }
    var all = profilesFor(subjectId);
    var out = [];
    for (var year in all) {
      if (!Object.prototype.hasOwnProperty.call(all, year)) continue;
      if (profileSupports(all[year], formatId)) out.push(Number(year));
    }
    return out.sort(function (a, b) { return b - a; });
  }

  function yearsWithContent(subjectId, formatId) {
    if (formatId === 'rt') {
      var rt = rtIndex(subjectId);
      return rt ? Object.keys(rt) : [];
    }
    var byYear = contentIndex(subjectId) || contentRoot(subjectId);
    if (!byYear) return [];
    return Object.keys(byYear).filter(function (year) {
      return byYear[year] && byYear[year][formatId];
    }).map(Number);
  }

  function stagesFor(subjectId, formatId, year) {
    if (formatId !== 'rt') return [];
    var rt = rtIndex(subjectId);
    var stages = rt && rt[String(year)];
    if (stages) {
      return Object.keys(stages).map(Number).sort(function (a, b) { return a - b; });
    }
    var keysRt = KEYS[subjectId] && KEYS[subjectId].rt;
    var byYear = keysRt && keysRt[String(year)];
    if (byYear) {
      return Object.keys(byYear).map(Number).sort(function (a, b) { return a - b; });
    }
    var prof = profilesFor(subjectId)['rt:' + String(year)];
    if (prof && prof.byStage) {
      return Object.keys(prof.byStage).map(Number).sort(function (a, b) { return a - b; });
    }
    return [];
  }

  function hasContent(subjectId) {
    return yearsWithContent(subjectId, 'ct').length > 0 ||
      yearsWithContent(subjectId, 'ce').length > 0 ||
      yearsWithContent(subjectId, 'rt').length > 0;
  }

  function contentFor(subjectId, formatId, year, variant, stage) {
    var loaded = variantContent(subjectId, formatId, year, variant, stage);
    if (loaded) return loaded;

    if (formatId === 'rt') {
      return null;
    }

    // Совместимость со старым кэшем: там весь предмет лежал одним файлом.
    var byYear = contentRoot(subjectId);
    var byFormat = byYear && byYear[String(year)];
    var byVariant = byFormat && byFormat[formatId];
    return (byVariant && byVariant[String(variant)]) || null;
  }

  /* Структура варианта по самим заданиям: нужна для старых лет,
     где официальной таблицы перевода нет, а бланк должен совпадать
     с реальным вариантом. */
  function contentStructure(subjectId, formatId, year, variant, stage) {
    if (formatId === 'rt') {
      var rt = rtIndex(subjectId);
      var rtMeta = rt && rt[String(year)] && rt[String(year)][String(stage)] &&
        rt[String(year)][String(stage)][String(variant)];
      if (rtMeta && (rtMeta.a || rtMeta.b)) {
        return {
          a: Number(rtMeta.a) || 0,
          b: Number(rtMeta.b) || 0,
          options: Number(rtMeta.options) || 5
        };
      }
    } else {
      var byYear = contentIndex(subjectId);
      var byFormat = byYear && byYear[String(year)];
      var byVariant = byFormat && byFormat[formatId];
      var meta = byVariant && byVariant[String(variant)];
      if (meta && (meta.a || meta.b)) {
        return {
          a: Number(meta.a) || 0,
          b: Number(meta.b) || 0,
          options: Number(meta.options) || 5
        };
      }
    }

    var content = contentFor(subjectId, formatId, year, variant, stage);
    if (!content || !content.length) return null;

    var a = 0;
    var b = 0;
    var options = 0;
    content.forEach(function (task) {
      if (task.part === 'A') {
        a = Math.max(a, Number(task.n) || 0);
        if (task.options && task.options.length) {
          options = Math.max(options, task.options.length);
        }
      } else if (task.part === 'B') {
        b = Math.max(b, Number(task.n) || 0);
      }
    });
    if (!a && !b) return null;
    return { a: a, b: b, options: options };
  }

  /* Структура бланка: профиль года, затем задания варианта,
     затем запасной вариант из реестра предметов. */
  function structure(subjectId, year, formatId, variant, stage) {
    var prof = profile(subjectId, year, formatId, stage, variant);
    if (prof && prof.structure) {
      return {
        a: prof.structure.partA,
        b: prof.structure.partB,
        options: prof.structure.options || 5,
        approximate: !!prof.approximate
      };
    }

    var subject = getSubject(subjectId);
    var fallbackOptions = (subject && subject.options) || 5;
    var fromContent = contentStructure(subjectId, formatId, year, variant, stage);
    if (fromContent) {
      return {
        a: fromContent.a,
        b: fromContent.b,
        options: fromContent.options || fallbackOptions,
        approximate: false
      };
    }

    var parts = subject ? subject.parts : { a: 18, b: 22 };
    return {
      a: parts.a,
      b: parts.b,
      options: fallbackOptions,
      approximate: false
    };
  }

  function totalTasks(subjectId, year, formatId, variant, stage) {
    var s = structure(subjectId, year, formatId, variant, stage);
    return s.a + s.b;
  }

  /* Вариантов ответа в задании: у части заданий их 4, у части — 5
     (например, английский язык), поэтому число берётся из задания. */
  function optionNumbers(s, task) {
    var count = task && task.options && task.options.length
      ? task.options.length
      : s.options;
    var opts = [];
    for (var i = 1; i <= count; i++) opts.push(i);
    return opts;
  }

  /* Структура бланка: задания без текстов, только номера и часть. */
  function buildQuestions(subjectId, year, formatId, variant, stage) {
    var s = structure(subjectId, year, formatId, variant, stage);
    var list = [];
    var i;

    var content = contentFor(subjectId, formatId, year, variant, stage);
    var media = {};
    if (content) {
      content.forEach(function (task) {
        media[task.part + task.n] = task;
      });
    }

    for (i = 1; i <= s.a; i++) {
      list.push({
        id: 'a' + i, part: 'A', n: i,
        options: optionNumbers(s, media['A' + i]),
        media: media['A' + i] || null
      });
    }
    for (i = 1; i <= s.b; i++) {
      list.push({ id: 'b' + i, part: 'B', n: i, media: media['B' + i] || null });
    }
    return list;
  }

  /* ---------- ключи ответов ---------- */

  function keysFor(subjectId, formatId, year, variant, stage) {
    var bySubject = KEYS[subjectId];
    if (formatId === 'rt') {
      var rtFormat = bySubject && bySubject.rt;
      var rtYears = rtFormat && rtFormat[String(year)];
      var rtStages = rtYears && rtYears[String(stage)];
      return (rtStages && rtStages[String(variant)]) || null;
    }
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

  function variantStatus(subjectId, formatId, year, variant, stage) {
    var keys = keysFor(subjectId, formatId, year, variant, stage);
    return keys ? keys.status : 'missing';
  }

  function variantsFor(subjectId, formatId, year, stage) {
    if (formatId === 'rt') {
      var rt = rtIndex(subjectId);
      var rtStages = rt && rt[String(year)];
      var variants = rtStages && rtStages[String(stage)];
      if (variants) {
        return Object.keys(variants).map(Number).sort(function (a, b) { return a - b; });
      }
      var keysRt = KEYS[subjectId] && KEYS[subjectId].rt;
      var keysStages = keysRt && keysRt[String(year)];
      var keysVariants = keysStages && keysStages[String(stage)];
      if (keysVariants) {
        return Object.keys(keysVariants).map(Number).sort(function (a, b) { return a - b; });
      }
      return [];
    }
    var years = contentIndex(subjectId) || contentRoot(subjectId);
    var byFormat = years && years[String(year)] && years[String(year)][formatId];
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
    var content = contentIndex(subjectId) || contentRoot(subjectId);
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

    var formats = formatsFor(subjectId);
    var preferred = formats.indexOf('ct') !== -1 ? 'ct' : formats[0];
    var years = yearsFor(subjectId, preferred);
    return { format: preferred, year: years[0] || (preferred === 'rt' ? '2025/26' : 2026), variant: 1, weight: 0 };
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

  function referenceProfile2019(subjectId, formatId) {
    if (formatId !== 'ct') return null;
    var ref = profilesFor(subjectId)['2019'];
    if (!ref || ref.approximate || !profileSupports(ref, formatId)) return null;
    if (!Array.isArray(ref.table) || !ref.maxPrimary) return null;
    return ref;
  }

  function hasFallbackProfile(subjectId, formatId, year) {
    return formatId === 'ct' && Number(year) <= 2018 &&
      !!referenceProfile2019(subjectId, formatId);
  }

  /* Режим расчёта для года: official / approximate / fallback / null. */
  function scoringMode(subjectId, formatId, year, stage) {
    var prof = profile(subjectId, year, formatId, stage, 1);
    if (prof && profileSupports(prof, formatId)) {
      return prof.approximate ? 'approximate' : 'official';
    }
    if (hasFallbackProfile(subjectId, formatId, year)) return 'fallback';
    return null;
  }

  /* Простая общая приблизительная модель для лет без своего профиля:
     А — 1 балл, В — 2 балла, только точные ответы; шкала — таблица
     ЦТ 2019 по этому же предмету, масштабированная на максимум варианта. */
  function fallbackScore(Engine, tasks, answers, ref) {
    var primary = 0;
    var maxKnown = 0;
    var unknown = 0;
    var uncertain = 0;
    var correct = 0;
    var partial = 0;
    var wrong = 0;
    var perTask = [];
    for (var i = 0; i < tasks.length; i++) {
      var task = tasks[i];
      if (!task.answer) {
        unknown++;
        perTask.push({ index: i, status: 'unknown', points: 0, max: 0 });
        continue;
      }
      if (task.answerUncertain) uncertain++;
      var maxTask = task.part === 'A' ? 1 : 2;
      maxKnown += maxTask;
      var points = 0;
      if (task.part === 'A') {
        var digits = (task.answer.match(/[1-5]/g) || []).map(Number);
        points = Engine.scoreA((answers.a && answers.a[i]) || [], digits, { max: 1, partial: false });
      } else {
        points = Engine.scoreB(answers.b && answers.b[i], task.answer, false) ? 2 : 0;
      }
      primary += points;
      var status = points === maxTask ? 'correct' : (points > 0 ? 'partial' : 'wrong');
      if (status === 'correct') correct++;
      else if (status === 'partial') partial++;
      else wrong++;
      perTask.push({ index: i, status: status, points: points, max: maxTask });
    }
    var percent = maxKnown ? (primary / maxKnown) * 100 : 0;
    var refMax = Number(ref.maxPrimary) || 0;
    var index = maxKnown && refMax ? Math.round(refMax * (primary / maxKnown)) : 0;
    index = Math.max(0, Math.min(refMax, index));
    var testValue = Array.isArray(ref.table) ? ref.table[index] : null;
    if (typeof testValue !== 'number') testValue = 0;
    return {
      profileFound: true,
      approximate: true,
      model: 'fallback',
      primary: primary,
      percent: percent,
      test: testValue,
      maxKnown: maxKnown,
      maxPrimary: maxKnown,
      unknown: unknown,
      uncertain: uncertain,
      correct: correct,
      partial: partial,
      wrong: wrong,
      perTask: perTask
    };
  }

  function calculateScore(payload) {
    var Engine = window.CTEngine;
    if (!Engine) return { available: false, reason: 'engine' };

    var prof = profile(payload.subject, payload.year, payload.format, payload.stage, payload.variant);
    var fallback = false;
    var ref = null;
    if (!prof) {
      ref = referenceProfile2019(payload.subject, payload.format);
      if (payload.format === 'ct' && Number(payload.year) <= 2018 && ref) {
        fallback = true;
      } else {
        return { available: false, reason: 'profile' };
      }
    } else if (!profileSupports(prof, payload.format)) {
      return { available: false, reason: 'format' };
    }

    var keys = keysFor(payload.subject, payload.format, payload.year, payload.variant, payload.stage);
    if (!keys) return { available: false, reason: 'keys' };
    if (keys.status === 'incomplete') {
      return {
        available: false,
        reason: 'incomplete',
        missing: keys.missing,
        uncertain: keys.uncertain
      };
    }

    var questions = buildQuestions(payload.subject, payload.year, payload.format, payload.variant, payload.stage);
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

    var result = fallback
      ? fallbackScore(Engine, tasks, { a: answersA, b: answersB }, ref)
      : Engine.scoreWithProfile(prof, tasks, { a: answersA, b: answersB });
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

    var model = result.model || (result.approximate ? 'approx-profile' : 'official');
    var profileInfo = fallback ? {
      id: String(payload.year) + ':fallback',
      label: 'Ориентировочная модель',
      exam: 'ЦТ',
      sources: []
    } : {
      id: String(payload.year) +
        (payload.format === 'rt' && payload.stage ? ':' + payload.stage : '') +
        (payload.format === 'rt' && payload.variant ? ':в' + payload.variant : ''),
      label: prof.label,
      exam: prof.exam,
      sources: prof.sources || []
    };

    return {
      available: true,
      status: keys.status,
      approximate: !!result.approximate,
      model: model,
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
      profile: profileInfo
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
    if (params.format === 'rt') {
      return PREFIX + 'answers:' + params.subject + ':rt:' + params.year + ':' +
        params.stage + ':' + params.variant;
    }
    return PREFIX + 'answers:' + params.subject + ':' + params.format + ':' + params.year + ':' + params.variant;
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
    } catch (e) { /* noop */ }
  }

  /* Последний открытый вариант предмета: страница предмета открывается на
     нём, а не на «лучшем» по умолчанию. */
  var LAST_KEY = PREFIX + 'last:';

  function readLast(subjectId) {
    var data = readJSON(LAST_KEY + subjectId, null);
    if (!data || typeof data !== 'object') return null;
    if (!FORMATS[data.format]) return null;
    if (typeof data.variant !== 'number') return null;
    if (formatsFor(subjectId).indexOf(data.format) === -1) return null;
    if (data.format === 'rt') {
      if (typeof data.year !== 'string' && typeof data.year !== 'number') return null;
      if (!stageNumber(data.stage)) return null;
      return { format: 'rt', year: String(data.year), variant: data.variant, stage: Number(data.stage) };
    }
    if (typeof data.year !== 'number') return null;
    return { format: data.format, year: data.year, variant: data.variant };
  }

  function writeLast(subjectId, state) {
    var out = { format: state.format, year: state.year, variant: state.variant };
    if (state.format === 'rt') out.stage = state.stage;
    writeJSON(LAST_KEY + subjectId, out);
  }

  /* История попыток: последние результаты по предметам. Хранится отдельно
     от черновиков и нужна для прогресса и работы над ошибками. */
  var HISTORY_KEY = PREFIX + 'history';
  var HISTORY_LIMIT = 60;

  function normalizeAttempt(item) {
    if (!item || typeof item !== 'object') return null;
    if (typeof item.subject !== 'string' || !item.subject) return null;
    if (!FORMATS[item.format]) return null;
    if (item.format === 'rt') {
      if (typeof item.year !== 'string' && typeof item.year !== 'number') return null;
      if (!stageNumber(item.stage)) return null;
    } else if (typeof item.year !== 'number' || !isFinite(item.year)) return null;
    if (typeof item.variant !== 'number' || !isFinite(item.variant)) return null;
    if (typeof item.test !== 'number' || !isFinite(item.test)) return null;
    if (item.format === 'rt') {
      item.year = String(item.year);
      item.stage = Number(item.stage);
    }
    return item;
  }

  function readHistory() {
    var list = readJSON(HISTORY_KEY, []);
    if (!Array.isArray(list)) return [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = normalizeAttempt(list[i]);
      if (item) out.push(item);
    }
    return out;
  }

  function recordAttempt(attempt) {
    var entry = normalizeAttempt(attempt);
    if (!entry) return null;
    var copy = {};
    for (var key in entry) {
      if (Object.prototype.hasOwnProperty.call(entry, key)) copy[key] = entry[key];
    }
    copy.date = Number(copy.date) || Date.now();
    var list = readHistory();
    list.unshift(copy);
    if (list.length > HISTORY_LIMIT) list = list.slice(0, HISTORY_LIMIT);
    writeJSON(HISTORY_KEY, list);
    return copy;
  }

  function historyFor(subjectId) {
    return readHistory().filter(function (item) { return item.subject === subjectId; });
  }

  function progressFor(subjectId) {
    var list = historyFor(subjectId);
    if (!list.length) return null;
    var best = list[0];
    var seen = {};
    list.forEach(function (item) {
      if (item.test > best.test) best = item;
      seen[item.format + ':' + item.year + ':' + (item.stage || '') + ':' + item.variant] = true;
    });
    return {
      attempts: list.length,
      variants: Object.keys(seen).length,
      best: best,
      last: list[0]
    };
  }

  /* Статистика за несколько попыток: средний балл и части А/В.
     TODO: вернуть «Чаще всего ошибки», когда в истории появится
     идентификатор задания вместе с вариантом/годом/этапом или тема.
     Сейчас ошибки хранят только метку «А5», и группировка по ней
     смешивает разные варианты — блок убран из интерфейса. */
  function historyStats(subjectId) {
    var list = historyFor(subjectId);
    if (!list.length) return null;
    var out = {
      attempts: list.length,
      bestTest: null,
      avgTest: 0,
      lastTest: list[0].test,
      parts: {
        A: { total: 0, correct: 0, partial: 0, wrong: 0, unanswered: 0 },
        B: { total: 0, correct: 0, partial: 0, wrong: 0, unanswered: 0 }
      }
    };
    var sum = 0;
    var scored = 0;
    var fields = ['total', 'correct', 'partial', 'wrong', 'unanswered'];

    list.forEach(function (item) {
      if (typeof item.test === 'number' && isFinite(item.test)) {
        sum += item.test;
        scored++;
        if (out.bestTest === null || item.test > out.bestTest) out.bestTest = item.test;
      }
      ['A', 'B'].forEach(function (part) {
        var src = item.parts && item.parts[part];
        if (!src || typeof src !== 'object') return;
        fields.forEach(function (field) {
          if (typeof src[field] === 'number' && isFinite(src[field])) {
            out.parts[part][field] += src[field];
          }
        });
      });
    });

    out.avgTest = scored ? Math.round(sum / scored * 10) / 10 : 0;
    return out;
  }

  /* Одноразовая уборка: раньше таймер хранился по варианту. Ключи больше
     не нужны — удаляем, чтобы не занимали место. */
  function cleanupTimerKeys() {
    var removed = 0;
    try {
      var prefix = PREFIX + 'timer:';
      var keys = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var key = window.localStorage.key(i);
        if (key && key.indexOf(prefix) === 0) keys.push(key);
      }
      for (var j = 0; j < keys.length; j++) {
        window.localStorage.removeItem(keys[j]);
        removed++;
      }
    } catch (e) { /* приватный режим — нечего чистить */ }
    return removed;
  }

  /* ---------- загрузка данных предмета ---------- */

  var indexLoading = {};
  var variantLoading = {};

  function injectScript(src, onload, onerror) {
    var script = document.createElement('script');
    script.async = true;
    script.src = src;
    script.onload = function () {
      if (script.parentNode) script.parentNode.removeChild(script);
      onload();
    };
    script.onerror = function () {
      if (script.parentNode) script.parentNode.removeChild(script);
      onerror();
    };
    document.head.appendChild(script);
  }

  function flushIndex(id, error) {
    var callbacks = indexLoading[id] || [];
    delete indexLoading[id];
    callbacks.forEach(function (cb) { cb(error); });
  }

  function flushVariant(src, error) {
    var callbacks = variantLoading[src] || [];
    delete variantLoading[src];
    callbacks.forEach(function (cb) { cb(error); });
  }

  /* Индекс предмета: годы, варианты, структура и ключи. Он небольшой,
     поэтому его грузит и страница предмета, и бланк. */
  function loadIndex(subjectId, done) {
    var id = String(subjectId || '');
    if (!id || indexRoot(id) || contentRoot(id)) {
      done(null);
      return;
    }
    if (indexLoading[id]) {
      indexLoading[id].push(done);
      return;
    }
    indexLoading[id] = [done];
    injectScript('assets/data/' + id + '.js', function () {
      flushIndex(id, null);
    }, function () {
      flushIndex(id, new Error('Не удалось загрузить данные предмета'));
    });
  }

  /* Задания одного варианта: грузятся только при открытии бланка. */
  function loadVariant(subjectId, formatId, year, variant, stage, done) {
    if (typeof stage === 'function') {
      done = stage;
      stage = null;
    }
    var id = String(subjectId || '');
    if (!id || !formatId || !year || !variant ||
        (isStageFormat(formatId) && !stageNumber(stage)) ||
        contentRoot(id) ||
        variantContent(id, formatId, year, variant, stage)) {
      done(null);
      return;
    }
    var name;
    if (isStageFormat(formatId)) {
      var safeYear = String(year).replace(/[^0-9a-zA-Z]+/g, '-').replace(/^-+|-+$/g, '');
      name = id + '-rt-' + safeYear + '-' + stage + '-' + variant + '.js';
    } else {
      name = id + '-' + formatId + '-' + year + '-' + variant + '.js';
    }
    var src = 'assets/data/' + name;
    if (variantLoading[src]) {
      variantLoading[src].push(done);
      return;
    }
    variantLoading[src] = [done];
    injectScript(src, function () {
      flushVariant(src, null);
    }, function () {
      flushVariant(src, new Error('Не удалось загрузить вариант'));
    });
  }

  /* loadSubject(id, done) — только индекс (страница предмета).
     loadSubject(id, params, done) — индекс и выбранный вариант (бланк).
     Если вариант не существует, done(null): страница сама покажет 404. */
  function loadSubject(subjectId, params, done) {
    if (typeof params === 'function') {
      done = params;
      params = null;
    }
    if (typeof done !== 'function') done = function () {};

    loadIndex(subjectId, function (error) {
      if (error) {
        done(error);
        return;
      }
      if (!params) {
        done(null);
        return;
      }
      var formatId = params.format;
      var isRt = isStageFormat(formatId);
      var year = isRt ? String(params.year || '') : Number(params.year);
      var stage = isRt ? stageNumber(params.stage) : null;
      var variant = Number(params.variant);
      if (!formatId || !year || !variant ||
          (isRt && !stage) ||
          yearsFor(subjectId, formatId).indexOf(year) === -1 ||
          (isRt && stagesFor(subjectId, formatId, year).indexOf(stage) === -1) ||
          variantsFor(subjectId, formatId, year, stage).indexOf(variant) === -1) {
        done(null);
        return;
      }
      loadVariant(subjectId, formatId, year, variant, stage, done);
    });
  }

  window.BLANK = {
    FORMATS: FORMATS,
    SUBJECTS: SUBJECTS,
    SOON: SOON,
    REGISTRY: REGISTRY,
    VARIANTS: DEFAULT_VARIANTS,
    getSubject: getSubject,
    getFormat: getFormat,
    profile: profile,
    scoringMode: scoringMode,
    profileSupports: profileSupports,
    yearsFor: yearsFor,
    formatsFor: formatsFor,
    stagesFor: stagesFor,
    stageLabel: stageLabel,
    stageTitle: stageTitle,
    hasContent: hasContent,
    loadSubject: loadSubject,
    loadVariant: loadVariant,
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
    readLast: readLast,
    writeLast: writeLast,
    readHistory: readHistory,
    recordAttempt: recordAttempt,
    historyFor: historyFor,
    progressFor: progressFor,
    historyStats: historyStats,
    historyKey: function () { return HISTORY_KEY; },
    cleanupTimerKeys: cleanupTimerKeys,
    answersKey: answersKey,
    calculateScore: calculateScore
  };
})();
