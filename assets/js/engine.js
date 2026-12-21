/* ============================================================
   blank — расчётное ядро
   ------------------------------------------------------------
   Чистый модуль: нет DOM, window обязателен только для экспорта.
   Вход: задачи варианта + ответы ученика + профиль года.
   Выход: первичный и тестовый балл, статусы по заданиям.

   Логика перенесена из ct/core/engine.js (v1) и сверена
   с эталонами ct/core/tests.json — node tools/test-engine.js.
   ============================================================ */

(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CTEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* Нормализация краткого ответа: регистр, пробелы, запятые, ё/е. */
  function normalize(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[,;]/g, '')
      .replace(/ё/g, 'е');
  }

  function toSet(list) {
    var set = {};
    for (var i = 0; i < list.length; i++) set[list[i]] = true;
    return set;
  }

  /* Оценка задания части А: 0/max; для multi — возможен 1 балл за одну ошибку. */
  function scoreA(chosen, correct, rule) {
    if (!correct || !correct.length) return 0;
    var correctSet = toSet(correct);
    var selectedSet = {};
    var selectedCount = 0;
    for (var i = 0; i < chosen.length; i++) {
      if (!selectedSet[chosen[i]]) {
        selectedSet[chosen[i]] = true;
        selectedCount++;
      }
    }
    /* Пустой выбор — это «без ответа», даже если у задания допускается
       частичный балл за одну ошибку/пропуск. */
    if (selectedCount === 0) return 0;
    var hits = 0;
    var errors = 0;
    for (var key in selectedSet) {
      if (correctSet[key]) hits++;
      else errors++;
    }
    var missing = correct.length - hits;
    var exact = selectedCount === correct.length && errors === 0;

    if (rule.max === 1) return exact ? 1 : 0;
    if (exact) return rule.max;
    if (rule.partial && errors + missing === 1) return 1;
    return 0;
  }

  /* Оценка задания части В: 0/2; у частичных заданий — 1 за одну ошибку. */
  function scoreB(value, correct, partialAllowed) {
    if (!correct) return 0;
    var given = normalize(value);
    if (given === '') return 0;
    var variants = String(correct).split('|');
    var near = false;
    for (var v = 0; v < variants.length; v++) {
      var expected = normalize(variants[v]);
      if (given === expected) return 2;
      if (partialAllowed && given.length === expected.length) {
        var diff = 0;
        for (var i = 0; i < expected.length; i++) {
          if (given.charAt(i) !== expected.charAt(i)) diff++;
        }
        if (diff === 1) near = true;
      }
    }
    return near ? 1 : 0;
  }

  function getProfile(scoring, subject, year) {
    var bySubject = scoring && (scoring.profiles || scoring)[subject];
    return (bySubject && bySubject[year]) || null;
  }

  /* ---------- усреднённая модель для ЦТ до 2019 ---------- */
  function approxWeight(j, k) {
    var p = 0.9 - 0.75 * (j - 1) / (k - 1);
    return Math.min(0.9, Math.max(0.1, 1 - p));
  }

  function approxMultiCredit(chosen, correct) {
    var correctSet = toSet(correct || []);
    var selected = toSet(chosen || []);
    var extra = 0;
    var missing = 0;
    for (var key in selected) if (!correctSet[key]) extra++;
    for (var ck in correctSet) if (!selected[ck]) missing++;
    if (extra === 0 && missing === 0) return 1;
    if (extra + missing === 1) return 0.2;
    return 0;
  }

  function countStatuses(perTask) {
    var out = { correct: 0, partial: 0, wrong: 0 };
    for (var i = 0; i < perTask.length; i++) {
      if (perTask[i].status === 'correct') out.correct++;
      else if (perTask[i].status === 'partial') out.partial++;
      else if (perTask[i].status === 'wrong') out.wrong++;
    }
    return out;
  }

  function gradeApprox(profile, tasks, answers) {
    var k = profile.structure.partA + profile.structure.partB;
    var raw = 0;
    var total = 0;
    var unknown = 0;
    var uncertain = 0;
    var perTask = [];

    for (var i = 0; i < tasks.length; i++) {
      var task = tasks[i];
      var part = task.part;
      var num = task.num;
      if (!task.answer) {
        unknown++;
        perTask.push({ index: i, status: 'unknown', points: 0, max: 0 });
        continue;
      }
      if (task.answerUncertain) uncertain++;
      var w = approxWeight(i + 1, k);
      total += w;
      var credit = 0;
      if (part === 'A') {
        var correct = (task.answer.match(/[1-5]/g) || []).map(Number);
        var chosen = (answers.a && answers.a[i]) || [];
        if (correct.length > 1) {
          credit = approxMultiCredit(chosen, correct);
          if (!profile.approx.aPartial) credit = credit >= 1 ? 1 : 0;
        } else {
          credit = chosen.length === 1 && chosen[0] === correct[0] ? 1 : 0;
        }
      } else {
        var given = normalize(answers.b && answers.b[i]);
        var variants = String(task.answer).split('|');
        var exact = false;
        var near = false;
        for (var vi = 0; vi < variants.length; vi++) {
          var expected = normalize(variants[vi]);
          if (!expected || given === '') continue;
          if (given === expected) {
            exact = true;
            break;
          }
          if (profile.approx.bPartial.indexOf(num) !== -1 &&
              given.length === expected.length) {
            var diff = 0;
            for (var z = 0; z < expected.length; z++) {
              if (given.charAt(z) !== expected.charAt(z)) diff++;
            }
            if (diff === 1) near = true;
          }
        }
        if (exact) credit = 1;
        else if (near) credit = 0.2;
      }
      raw += w * credit;
      perTask.push({
        index: i,
        status: credit >= 1 ? 'correct' : (credit > 0 ? 'partial' : 'wrong'),
        points: Math.round(credit * 100) / 100,
        max: 1,
      });
    }

    var percent = total ? (raw / total) * 100 : 0;
    var test = profile.table[Math.max(0, Math.min(100, Math.round(percent)))];
    var counts = countStatuses(perTask);

    return {
      profileFound: true,
      approximate: true,
      primary: Math.round(raw * 100) / 100,
      percent: percent,
      test: test,
      maxKnown: Math.round(total * 100) / 100,
      maxPrimary: Math.round(total * 100) / 100,
      unknown: unknown,
      uncertain: uncertain,
      correct: counts.correct,
      partial: counts.partial,
      wrong: counts.wrong,
      perTask: perTask,
    };
  }

  /* ---------- официальная схема (2019+) ---------- */
  function gradeOfficial(profile, tasks, answers) {
    var primary = 0;
    var maxKnown = 0;
    var unknown = 0;
    var uncertain = 0;
    var perTask = [];

    for (var i = 0; i < tasks.length; i++) {
      var task = tasks[i];
      if (!task.answer) {
        unknown++;
        perTask.push({ index: i, status: 'unknown', points: 0, max: 0 });
        continue;
      }
      if (task.answerUncertain) uncertain++;
      var maxTask = task.part === 'A' ? profile.partA.max : 2;
      maxKnown += maxTask;
      var points = 0;

      if (task.part === 'A') {
        var correct = (task.answer.match(/[1-5]/g) || []).map(Number);
        var partialTasks = profile.partA.partialTasks;
        var partial = profile.partA.partial &&
          (!partialTasks || partialTasks.indexOf(task.num) !== -1);
        points = scoreA((answers.a && answers.a[i]) || [], correct, { max: maxTask, partial: partial });
      } else {
        var partialB = profile.partB.partial.indexOf(task.num) !== -1;
        points = scoreB(answers.b && answers.b[i], task.answer, partialB);
      }

      primary += points;
      perTask.push({
        index: i,
        status: points === maxTask ? 'correct' : (points > 0 ? 'partial' : 'wrong'),
        points: points,
        max: maxTask,
      });
    }

    var testValue = 0;
    if (maxKnown > 0) {
      var scaled = profile.maxPrimary * (primary / maxKnown);
      testValue = profile.table[Math.round(scaled)];
    }

    var counts = countStatuses(perTask);

    return {
      profileFound: true,
      approximate: !!profile.approximate,
      primary: primary,
      percent: maxKnown ? (primary / maxKnown) * 100 : 0,
      test: testValue,
      maxKnown: maxKnown,
      maxPrimary: profile.maxPrimary,
      unknown: unknown,
      uncertain: uncertain,
      correct: counts.correct,
      partial: counts.partial,
      wrong: counts.wrong,
      perTask: perTask,
    };
  }

  /* Расчёт по готовому профилю (без поиска по scoring). */
  function scoreWithProfile(profile, tasks, answers) {
    if (!profile) return { profileFound: false };
    /* Старые приблизительные профили ЦТ задают только веса заданий
       (approx); приблизительные профили по новой схеме считаются как
       официальные, но помечаются approximate. */
    if (profile.approximate && profile.approx) return gradeApprox(profile, tasks, answers);
    return gradeOfficial(profile, tasks, answers);
  }

  /* Главная функция: проверка варианта по scoring.json. */
  function scoreVariant(params) {
    var profile = getProfile(params.scoring, params.subject, params.year);
    return scoreWithProfile(profile, params.tasks || [], params.answers || { a: [], b: [] });
  }

  /* Пересчёт «первичный → тестовый» по таблице года. */
  function convertPrimary(scoring, subject, year, primary) {
    var profile = getProfile(scoring, subject, year);
    if (!profile) return null;
    var value = Math.max(0, Math.min(profile.table.length - 1, primary));
    return profile.table[value];
  }

  return {
    normalize: normalize,
    scoreA: scoreA,
    scoreB: scoreB,
    getProfile: getProfile,
    approxWeight: approxWeight,
    scoreWithProfile: scoreWithProfile,
    scoreVariant: scoreVariant,
    checkVariant: scoreVariant,
    convertPrimary: convertPrimary,
  };
});
