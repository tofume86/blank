/* ============================================================
   blank — «Черчение»: шуточный факультатив-кульман
   ------------------------------------------------------------
   Внутри четыре предмета творческого испытания БНТУ:
   Рисунок, Композиция, Черчение и Живопись. У каждого —
   свои материалы, задания и набор инструментов. В каждом
   предмете три варианта с одной темой: цветок, яблоко, кирпич.
   Пока проверяется только «Черчение» (три проекции по аксонометрии);
   остальные предметы работают как чистый лист с нужными
   инструментами — оценивание и задания появятся позже.
   ============================================================ */

(function () {
  'use strict';

  var W = 1260;
  var H = 891;
  var MM = 3; /* 1 мм = 3 px: лист 420×297 мм */
  var GRID = 15; /* 5 мм */
  var FRAME = 15; /* рамка 5 мм */
  var TOL = 14; /* допуск сравнения штрихов, px */

  /* ============================================================
     БИЛЕТЫ «ЧЕРЧЕНИЯ»
     ============================================================ */

  function S(x1, y1, x2, y2) {
    return [x1, y1, x2, y2];
  }

  var TICKETS = [
    {
      id: 'flower',
      num: 1,
      name: 'Цветок',
      dims: '70 × 70 × 65 мм',
      w: 70, d: 70, h: 65,
      boxes: [
        { x: 30, y: 30, z: 0, w: 10, d: 10, h: 45 },
        { x: 5, y: 31, z: 15, w: 25, d: 8, h: 10 },
        { x: 40, y: 31, z: 25, w: 25, d: 8, h: 10 },
        { x: 25, y: 25, z: 45, w: 20, d: 20, h: 15 },
        { x: 0, y: 28, z: 50, w: 25, d: 14, h: 15 },
        { x: 45, y: 28, z: 50, w: 25, d: 14, h: 15 },
        { x: 28, y: 0, z: 50, w: 14, d: 25, h: 15 },
        { x: 28, y: 45, z: 50, w: 14, d: 25, h: 15 }
      ],
      views: {
        front: [
          S(0, 0, 25, 0), S(0, 0, 0, 15), S(25, 0, 25, 20),
          S(28, 0, 42, 0), S(28, 0, 28, 15), S(42, 0, 42, 15),
          S(45, 0, 70, 0), S(45, 0, 45, 20), S(70, 0, 70, 15),
          S(25, 5, 45, 5), S(0, 15, 25, 15), S(28, 15, 42, 15),
          S(45, 15, 70, 15), S(25, 20, 45, 20), S(30, 20, 30, 65),
          S(40, 20, 40, 65), S(40, 30, 65, 30), S(65, 30, 65, 40),
          S(5, 40, 30, 40), S(5, 40, 5, 50), S(40, 40, 65, 40),
          S(5, 50, 30, 50), S(30, 65, 40, 65)
        ],
        top: [
          S(28, 0, 42, 0), S(28, 0, 28, 25), S(42, 0, 42, 25),
          S(25, 25, 45, 25), S(25, 25, 25, 45), S(45, 25, 45, 45),
          S(0, 28, 25, 28), S(0, 28, 0, 42), S(45, 28, 70, 28),
          S(70, 28, 70, 42), S(30, 30, 40, 30), S(30, 30, 30, 40),
          S(40, 30, 40, 40), S(5, 31, 30, 31), S(5, 31, 5, 39),
          S(40, 31, 65, 31), S(65, 31, 65, 39), S(5, 39, 30, 39),
          S(40, 39, 65, 39), S(30, 40, 40, 40), S(0, 42, 25, 42),
          S(45, 42, 70, 42), S(25, 45, 45, 45), S(28, 45, 28, 70),
          S(42, 45, 42, 70), S(28, 70, 42, 70)
        ],
        side: [
          S(0, 0, 25, 0), S(0, 0, 0, 15), S(25, 0, 25, 20),
          S(28, 0, 42, 0), S(28, 0, 28, 15), S(42, 0, 42, 15),
          S(45, 0, 70, 0), S(45, 0, 45, 20), S(70, 0, 70, 15),
          S(25, 5, 45, 5), S(0, 15, 25, 15), S(28, 15, 42, 15),
          S(45, 15, 70, 15), S(25, 20, 45, 20), S(30, 20, 30, 65),
          S(40, 20, 40, 65), S(31, 30, 39, 30), S(31, 30, 31, 50),
          S(39, 30, 39, 50), S(31, 40, 39, 40), S(31, 50, 39, 50),
          S(30, 65, 40, 65)
        ]
      }
    },
    {
      id: 'apple',
      num: 2,
      name: 'Яблоко',
      dims: '60 × 40 × 80 мм',
      w: 60, d: 40, h: 80,
      boxes: [
        { x: 15, y: 10, z: 0, w: 30, d: 20, h: 12 },
        { x: 5, y: 5, z: 12, w: 50, d: 30, h: 20 },
        { x: 0, y: 0, z: 32, w: 60, d: 40, h: 20 },
        { x: 15, y: 10, z: 52, w: 30, d: 20, h: 13 },
        { x: 27, y: 17, z: 65, w: 6, d: 6, h: 15 },
        { x: 33, y: 17, z: 70, w: 27, d: 8, h: 10 }
      ],
      views: {
        front: [
          S(27, 0, 60, 0), S(27, 0, 27, 15), S(33, 0, 33, 15),
          S(60, 0, 60, 10), S(33, 10, 60, 10), S(15, 15, 45, 15),
          S(15, 15, 15, 28), S(45, 15, 45, 28), S(0, 28, 60, 28),
          S(0, 28, 0, 48), S(60, 28, 60, 48), S(0, 48, 60, 48),
          S(5, 48, 5, 68), S(55, 48, 55, 68), S(5, 68, 55, 68),
          S(15, 68, 15, 80), S(45, 68, 45, 80), S(15, 80, 45, 80)
        ],
        top: [
          S(0, 0, 60, 0), S(0, 0, 0, 40), S(60, 0, 60, 40),
          S(5, 5, 55, 5), S(5, 5, 5, 35), S(55, 5, 55, 35),
          S(15, 10, 45, 10), S(15, 10, 15, 30), S(45, 10, 45, 30),
          S(27, 17, 60, 17), S(27, 17, 27, 23), S(33, 17, 33, 25),
          S(27, 23, 33, 23), S(33, 25, 60, 25), S(15, 30, 45, 30),
          S(5, 35, 55, 35), S(0, 40, 60, 40)
        ],
        side: [
          S(17, 0, 25, 0), S(17, 0, 17, 15), S(23, 0, 23, 15),
          S(25, 0, 25, 10), S(17, 10, 25, 10), S(10, 15, 30, 15),
          S(10, 15, 10, 28), S(30, 15, 30, 28), S(0, 28, 40, 28),
          S(0, 28, 0, 48), S(40, 28, 40, 48), S(0, 48, 40, 48),
          S(5, 48, 5, 68), S(35, 48, 35, 68), S(5, 68, 35, 68),
          S(10, 68, 10, 80), S(30, 68, 30, 80), S(10, 80, 30, 80)
        ]
      }
    },
    {
      id: 'brick',
      num: 3,
      name: 'Кирпич',
      dims: '80 × 40 × 30 мм',
      isoSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 92" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">\n' +
          '<polygon points="31.9,46.7 82.7,76.0 82.7,54.0 31.9,24.7" fill="#F3F0E5"/>\n' +
          '<polygon points="108.1,61.3 82.7,76.0 82.7,54.0 108.1,39.3" fill="#E7E3D4"/>\n' +
          '<path d="M57.3,10.0 L108.1,39.3 L82.7,54.0 L31.9,24.7 Z M63.6,21.0 L89.1,35.7 L76.4,43.0 L50.9,28.3 Z" fill="#FFFFFF" fill-rule="evenodd"/>\n' +
          '<polygon points="63.6,21.0 50.9,28.3 63.6,35.7" fill="#A9A18B"/>\n' +
          '<polygon points="63.6,21.0 89.1,35.7 76.4,43.0 63.6,35.7" fill="#7C7563"/>\n' +
          '<line x1="63.6" y1="21.0" x2="63.6" y2="35.7" stroke-width="1.1"/>\n' +
          '<polygon points="63.6,21.0 89.1,35.7 76.4,43.0 50.9,28.3" fill="none"/>\n' +
          '</svg>\n',
      w: 80, d: 40, h: 30,
      boxes: [
        { x: 0, y: 0, z: 0, w: 20, d: 40, h: 30 },
        { x: 60, y: 0, z: 0, w: 20, d: 40, h: 30 },
        { x: 20, y: 0, z: 0, w: 40, d: 10, h: 30 },
        { x: 20, y: 30, z: 0, w: 40, d: 10, h: 30 }
      ],
      views: {
        front: [
          S(0, 0, 80, 0), S(0, 0, 0, 30), S(20, 0, 20, 30),
          S(60, 0, 60, 30), S(80, 0, 80, 30), S(0, 30, 80, 30)
        ],
        top: [
          S(0, 0, 80, 0), S(0, 0, 0, 40), S(20, 0, 20, 40),
          S(60, 0, 60, 40), S(80, 0, 80, 40), S(20, 10, 60, 10),
          S(20, 30, 60, 30), S(0, 40, 80, 40)
        ],
        side: [
          S(0, 0, 40, 0), S(0, 0, 0, 30), S(10, 0, 10, 30),
          S(30, 0, 30, 30), S(40, 0, 40, 30), S(0, 30, 40, 30)
        ]
      }
    }
  ];

  var VIEW_MAP = {
    front: {
      x: 190, y: 85,
      label: 'ВИД СПЕРЕДИ',
      short: 'Спереди',
      zone: { x: 25, y: 35, w: 500, h: 340 }
    },
    top: {
      x: 190, y: 445,
      label: 'ВИД СВЕРХУ',
      short: 'Сверху',
      zone: { x: 25, y: 395, w: 500, h: 280 }
    },
    side: {
      x: 605, y: 85,
      label: 'ВИД СБОКУ',
      short: 'Сбоку',
      zone: { x: 545, y: 35, w: 300, h: 340 }
    }
  };
  var VIEW_IDS = ['front', 'top', 'side'];
  /* Четвёртый прямоугольник листа — исходный рисунок (аксонометрия). */
  var PICTURE_ZONE = {
    x: 865, y: 35, w: 365, h: 640,
    label: 'РИСУНОК'
  };

  function mappedSegments(ticket, viewId) {
    var origin = VIEW_MAP[viewId];
    return ticket.views[viewId].map(function (s) {
      return {
        x1: origin.x + s[0] * MM,
        y1: origin.y + s[1] * MM,
        x2: origin.x + s[2] * MM,
        y2: origin.y + s[3] * MM
      };
    });
  }

  /* ============================================================
     ПРЕДМЕТЫ ТВОРЧЕСКОГО ИСПЫТАНИЯ
     ============================================================ */

  var MODES = [
    {
      id: 'risunok',
      name: 'Рисунок',
      code: 'РИС',
      material: 'бумага, карандаш',
      tools: ['pencil', 'eraser'],
      defaultTool: 'pencil',
      tasks: [
        {
          id: 'risunok-flower',
          num: 1,
          name: 'Рисунок «Цветок» в виде головы человека',
          meta: 'А2 · 6 часов',
          sheetW: 891, sheetH: 1260,
          task: '1. Закомпоновать рисунок цветка в виде головы человека на формате А2. ' +
            '2. Выполнить линейно-конструктивное построение антропоморфного цветка с учётом линейной перспективы. ' +
            '3. Используя тональные градации, передать освещение, объём, материальность модели.'
        },
        {
          id: 'risunok-apple',
          num: 2,
          name: 'Рисунок «Яблоко» в виде головы человека',
          meta: 'А2 · 6 часов',
          sheetW: 891, sheetH: 1260,
          task: '1. Закомпоновать рисунок яблока в виде головы человека на формате А2. ' +
            '2. Выполнить линейно-конструктивное построение антропоморфного яблока с учётом линейной перспективы. ' +
            '3. Используя тональные градации, передать освещение, объём, материальность модели.'
        },
        {
          id: 'risunok-brick',
          num: 3,
          name: 'Рисунок «Кирпич» в виде головы человека',
          meta: 'А2 · 6 часов',
          sheetW: 891, sheetH: 1260,
          task: '1. Закомпоновать рисунок кирпича в виде головы человека на формате А2. ' +
            '2. Выполнить линейно-конструктивное построение антропоморфного кирпича с учётом линейной перспективы. ' +
            '3. Используя тональные градации, передать освещение, объём, материальность модели.'
        }
      ]
    },
    {
      id: 'kompoziciya',
      name: 'Композиция',
      code: 'КОМ',
      material: 'бумага, карандаш',
      tools: ['pencil', 'eraser'],
      defaultTool: 'pencil',
      tasks: [
        {
          id: 'komp-flower',
          num: 1,
          name: 'Объёмно-пространственная композиция «Цветок»',
          meta: 'А3 · 4 часа · горизонталь',
          sheetW: 1260, sheetH: 891,
          task: 'Построить объёмно-пространственную композицию на тему «Цветок» из геометрических тел. ' +
            'Шесть обязательных: куб, четырёхугольная призма, пирамида, цилиндр, конус, шар. ' +
            'Минимальное количество тел в композиции — 7, максимальное — 12. ' +
            'Дополнительными могут быть любые геометрические тела. ' +
            'Расположение композиции на формате — горизонтальное. Линия горизонта должна быть параллельна формату листа.',
          required: 'Учитывать перспективу, делать врезки геометрических тел с изображением линий пересечения, ' +
            'линии построения и невидимых рёбер сохранять, для выявления объёмности применять штриховку. ' +
            'Тема «Цветок» должна читаться в пластике, группировке и силуэте композиции.'
        },
        {
          id: 'komp-apple',
          num: 2,
          name: 'Объёмно-пространственная композиция «Яблоко»',
          meta: 'А3 · 4 часа · вертикаль',
          sheetW: 891, sheetH: 1260,
          task: 'Построить объёмно-пространственную композицию на тему «Яблоко» из геометрических тел. ' +
            'Шесть обязательных: куб, четырёхугольная призма, пирамида, цилиндр, конус, шар. ' +
            'Минимальное количество тел в композиции — 7, максимальное — 12. ' +
            'Дополнительными могут быть любые геометрические тела. ' +
            'Расположение композиции на формате — вертикальное. Линия горизонта должна быть параллельна формату листа.',
          required: 'Учитывать перспективу, делать врезки геометрических тел с изображением линий пересечения, ' +
            'линии построения и невидимых рёбер сохранять, для выявления объёмности применять штриховку. ' +
            'Тема «Яблоко» должна читаться в пластике, группировке и силуэте композиции.'
        },
        {
          id: 'komp-brick',
          num: 3,
          name: 'Объёмно-пространственная композиция «Кирпич»',
          meta: 'А3 · 4 часа · горизонталь',
          sheetW: 1260, sheetH: 891,
          task: 'Построить объёмно-пространственную композицию на тему «Кирпич» из геометрических тел. ' +
            'Шесть обязательных: куб, четырёхугольная призма, пирамида, цилиндр, конус, шар. ' +
            'Минимальное количество тел в композиции — 7, максимальное — 12. ' +
            'Дополнительными могут быть любые геометрические тела. ' +
            'Расположение композиции на формате — горизонтальное. Линия горизонта должна быть параллельна формату листа.',
          required: 'Учитывать перспективу, делать врезки геометрических тел с изображением линий пересечения, ' +
            'линии построения и невидимых рёбер сохранять, для выявления объёмности применять штриховку. ' +
            'Тема «Кирпич» должна читаться в пластике, группировке и силуэте композиции.'
        }
      ]
    },
    {
      id: 'cherchenie',
      name: 'Черчение',
      code: 'ЧЕР',
      material: 'бумага, карандаш, чертёжные инструменты',
      tools: ['pencil', 'eraser', 'line'],
      defaultTool: 'pencil',
      tasks: TICKETS
    },
    {
      id: 'zhivopis',
      name: 'Живопись',
      code: 'ЖИВ',
      material: 'бумага, акварельные краски',
      tools: ['brush'],
      defaultTool: 'brush',
      tasks: [
        {
          id: 'zhiv-flower',
          num: 1,
          name: 'Натюрморт с цветком (муляж)',
          meta: 'А2 · 6 часов',
          sheetW: 891, sheetH: 1260,
          task: 'Написать натюрморт из 5-ти предметов, расположенных на фоне 2-х драпировок: ' +
            'керамический кувшин; стеклянная бутылка; металлическая кружка; фарфоровая тарелка; цветок (муляж).',
          required: 'Закомпоновать натюрморт на формате листа и выполнить объёмно-пространственный ' +
            'линейный рисунок натюрморта, точно передав характер и пропорции предметов; прописать цветом ' +
            'фон и предметы натюрморта, гармонично сочетая линейную, тональную и цветовую перспективу; ' +
            'создать завершённый целостный и эмоциональный цвето-тональный образ натюрморта; добиться ' +
            'материальности предметов и воздушности среды.'
        },
        {
          id: 'zhiv-apple',
          num: 2,
          name: 'Натюрморт с яблоком (муляж)',
          meta: 'А2 · 6 часов',
          sheetW: 891, sheetH: 1260,
          task: 'Написать натюрморт из 5-ти предметов, расположенных на фоне 2-х драпировок: ' +
            'керамический кувшин; стеклянная бутылка; металлическая кружка; фарфоровая тарелка; яблоко (муляж).',
          required: 'Закомпоновать натюрморт на формате листа и выполнить объёмно-пространственный ' +
            'линейный рисунок натюрморта, точно передав характер и пропорции предметов; прописать цветом ' +
            'фон и предметы натюрморта, гармонично сочетая линейную, тональную и цветовую перспективу; ' +
            'создать завершённый целостный и эмоциональный цвето-тональный образ натюрморта; добиться ' +
            'материальности предметов и воздушности среды.'
        },
        {
          id: 'zhiv-brick',
          num: 3,
          name: 'Натюрморт с кирпичом (муляж)',
          meta: 'А2 · 6 часов',
          sheetW: 891, sheetH: 1260,
          task: 'Написать натюрморт из 5-ти предметов, расположенных на фоне 2-х драпировок: ' +
            'керамический кувшин; стеклянная бутылка; металлическая кружка; фарфоровая тарелка; кирпич (муляж).',
          required: 'Закомпоновать натюрморт на формате листа и выполнить объёмно-пространственный ' +
            'линейный рисунок натюрморта, точно передав характер и пропорции предметов; прописать цветом ' +
            'фон и предметы натюрморта, гармонично сочетая линейную, тональную и цветовую перспективу; ' +
            'создать завершённый целостный и эмоциональный цвето-тональный образ натюрморта; добиться ' +
            'материальности предметов и воздушности среды.'
        }
      ]
    }
  ];

  function taskText(task) {
    if (task.text) return task.text;
    return 'По аксонометрии постройте три проекции: вид спереди, сверху и сбоку. ' +
      'Масштаб 1:1, рамка 5 мм.';
  }

  function taskMeta(mode, task) {
    var base = task.meta || ('Билет ' + task.num + (task.dims ? ' · ' + task.dims : ''));
    return mode.name + ' · ' + base + ' · ' + mode.material;
  }

  function hasReference(task) {
    return !!(task && task.views);
  }

  /* ============================================================
     АКСОНОМЕТРИЯ «ЧЕРЧЕНИЯ»
     ============================================================ */

  var COS30 = 0.8660254;
  var SIN30 = 0.5;

  function isoBuild(ticket, area) {
    function raw(x, y, z) {
      return { x: (x - y) * COS30, y: (x + y) * SIN30 - z };
    }
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    ticket.boxes.forEach(function (box) {
      var xs = [box.x, box.x + box.w];
      var ys = [box.y, box.y + box.d];
      var zs = [box.z, box.z + box.h];
      for (var i = 0; i < 2; i++) {
        for (var j = 0; j < 2; j++) {
          for (var k = 0; k < 2; k++) {
            var p = raw(xs[i], ys[j], zs[k]);
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
          }
        }
      }
    });
    var bw = Math.max(1, maxX - minX);
    var bh = Math.max(1, maxY - minY);
    var scale = Math.min(area.w / bw, area.h / bh);
    var ox = area.x + (area.w - bw * scale) / 2 - minX * scale;
    var oy = area.y + (area.h - bh * scale) / 2 - minY * scale;
    return {
      scale: scale,
      project: function (x, y, z) {
        var p = raw(x, y, z);
        return { x: ox + p.x * scale, y: oy + p.y * scale };
      }
    };
  }

  function isoFaces(ticket) {
    var faces = [];
    ticket.boxes.forEach(function (box) {
      var x0 = box.x, x1 = box.x + box.w;
      var y0 = box.y, y1 = box.y + box.d;
      var z0 = box.z, z1 = box.z + box.h;
      /* Видны только три грани параллелепипеда: сверху, спереди-слева и
         спереди-справа. Сортировка по глубине (x+y+z) не даёт ближним
         деталям проваливаться под дальние. */
      [
        { pts: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], fill: '#F3F0E5' },
        { pts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], fill: '#E7E3D4' },
        { pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], fill: '#FFFFFF' }
      ].forEach(function (face) {
        var depth = 0;
        face.pts.forEach(function (p) { depth += p[0] + p[1] + p[2]; });
        face.depth = depth / face.pts.length;
        faces.push(face);
      });
    });
    faces.sort(function (a, b) { return a.depth - b.depth; });
    return faces;
  }

  function isoSvg(ticket) {
    if (ticket.isoSvg) return ticket.isoSvg;
    var geo = isoBuild(ticket, { x: 16, y: 10, w: 108, h: 62 });
    var faces = isoFaces(ticket);
    var parts = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 92" fill="none" ' +
      'stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" ' +
      'stroke-linecap="round" aria-hidden="true">'
    ];
    faces.forEach(function (face) {
      var pts = face.pts.map(function (p) {
        var q = geo.project(p[0], p[1], p[2]);
        return q.x.toFixed(1) + ',' + q.y.toFixed(1);
      }).join(' ');
      parts.push('<polygon points="' + pts + '" fill="' + face.fill + '"/>');
    });
    parts.push('</svg>');
    return parts.join('');
  }

  var customIsoCache = {};

  function drawIsoOnPaper(g, ticket, area) {
    if (ticket.isoSvg) {
      var cached = customIsoCache[ticket.id];
      if (!cached) {
        cached = new Image();
        customIsoCache[ticket.id] = cached;
        cached.onload = function () {
          if (activeTask().id === ticket.id) drawPaper();
        };
        cached.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ticket.isoSvg);
      }
      if (!cached.complete || !cached.naturalWidth) return;
      var fit = Math.min(area.w / 140, area.h / 92);
      var iw = 140 * fit;
      var ih = 92 * fit;
      g.save();
      g.drawImage(cached, area.x + (area.w - iw) / 2, area.y + (area.h - ih) / 2, iw, ih);
      g.restore();
      return;
    }
    var geo = isoBuild(ticket, area);
    var faces = isoFaces(ticket);
    faces.forEach(function (face) {
      g.beginPath();
      face.pts.forEach(function (p, i) {
        var q = geo.project(p[0], p[1], p[2]);
        if (i === 0) g.moveTo(q.x, q.y);
        else g.lineTo(q.x, q.y);
      });
      g.closePath();
      g.fillStyle = face.fill;
      g.fill();
      g.strokeStyle = '#12120E';
      g.lineWidth = 1.7;
      g.lineJoin = 'round';
      g.stroke();
    });

  }

  /* ============================================================
     DOM И СОСТОЯНИЕ
     ============================================================ */

  var board = document.getElementById('board');
  var preview = document.getElementById('preview');
  var paper = document.getElementById('paper');
  var overlay = document.getElementById('overlay');
  var wrap = document.getElementById('wrap');
  var canvasRotor = document.getElementById('canvasRotor');
  var sheet = document.getElementById('sheet');
  var ring = document.getElementById('ring');
  var stage = document.querySelector('.stage');
  var picker = document.getElementById('picker');
  var workbench = document.getElementById('workbench');
  var pickSubjectsBox = document.getElementById('pickSubjects');
  var pickVariantsBox = document.getElementById('pickVariants');
  var pickLegend = document.getElementById('pickLegend');
  var pickStart = document.getElementById('pickStart');
  var changePick = document.getElementById('changePick');
  var sideTitle = document.getElementById('sideTitle');
  var sideSub = document.getElementById('sideSub');

  var ctx = board.getContext('2d', { willReadFrequently: true });
  var pctx = preview.getContext('2d');
  var paperCtx = paper.getContext('2d');
  var overlayCtx = overlay.getContext('2d');

  var view = { w: W, h: H };
  var currentMode = 2;
  var currentTask = 0;
  var pickMode = 2;
  var pickTask = 0;
  var snapshots = {};
  var answerShown = false;

  function applySheetSize() {
    var task = activeTask();
    var nw = task.sheetW || 1260;
    var nh = task.sheetH || 891;
    if (nw === W && nh === H && board.width === nw && board.height === nh) return;
    W = nw;
    H = nh;
    view.w = W;
    view.h = H;
    [paper, board, preview, overlay].forEach(function (canvas) {
      canvas.width = W;
      canvas.height = H;
    });
    [ctx, pctx, paperCtx, overlayCtx].forEach(function (context) {
      context.setTransform(1, 0, 0, 1, 0, 0);
    });
    if (waterCanvas) {
      waterCanvas.width = W;
      waterCanvas.height = H;
      waterCtx = waterCanvas.getContext('2d', { willReadFrequently: true });
    }
    waterBounds = null;
  }
  var statusNode = document.getElementById('status');
  var announceTimer = null;
  var ready = false;

  function announce(text) {
    if (!ready || !statusNode) return;
    if (announceTimer) window.clearTimeout(announceTimer);
    statusNode.textContent = '';
    announceTimer = window.setTimeout(function () {
      statusNode.textContent = text;
      announceTimer = null;
    }, 40);
  }

  function activeMode() {
    return MODES[currentMode];
  }

  function activeTask() {
    return activeMode().tasks[currentTask] || activeMode().tasks[0];
  }

  function snapshotKey() {
    return activeMode().id + ':' + activeTask().id;
  }

  /* ============================================================
     ПОДЛОЖКА: бумага, сетка, рамка, штамп
     ============================================================ */

  function drawTitleBlock(g, ticket) {
    var x = 690, y = 711, w = 555, h = 165;
    var split = 300;

    g.save();
    g.fillStyle = '#FFFFFF';
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#12120E';
    g.lineWidth = 2;
    g.strokeRect(x, y, w, h);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x + split, y);
    g.lineTo(x + split, y + h);
    g.moveTo(x, y + h / 3);
    g.lineTo(x + w, y + h / 3);
    g.moveTo(x, y + (h * 2) / 3);
    g.lineTo(x + w, y + (h * 2) / 3);
    g.stroke();

    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillStyle = '#6B6B5F';
    g.font = '500 10px "JetBrains Mono", monospace';
    g.fillText('РАЗРАБ.', x + 12, y + h / 6 - 10);
    g.fillText('ПРОВ.', x + 12, y + h / 2 - 10);
    g.fillText('ЛИСТ', x + 12, y + (h * 5) / 6 - 10);

    g.fillStyle = '#12120E';
    g.font = '600 14px "Golos Text", sans-serif';
    g.fillText('абитуриент', x + 12, y + h / 6 + 12);
    g.fillText('совесть', x + 12, y + h / 2 + 12);
    g.fillText('1 из 1 · ЧЕРЧЕНИЕ', x + 12, y + (h * 5) / 6 + 12);

    g.textAlign = 'center';
    g.fillStyle = '#6B6B5F';
    g.font = '500 9.5px "JetBrains Mono", monospace';
    g.fillText('БИЛЕТ № ' + ticket.num + ' · МАСШТАБ 1:1', x + split + (w - split) / 2, y + 30);
    g.fillStyle = '#12120E';
    g.font = '700 17px "Golos Text", sans-serif';
    g.fillText(ticket.name, x + split + (w - split) / 2, y + h / 2);
    g.fillStyle = '#43433B';
    g.font = '500 12px "JetBrains Mono", monospace';
    g.fillText(ticket.dims, x + split + (w - split) / 2, y + h - 28);
    g.restore();
  }

  function drawGenericTitleBlock(g, mode, task) {
    var x = 690, y = 711, w = 555, h = 165;
    var split = 300;

    g.save();
    g.fillStyle = '#FFFFFF';
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#12120E';
    g.lineWidth = 2;
    g.strokeRect(x, y, w, h);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x + split, y);
    g.lineTo(x + split, y + h);
    g.moveTo(x, y + h / 3);
    g.lineTo(x + w, y + h / 3);
    g.moveTo(x, y + (h * 2) / 3);
    g.lineTo(x + w, y + (h * 2) / 3);
    g.stroke();

    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillStyle = '#6B6B5F';
    g.font = '500 10px "JetBrains Mono", monospace';
    g.fillText('РАЗРАБ.', x + 12, y + h / 6 - 10);
    g.fillText('ПРОВ.', x + 12, y + h / 2 - 10);
    g.fillText('МАТЕРИАЛ', x + 12, y + (h * 5) / 6 - 10);

    g.fillStyle = '#12120E';
    g.font = '600 14px "Golos Text", sans-serif';
    g.fillText('абитуриент', x + 12, y + h / 6 + 12);
    g.fillText('совесть', x + 12, y + h / 2 + 12);
    g.font = '500 11px "JetBrains Mono", monospace';
    g.fillText(mode.material, x + 12, y + (h * 5) / 6 + 12);

    g.textAlign = 'center';
    g.fillStyle = '#6B6B5F';
    g.font = '500 9.5px "JetBrains Mono", monospace';
    g.fillText(mode.name.toUpperCase() + ' · ЛИСТ 1', x + split + (w - split) / 2, y + 30);
    g.fillStyle = '#12120E';
    g.font = '700 17px "Golos Text", sans-serif';
    g.fillText(task.name, x + split + (w - split) / 2, y + h / 2);
    g.fillStyle = '#43433B';
    g.font = '500 10px "JetBrains Mono", monospace';
    g.fillText(task.meta || mode.name, x + split + (w - split) / 2, y + h - 28);
    g.restore();
  }

  var paperTile = null;

  function makePaperTile() {
    var size = 160;
    var canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    var g = canvas.getContext('2d');
    for (var i = 0; i < 1500; i++) {
      var a = 0.012 + Math.random() * 0.038;
      g.fillStyle = 'rgba(120,104,78,' + a.toFixed(3) + ')';
      g.fillRect(Math.random() * size, Math.random() * size,
        1 + Math.random() * 1.4, 1 + Math.random() * 1.4);
    }
    /* Едва заметные волокна бумаги. */
    g.lineWidth = 0.7;
    for (var f = 0; f < 30; f++) {
      var x = Math.random() * size, y = Math.random() * size;
      var len = 6 + Math.random() * 18;
      g.strokeStyle = 'rgba(120,104,78,' + (0.018 + Math.random() * 0.025).toFixed(3) + ')';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + len, y + (Math.random() - 0.5) * 3);
      g.stroke();
    }
    return canvas;
  }

  function drawPaper() {
    var g = paperCtx;
    var mode = activeMode();
    var task = activeTask();
    var scored = hasReference(task);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#FFFFFF';
    g.fillRect(0, 0, W, H);

    /* Чистый белый лист, как на экзамене. Для живописи — лёгкая фактура бумаги. */
    if (mode.id === 'zhivopis') {
      if (!paperTile) paperTile = makePaperTile();
      var paperPat = g.createPattern(paperTile, 'repeat');
      if (paperPat) {
        g.save();
        g.fillStyle = paperPat;
        g.fillRect(0, 0, W, H);
        g.restore();
      }
    }

    if (scored) {
      /* Бледные поля-подсказки для тренировки; рамку 5 мм абитуриент чертит сам. */
      VIEW_IDS.forEach(function (id) {
        var z = VIEW_MAP[id].zone;
        g.save();
        g.strokeStyle = 'rgba(18,18,14,.16)';
        g.lineWidth = 1;
        g.setLineDash([4, 7]);
        g.strokeRect(z.x + 0.5, z.y + 0.5, z.w, z.h);
        g.setLineDash([]);
        g.fillStyle = 'rgba(18,18,14,.38)';
        g.font = '600 11px "JetBrains Mono", monospace';
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillText(VIEW_MAP[id].label, z.x + 10, z.y + 9);
        g.restore();
      });

      /* Четвёртый прямоугольник — рисунок, который нужно перерисовать. */
      g.save();
      g.strokeStyle = 'rgba(18,18,14,.28)';
      g.lineWidth = 1.2;
      g.setLineDash([6, 5]);
      g.strokeRect(PICTURE_ZONE.x + 0.5, PICTURE_ZONE.y + 0.5, PICTURE_ZONE.w, PICTURE_ZONE.h);
      g.setLineDash([]);
      g.fillStyle = 'rgba(18,18,14,.55)';
      g.font = '600 11px "JetBrains Mono", monospace';
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillText(PICTURE_ZONE.label, PICTURE_ZONE.x + 10, PICTURE_ZONE.y + 9);
      g.restore();
    }
    renderReferencePicture(scored ? task : null);
  }

  var refPicture = document.getElementById('refPicture');

  function renderReferencePicture(task) {
    if (!refPicture) return;
    var svg = task && hasReference(task) ? isoSvg(task) : '';
    if (!svg) {
      refPicture.hidden = true;
      refPicture.innerHTML = '';
      refPicture.__taskId = '';
      return;
    }
    if (refPicture.__taskId !== task.id) {
      refPicture.innerHTML = svg;
      refPicture.__taskId = task.id;
    }
    var padX = 18, padTop = 46, padBottom = 24;
    refPicture.style.left = ((PICTURE_ZONE.x + padX) / W * 100) + '%';
    refPicture.style.top = ((PICTURE_ZONE.y + padTop) / H * 100) + '%';
    refPicture.style.width = ((PICTURE_ZONE.w - padX * 2) / W * 100) + '%';
    refPicture.style.height = ((PICTURE_ZONE.h - padTop - padBottom) / H * 100) + '%';
    refPicture.hidden = false;
  }

  function drawAnswer(show) {
    var g = overlayCtx;
    var task = activeTask();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    answerShown = !!(show && hasReference(task));
    var btn = document.getElementById('answerBtn');
    if (btn) btn.setAttribute('aria-pressed', String(answerShown));
    if (!answerShown) return;

    var groups = VIEW_IDS.map(function (id) {
      return mappedSegments(task, id);
    });

    [true, false].forEach(function (halo) {
      g.save();
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.lineWidth = halo ? 9 : 3;
      g.strokeStyle = halo ? 'rgba(255,255,255,.78)' : '#2B5D8A';
      g.globalAlpha = halo ? 1 : 0.86;
      groups.forEach(function (segs) {
        segs.forEach(function (s) {
          g.beginPath();
          g.moveTo(s.x1, s.y1);
          g.lineTo(s.x2, s.y2);
          g.stroke();
        });
      });
      g.restore();
    });
  }

  /* ============================================================
     ОЦЕНКА «ЧЕРЧЕНИЯ»: сравнение штрихов с эталоном
     ============================================================ */

  function distToSegment(px, py, s) {
    var dx = s.x2 - s.x1;
    var dy = s.y2 - s.y1;
    var len2 = dx * dx + dy * dy;
    var t = len2 ? ((px - s.x1) * dx + (py - s.y1) * dy) / len2 : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    var qx = s.x1 + t * dx;
    var qy = s.y1 + t * dy;
    return Math.hypot(px - qx, py - qy);
  }

  function scoreBoard() {
    var ticket = activeTask();
    if (!hasReference(ticket)) return null;
    var data = ctx.getImageData(0, 0, W, H).data;
    var STEP = 2;
    var gw = Math.ceil(W / STEP);
    var gh = Math.ceil(H / STEP);
    var ink = new Uint8Array(gw * gh);
    var inkCells = [];
    var x, y;

    for (y = 0; y < H; y += STEP) {
      var gy = Math.floor(y / STEP);
      for (x = 0; x < W; x += STEP) {
        if (data[(y * W + x) * 4 + 3] > 38) {
          var gx = Math.floor(x / STEP);
          ink[gy * gw + gx] = 1;
          inkCells.push({ x: x, y: y });
        }
      }
    }

    var totalInk = inkCells.length;
    var cellsAround = Math.ceil(TOL / STEP);
    var r2 = cellsAround * cellsAround;

    function hasInkNear(px, py) {
      var cx = Math.floor(px / STEP);
      var cy = Math.floor(py / STEP);
      for (var dy = -cellsAround; dy <= cellsAround; dy++) {
        var ny = cy + dy;
        if (ny < 0 || ny >= gh) continue;
        for (var dx = -cellsAround; dx <= cellsAround; dx++) {
          if (dx * dx + dy * dy > r2) continue;
          var nx = cx + dx;
          if (nx < 0 || nx >= gw) continue;
          if (ink[ny * gw + nx]) return true;
        }
      }
      return false;
    }

    var views = VIEW_IDS.map(function (id) {
      var segments = mappedSegments(ticket, id);
      var samples = 0;
      var covered = 0;
      segments.forEach(function (s) {
        var len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
        var n = Math.max(2, Math.ceil(len / 4));
        for (var k = 0; k < n; k++) {
          var t = n === 1 ? 0 : k / (n - 1);
          var px = s.x1 + (s.x2 - s.x1) * t;
          var py = s.y1 + (s.y2 - s.y1) * t;
          samples++;
          if (hasInkNear(px, py)) covered++;
        }
      });
      return {
        id: id,
        name: VIEW_MAP[id].short,
        segments: segments,
        zone: VIEW_MAP[id].zone,
        recall: samples ? covered / samples : 0,
        zoneInk: 0,
        nearInk: 0
      };
    });

    function viewAt(px, py) {
      for (var k = 0; k < views.length; k++) {
        var z = views[k].zone;
        if (px >= z.x && px <= z.x + z.w && py >= z.y && py <= z.y + z.h) return views[k];
      }
      return null;
    }

    var extraInk = 0;
    inkCells.forEach(function (cell) {
      var v = viewAt(cell.x, cell.y);
      if (!v) {
        extraInk++;
        return;
      }
      v.zoneInk++;
      var best = Infinity;
      for (var k = 0; k < v.segments.length; k++) {
        var d = distToSegment(cell.x, cell.y, v.segments[k]);
        if (d < best) best = d;
      }
      if (best <= TOL) v.nearInk++;
    });

    var totalPenalty = 0;
    var fsum = 0;
    var filled = 0;
    var viewResults = views.map(function (v) {
      var precision = v.zoneInk ? v.nearInk / v.zoneInk : 0;
      var f1 = (v.recall > 0 && precision > 0)
        ? (2 * v.recall * precision) / (v.recall + precision)
        : 0;
      var empty = v.recall < 0.08 || v.zoneInk === 0;
      if (!empty) filled++;
      fsum += f1;
      return {
        id: v.id,
        name: v.name,
        recall: v.recall,
        precision: precision,
        f1: f1,
        empty: empty,
        penalty: 0
      };
    });

    var extraPenalty = 0;
    if (totalInk > 0 && extraInk > Math.max(120, totalInk * 0.12)) extraPenalty = 1;
    var avgF1 = fsum / views.length;
    var avgMatch = Math.round(avgF1 * 100);
    var score = Math.max(1, Math.min(10, Math.round(1 + 9 * avgF1 - extraPenalty)));
    if (totalInk === 0 || filled === 0) score = 1;
    var allPenalty = Math.max(0, 10 - score);

    return {
      score: score,
      empty: totalInk === 0,
      filled: filled,
      total: views.length,
      avgMatch: avgMatch,
      views: viewResults,
      extraInk: extraInk,
      extraPenalty: extraPenalty,
      totalPenalty: totalPenalty,
      allPenalty: allPenalty,
      inkCells: totalInk
    };
  }

  var VERDICTS = {
    10: 'Идеально по ГОСТу. Комиссия на всякий случай проверила дважды.',
    9: 'Почти эталон. Одна линия явно знает, где ей место.',
    8: 'Уверенный чертёж. Невидимые рёбра не обиделись.',
    7: 'Читается. Осевые линии слегка мечтают.',
    6: 'Форма угадывается, проекции — уже нет.',
    5: 'Три вида есть, но один из них — вид на ошибку.',
    4: 'Рамка 5 мм соблюдена. На этом достижения заканчиваются.',
    3: 'Что-то начерчено. Комиссия просит не показывать это преподавателю.',
    2: 'Два балла. Проекции пока существуют только в воображении.',
    1: 'Один балл. Виды угадываются, но комиссия не уверена.'
  };

  function verdictText(res) {
    if (res.empty) return '1 балл. Работа не начата — по критериям БНТУ это законно.';
    if (res.filled === 0) return '1 балл. Чертёж на полях не считается: ни один вид не опознан.';
    var text = VERDICTS[res.score] || 'Чертёж принят с замечаниями.';
    var missing = res.views.filter(function (v) { return v.empty; }).map(function (v) {
      return 'вид ' + v.name.toLowerCase();
    });
    if (missing.length) text += ' Не хватает: ' + missing.join(', ') + '.';
    if (res.extraPenalty) text += ' Лишние линии на полях — минус балл.';
    return text;
  }

  var BEST_KEY = 'blank:v1:drawing:best';
  var MODE_KEY = 'blank:v1:drawing:mode';

  function saveBest(taskId, score) {
    try {
      var raw = window.localStorage.getItem(BEST_KEY);
      var data = raw ? JSON.parse(raw) : {};
      if (!data || typeof data !== 'object') data = {};
      if (!data[taskId] || score > data[taskId]) {
        data[taskId] = score;
        window.localStorage.setItem(BEST_KEY, JSON.stringify(data));
      }
    } catch (error) { /* приватный режим — не страшно */ }
  }

  var verdict = document.getElementById('verdict');
  var verdictScore = document.getElementById('verdictScore');
  var verdictEyebrow = document.getElementById('verdictEyebrow');
  var verdictTextNode = document.getElementById('verdictText');
  var verdictBreak = document.getElementById('verdictBreak');
  var verdictViews = document.getElementById('verdictViews');

  /* ============================================================
     СТАТИСТИКА ШТРИХОВ И ОЦЕНКА ОСТАЛЬНЫХ ПРЕДМЕТОВ
     ============================================================ */

  var taskStats = {};
  var currentStrokeLength = 0;

  function emptyStats() {
    return {
      strokes: 0,
      pencilStrokes: 0, lineStrokes: 0, eraserStrokes: 0, brushStrokes: 0,
      pencilLength: 0, lineLength: 0, eraserLength: 0, brushLength: 0,
      colors: {}, waterModes: {}, grades: {}
    };
  }

  function currentStats() {
    var key = snapshotKey();
    if (!taskStats[key]) taskStats[key] = emptyStats();
    return taskStats[key];
  }

  function recordStroke(tool, length) {
    var s = currentStats();
    var len = isFinite(length) ? Math.max(0, length) : 0;
    s.strokes++;
    if (tool === 'pencil') {
      s.pencilStrokes++;
      s.pencilLength += len;
      s.grades[state.pencilGrade] = true;
    } else if (tool === 'line') {
      s.lineStrokes++;
      s.lineLength += len;
      s.grades[state.pencilGrade] = true;
    } else if (tool === 'eraser') {
      s.eraserStrokes++;
      s.eraserLength += len;
    } else if (tool === 'brush') {
      s.brushStrokes++;
      s.brushLength += len;
      s.colors[state.color] = true;
      s.waterModes[state.water] = true;
    }
  }

  function polylineLength(points) {
    var total = 0;
    for (var i = 1; i < points.length; i++) {
      total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    }
    return total;
  }

  function analyzeCanvas() {
    var data = ctx.getImageData(0, 0, W, H).data;
    var STEP = 2;
    var ink = 0, semi = 0, coreInk = 0, maxAlpha = 0;
    var histAll = new Array(16).fill(0);
    var histCore = new Array(16).fill(0);
    var cells = new Array(64).fill(0);
    var hueBuckets = new Array(12).fill(0);
    var colorWeight = 0, satSum = 0, edgeSamples = 0;
    var sumX = 0, sumY = 0;
    var minX = W, minY = H, maxX = 0, maxY = 0;
    var quadrants = [0, 0, 0, 0];
    var x, y, i;
    for (y = 0; y < H; y += STEP) {
      for (x = 0; x < W; x += STEP) {
        var a0 = data[(y * W + x) * 4 + 3] / 255;
        if (a0 > maxAlpha) maxAlpha = a0;
      }
    }
    var coreCut = Math.max(0.35, maxAlpha * 0.86);
    var gw = W / 8, gh = H / 8;
    for (y = 0; y < H; y += STEP) {
      for (x = 0; x < W; x += STEP) {
        var idx = (y * W + x) * 4;
        var a = data[idx + 3] / 255;
        if (a <= 0.035) continue;
        ink++;
        var r = data[idx], g = data[idx + 1], b = data[idx + 2];
        var lum = (0.299 * r + 0.587 * g + 0.114 * b) * a + 255 * (1 - a);
        var bin = Math.max(0, Math.min(15, Math.floor(lum / 16)));
        histAll[bin]++;
        if (a >= coreCut) {
          coreInk++;
          histCore[bin]++;
        }
        if (a >= 0.06 && a <= 0.8) semi++;
        sumX += x;
        sumY += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        var qi = (x >= W / 2 ? 1 : 0) + (y >= H / 2 ? 2 : 0);
        quadrants[qi]++;
        var gx = Math.min(7, Math.floor(x / gw));
        var gy = Math.min(7, Math.floor(y / gh));
        cells[gy * 8 + gx]++;

        /* Цветовые характеристики: насыщенность и 12 секторов тона. */
        var rn = r / 255, gn = g / 255, bn = b / 255;
        var maxc = Math.max(rn, gn, bn);
        var minc = Math.min(rn, gn, bn);
        var d = maxc - minc;
        var sat = maxc > 0 ? d / maxc : 0;
        if (a > 0.12 && sat > 0.12) {
          colorWeight += a;
          satSum += sat * a;
          var hue = 0;
          if (d > 0) {
            if (maxc === rn) hue = ((gn - bn) / d) % 6;
            else if (maxc === gn) hue = (bn - rn) / d + 2;
            else hue = (rn - gn) / d + 4;
            hue /= 6;
            if (hue < 0) hue += 1;
          }
          hueBuckets[Math.floor(hue * 12) % 12] += a;
        }

        /* Контуры и детализация: перепад альфы или цвета с соседним пикселем. */
        var edge = false;
        var rx = x + STEP;
        var dy = y + STEP;
        if (rx < W) {
          var ri = (y * W + rx) * 4;
          var ra = data[ri + 3] / 255;
          if (Math.abs(a - ra) > 0.12 ||
              (a > 0.2 && ra > 0.2 &&
               Math.abs(r - data[ri]) + Math.abs(g - data[ri + 1]) +
               Math.abs(b - data[ri + 2]) > 110)) {
            edge = true;
          }
        }
        if (!edge && dy < H) {
          var di = (dy * W + x) * 4;
          var da = data[di + 3] / 255;
          if (Math.abs(a - da) > 0.12 ||
              (a > 0.2 && da > 0.2 &&
               Math.abs(r - data[di]) + Math.abs(g - data[di + 1]) +
               Math.abs(b - data[di + 2]) > 110)) {
            edge = true;
          }
        }
        if (edge) edgeSamples++;
      }
    }
    if (!ink) {
      return {
        ink: 0, coreInk: 0, coreShare: 0, coverage: 0, semiShare: 0,
        centerOffset: 1, maxDim: 0, quadrants: [0, 0, 0, 0],
        histAll: histAll, histCore: histCore, centerX: 0, centerY: 0,
        cells: cells, activeCells: 0, tonesUsed: 0,
        edgeDensity: 0, hueCount: 0, saturation: 0, coloredShare: 0
      };
    }
    var activeCells = 0;
    for (i = 0; i < cells.length; i++) {
      if (cells[i] / ink >= 0.002) activeCells++;
    }
    var tonesUsed = 0;
    for (i = 0; i < histAll.length; i++) {
      if (histAll[i] / ink >= 0.015) tonesUsed++;
    }
    var coloredTotal = 0;
    for (i = 0; i < hueBuckets.length; i++) coloredTotal += hueBuckets[i];
    var hueCount = 0;
    if (coloredTotal > 0) {
      for (i = 0; i < hueBuckets.length; i++) {
        if (hueBuckets[i] / coloredTotal >= 0.04) hueCount++;
      }
    }
    var cx = sumX / ink, cy = sumY / ink;
    return {
      ink: ink,
      coreInk: coreInk,
      coreShare: coreInk / ink,
      coverage: ink * STEP * STEP / (W * H),
      semiShare: semi / ink,
      centerOffset: Math.hypot((cx - W / 2) / (W / 2), (cy - H / 2) / (H / 2)),
      maxDim: Math.max((maxX - minX) / W, (maxY - minY) / H),
      quadrants: quadrants.map(function (v) { return v / ink; }),
      histAll: histAll,
      histCore: histCore,
      centerX: cx,
      centerY: cy,
      cells: cells,
      activeCells: activeCells,
      tonesUsed: tonesUsed,
      edgeDensity: edgeSamples / ink,
      hueCount: hueCount,
      saturation: colorWeight ? satSum / colorWeight : 0,
      coloredShare: colorWeight / ink
    };
  }

  function histShare(hist, total, lo, hi) {
    if (!total) return 0;
    var sum = 0;
    for (var bin = 0; bin < 16; bin++) {
      var mid = bin * 16 + 8;
      if (mid >= lo && mid < hi) sum += hist[bin];
    }
    return sum / total;
  }

  function paintTonesHist(m) {
    return {
      dark: histShare(m.histAll, m.ink, 0, 120),
      mid: histShare(m.histAll, m.ink, 120, 192),
      light: histShare(m.histAll, m.ink, 192, 256)
    };
  }

  function toneCount(t) {
    var n = 0;
    if (t.dark >= 0.08) n++;
    if (t.mid >= 0.08) n++;
    if (t.light >= 0.08) n++;
    return n;
  }

  /* Тональные группы выбранных карандашей: 2М/М, ТМ/Т, 2Т. */
  function gradeTones(s) {
    var g = (s && s.grades) || {};
    var deep = !!(g['2M'] || g['M']);
    var medium = !!(g['TM'] || g['T']);
    var light = !!g['2T'];
    return {
      deep: deep,
      medium: medium,
      light: light,
      count: (deep ? 1 : 0) + (medium ? 1 : 0) + (light ? 1 : 0)
    };
  }

  var FIGURE_VERDICTS = {
    10: 'Отличный академический рисунок: компоновка, светотень и штрих на месте.',
    9: 'Сильная работа. Голова построена, тона разобраны, есть мелкие недочёты.',
    8: 'Хороший рисунок: форма читается, светотень есть, детали можно усилить.',
    7: 'Основа есть. Композиция и штрих неплохие, но объём проработан слабее.',
    6: 'Рисунок начат уверенно, однако тона и детализации пока мало.',
    5: 'Что-то уже видно, но до законченного рисунка работы ещё много.',
    4: 'Есть отдельные линии и пятна, цельного образа пока нет.',
    3: 'Пара штрихов на листе — комиссия ждёт продолжения.',
    2: 'Совсем мало штриха. Работа только начинается.',
    1: 'Один балл. Работа почти не начата — или на листе только точка.'
  };

  var COMPOSITION_VERDICTS = {
    10: 'Отличная композиция: баланс, объём, врезки и штриховка на должном уровне.',
    9: 'Сильная композиция. Немного не хватает чистовой проработки.',
    8: 'Хорошая композиция: целое читается, тона и штриховка есть.',
    7: 'Композиция сложилась, но объём и графика ещё сыроваты.',
    6: 'Есть замысел и построение, но объём и штриховка проработаны слабо.',
    5: 'Что-то строится, но композиция пока разваливается.',
    4: 'Отдельные тела есть, но цельной композиции не получилось.',
    3: 'Только начатые построения — комиссия ждёт продолжения.',
    2: 'Совсем мало работы: пара линий и никакой композиции.',
    1: 'Один балл. Работа почти не начата.'
  };

  var PAINTING_VERDICTS = {
    10: 'Отличная акварель: богатый колорит, лессировки, объём и завершённый натюрморт.',
    9: 'Сильная работа. Цвет и техника хороши, есть небольшие недочёты.',
    8: 'Хорошая акварель: несколько цветов, слои и тональная проработка.',
    7: 'Натюрморт читается, но колорит и лессировки можно усилить.',
    6: 'Есть цвет и форма, но акварельная техника пока простая.',
    5: 'Что-то уже написано, но работа сырая и не закончена.',
    4: 'Отдельные мазки и пятна, цельного натюрморта пока нет.',
    3: 'Пара мазков — комиссия ждёт продолжения.',
    2: 'Совсем мало живописи: работа только начинается.',
    1: 'Один балл. Работа почти не начата.'
  };

  function emptyResult(breakdownLabels, chipNames) {
    return {
      score: 1,
      empty: true,
      breakdown: breakdownLabels.map(function (item) {
        return { label: item.label, value: '0 / ' + item.max };
      }),
      chips: chipNames.map(function (name) {
        return { name: name, value: '—', empty: true };
      }),
      verdict: '1 балл. Работа не начата — по критериям БНТУ это законно.'
    };
  }

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function ramp(v, lo, hi) {
    if (hi === lo) return v >= hi ? 1 : 0;
    return clamp01((v - lo) / (hi - lo));
  }

  function rangeScore(v, lo, hi, fade) {
    if (v >= lo && v <= hi) return 1;
    if (v < lo) return clamp01(1 - (lo - v) / Math.max(0.0001, fade));
    return clamp01(1 - (v - hi) / Math.max(0.0001, fade));
  }

  function balanceOf(q) {
    var max = Math.max.apply(null, q);
    var min = Math.min.apply(null, q);
    return max > 0 ? clamp01(1 - (max - min)) : 0;
  }

  function pointText(v) {
    var n = Math.round(v * 10) / 10;
    return String(n).replace('.', ',');
  }

  function scoreFigure() {
    var m = analyzeCanvas();
    var s = currentStats();
    var labels = [
      { label: 'Компоновка', max: 2 },
      { label: 'Тон', max: 3 },
      { label: 'Штрих и детализация', max: 3 },
      { label: 'Завершённость', max: 2 }
    ];
    if (!m.ink) return emptyResult(labels, ['Покрытие', 'Штрихов', 'Тон']);
    var workStrokes = s.pencilStrokes + s.lineStrokes;
    var lineLen = s.pencilLength + s.lineLength;
    var tones = paintTonesHist(m);
    var t = gradeTones(s);
    var toneGroups = toneCount(tones) / 3;
    var tonalSpread = clamp01(m.tonesUsed / 8);
    var gradeScore = clamp01(t.count / 3);
    var contrast = clamp01((m.coreShare || 0) / 0.55);
    var comp = 0.80 * clamp01(1 - ramp(m.centerOffset, 0.12, 0.55)) +
      0.85 * rangeScore(m.maxDim, 0.48, 0.92, 0.32) +
      0.35 * balanceOf(m.quadrants);
    var tone = 0.95 * toneGroups + 0.95 * tonalSpread +
      0.55 * gradeScore + 0.55 * contrast;
    var stroke = 0.90 * ramp(workStrokes, 2, 36) +
      0.90 * ramp(lineLen / W, 0.25, 2.2) +
      0.75 * ramp(m.edgeDensity, 0.02, 0.20) +
      0.45 * ramp(m.coverage, 0.003, 0.07);
    var finish = 0.80 * ramp(m.coverage, 0.008, 0.12) +
      0.70 * ramp(m.activeCells, 3, 24) +
      0.50 * ramp(workStrokes, 4, 16);
    var score = Math.max(1, Math.min(10, Math.round(comp + tone + stroke + finish)));
    return {
      score: score,
      empty: false,
      breakdown: [
        { label: 'Компоновка', value: pointText(comp) + ' / 2' },
        { label: 'Тон', value: pointText(tone) + ' / 3' },
        { label: 'Штрих и детализация', value: pointText(stroke) + ' / 3' },
        { label: 'Завершённость', value: pointText(finish) + ' / 2' }
      ],
      chips: [
        { name: 'Покрытие', value: Math.round(m.coverage * 100) + '%' },
        { name: 'Штрихов', value: String(workStrokes) },
        { name: 'Тон', value: m.tonesUsed + '/16' },
        { name: 'Детализация', value: Math.round(m.edgeDensity * 100) + '%' }
      ],
      verdict: FIGURE_VERDICTS[score] || FIGURE_VERDICTS[1]
    };
  }

  function scoreComposition() {
    var m = analyzeCanvas();
    var s = currentStats();
    var labels = [
      { label: 'Компоновка и баланс', max: 3 },
      { label: 'Объём и тон', max: 3 },
      { label: 'Построение и штриховка', max: 2 },
      { label: 'Завершённость', max: 2 }
    ];
    if (!m.ink) return emptyResult(labels, ['Покрытие', 'Штрихов', 'Баланс']);
    var workStrokes = s.pencilStrokes + s.lineStrokes;
    var lineLen = s.pencilLength + s.lineLength;
    var tones = paintTonesHist(m);
    var t = gradeTones(s);
    var toneGroups = toneCount(tones) / 3;
    var tonalSpread = clamp01(m.tonesUsed / 8);
    var gradeScore = clamp01(t.count / 3);
    var contrast = clamp01((m.coreShare || 0) / 0.55);
    var comp = 0.80 * clamp01(1 - ramp(m.centerOffset, 0.12, 0.55)) +
      0.85 * rangeScore(m.maxDim, 0.45, 0.94, 0.32) +
      0.75 * balanceOf(m.quadrants) +
      0.60 * ramp(m.activeCells, 4, 28);
    var tone = 0.90 * toneGroups + 0.90 * tonalSpread +
      0.60 * gradeScore + 0.60 * contrast;
    var build = 0.75 * ramp(workStrokes, 2, 30) +
      0.75 * ramp(lineLen / W, 0.25, 2.0) +
      0.50 * ramp(m.edgeDensity, 0.02, 0.18);
    var finish = 0.90 * ramp(m.coverage, 0.01, 0.16) +
      0.65 * ramp(m.activeCells, 4, 30) +
      0.45 * ramp(workStrokes, 4, 18);
    var score = Math.max(1, Math.min(10, Math.round(comp + tone + build + finish)));
    return {
      score: score,
      empty: false,
      breakdown: [
        { label: 'Компоновка и баланс', value: pointText(comp) + ' / 3' },
        { label: 'Объём и тон', value: pointText(tone) + ' / 3' },
        { label: 'Построение и штриховка', value: pointText(build) + ' / 2' },
        { label: 'Завершённость', value: pointText(finish) + ' / 2' }
      ],
      chips: [
        { name: 'Покрытие', value: Math.round(m.coverage * 100) + '%' },
        { name: 'Штрихов', value: String(workStrokes) },
        { name: 'Баланс', value: Math.round(balanceOf(m.quadrants) * 100) + '%' },
        { name: 'Детализация', value: Math.round(m.edgeDensity * 100) + '%' }
      ],
      verdict: COMPOSITION_VERDICTS[score] || COMPOSITION_VERDICTS[1]
    };
  }

  function scorePainting() {
    var m = analyzeCanvas();
    var s = currentStats();
    var labels = [
      { label: 'Композиция', max: 2 },
      { label: 'Колорит', max: 3 },
      { label: 'Техника', max: 3 },
      { label: 'Завершённость', max: 2 }
    ];
    if (!m.ink) return emptyResult(labels, ['Цветов', 'Мазков', 'Тонов']);
    var colorCount = Object.keys(s.colors).length;
    var modesCount = Object.keys(s.waterModes).length;
    var tones = paintTonesHist(m);
    var tonesN = toneCount(tones);
    var actualHues = m.hueCount || 0;
    /* Живопись оцениваем строже: мало покрытия и 1–2 цвета — это ещё не натюрморт. */
    var comp = 0.85 * ramp(m.coverage, 0.03, 0.38) +
      0.55 * rangeScore(m.maxDim, 0.55, 0.96, 0.25) +
      0.35 * clamp01(1 - ramp(m.centerOffset, 0.10, 0.50)) +
      0.25 * balanceOf(m.quadrants);
    var color = 1.20 * clamp01((actualHues - 1) / 6) +
      0.60 * ramp(m.saturation || 0, 0.12, 0.55) +
      0.65 * ramp(tonesN, 1, 3) +
      0.55 * ramp(colorCount, 1, 5) +
      0.40 * ramp(m.tonesUsed, 2, 8);
    var tech = 0.85 * ramp(s.brushStrokes, 6, 45) +
      0.55 * ramp(s.brushLength / W, 1.0, 5.0) +
      0.50 * ramp(modesCount, 0, 3) +
      0.55 * ramp(m.semiShare, 0.10, 0.40) +
      0.45 * ramp(m.edgeDensity, 0.03, 0.18);
    var finish = 0.95 * ramp(m.coverage, 0.05, 0.42) +
      0.65 * ramp(m.activeCells, 8, 42) +
      0.40 * ramp(s.brushStrokes, 8, 30);
    var total = comp + color + tech + finish;
    if (m.coverage < 0.05) total = Math.min(total, 2);
    else if (m.coverage < 0.14 && actualHues < 3) total = Math.min(total, 4);
    if (s.brushStrokes < 5) total = Math.min(total, 3);
    var score = Math.max(1, Math.min(10, Math.round(total)));
    return {
      score: score,
      empty: false,
      breakdown: [
        { label: 'Композиция', value: pointText(comp) + ' / 2' },
        { label: 'Колорит', value: pointText(color) + ' / 3' },
        { label: 'Техника', value: pointText(tech) + ' / 3' },
        { label: 'Завершённость', value: pointText(finish) + ' / 2' }
      ],
      chips: [
        { name: 'Цветов', value: String(Math.max(actualHues, colorCount ? 1 : 0)) },
        { name: 'Мазков', value: String(s.brushStrokes) },
        { name: 'Покрытие', value: Math.round(m.coverage * 100) + '%' },
        { name: 'Тонов', value: String(tonesN) }
      ],
      verdict: PAINTING_VERDICTS[score] || PAINTING_VERDICTS[1]
    };
  }

  function scoreCurrent() {
    var mode = activeMode();
    var task = activeTask();
    if (hasReference(task)) {
      var r = scoreBoard();
      if (!r) return null;
      return {
        score: r.score,
        empty: r.empty,
        breakdown: [
          { label: 'Виды', value: r.filled + ' / ' + r.total },
          { label: 'Совпадение', value: r.avgMatch + '%' },
          { label: 'Лишние линии', value: r.extraPenalty ? '−1' : 'нет' },
          { label: 'Штраф', value: r.allPenalty ? '−' + r.allPenalty : '0' }
        ],
        chips: r.views.map(function (v) {
          return {
            name: v.name,
            value: v.empty ? '—' : Math.round(v.f1 * 100) + '%',
            empty: v.empty
          };
        }),
        verdict: verdictText(r)
      };
    }
    if (mode.id === 'zhivopis') return scorePainting();
    if (mode.id === 'risunok') return scoreFigure();
    return scoreComposition();
  }

  function hideVerdict() {
    if (verdict) verdict.hidden = true;
  }

  function showVerdict(res) {
    var task = activeTask();
    if (!verdict || !res) return;
    verdictScore.textContent = String(res.score);
    verdictEyebrow.textContent = 'Проверено · билет № ' + task.num + ' · ' + task.name;
    verdictTextNode.textContent = res.verdict || verdictText(res);

    verdictBreak.innerHTML = (res.breakdown || []).map(function (item) {
      return '<div><dt>' + item.label + '</dt><dd>' + item.value + '</dd></div>';
    }).join('');

    verdictViews.innerHTML = (res.chips || []).map(function (item) {
      return '<span class="vchip' + (item.empty ? ' is-empty' : '') + '">' +
        item.name + ' <b>' + item.value + '</b></span>';
    }).join('');

    verdict.hidden = false;
    saveBest(task.id, res.score);
    announce('Оценка ' + res.score + ' из 10. ' + (res.verdict || verdictText(res)));
  }

  /* ============================================================
     ПРЕДМЕТЫ, БИЛЕТЫ И ЗАДАНИЯ В ИНТЕРФЕЙСЕ
     ============================================================ */

  var tabsBox = document.getElementById('subjectTabs');
  var ticketsBox = document.getElementById('tickets');
  var ticketMeta = document.getElementById('ticketMeta');
  var ticketTask = document.getElementById('ticketTask');
  var drawTicketBtn = document.getElementById('drawTicketBtn');
  var ticketCard = document.getElementById('ticketCard');
  var ticketClose = document.getElementById('ticketClose');
  var ticketBackdrop = document.getElementById('ticketBackdrop');
  var toolDrawer = document.getElementById('toolDrawer');
  var toolcaseBtn = document.getElementById('toolcaseBtn');
  var sizeRow = document.getElementById('sizeRow');
  var answerBtn = document.getElementById('answerBtn');
  var checkBtn = document.getElementById('checkBtn');
  var soonNote = document.getElementById('soonNote');
  var colorGroup = document.getElementById('colorGroup');
  var modeButtons = [];
  var taskButtons = [];

  function renderModes() {
    if (!tabsBox) return;
    tabsBox.innerHTML = MODES.map(function (mode, i) {
      return '<button type="button" class="tab" data-mode="' + i + '" ' +
        'aria-pressed="' + (i === currentMode) + '" title="' + mode.material + '">' +
        mode.name + '</button>';
    }).join('');
    modeButtons = Array.prototype.slice.call(tabsBox.querySelectorAll('.tab'));
    modeButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        activateMode(Number(button.getAttribute('data-mode')));
      });
    });
  }

  function renderTasks() {
    if (!ticketsBox) return;
    var mode = activeMode();
    if (mode.tasks.length <= 1) {
      ticketsBox.hidden = true;
      ticketsBox.innerHTML = '';
      taskButtons = [];
      return;
    }
    ticketsBox.hidden = false;
    ticketsBox.innerHTML = mode.tasks.map(function (t, i) {
      return '<button type="button" class="ticket-chip" data-task="' + i + '" ' +
        'aria-pressed="' + (i === currentTask) + '" aria-label="Билет ' + t.num + ': ' + t.name + '" ' +
        'title="' + t.name + '">' + t.num + '</button>';
    }).join('');
    taskButtons = Array.prototype.slice.call(ticketsBox.querySelectorAll('.ticket-chip'));
    taskButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        activateTask(Number(button.getAttribute('data-task')));
      });
    });
  }

  function ticketHtml(mode, task) {
    var taskText = task.task;
    var required = task.required;
    if (!taskText && hasReference(task)) {
      taskText = 'По аксонометрическому изображению объекта, выполненному в прямоугольной изометрии ' +
        'со всеми необходимыми размерами и надписями, дающими однозначное представление о данном ' +
        'объекте, на формате А3 вычертить три его проекции: вид сверху, вид спереди и вид сбоку.';
      required = 'В ортогональных проекциях с помощью линий видимого и невидимого контура ' +
        'изобразить все элементы объекта в соответствии с размерами, указанными в аксонометрии, ' +
        'без их нанесения на чертеже. Провести осевые линии, вычертить рамку 5 мм со всех сторон.';
    }
    var html = '<div class="ticket__sub">для вступительного испытания по этапу «' +
      mode.name + '» дисциплины «Творчество»</div>';
    var title = task.name;
    if (hasReference(task) && task.dims) title += ' · ' + task.dims;
    html += '<div class="ticket__name">' + title + '</div>';
    if (taskText) {
      html += '<p><b class="tt-label">ЗАДАЧА:</b> ' + taskText + '</p>';
    }
    if (required) {
      html += '<p><b class="tt-label">ТРЕБУЕТСЯ:</b> ' + required + '</p>';
    }
    html += '<p><b class="tt-label">МАТЕРИАЛ:</b> ' + mode.material + '</p>';
    return html;
  }

  function renderTaskInfo() {
    var mode = activeMode();
    var task = activeTask();
    var scored = hasReference(task);

    modeButtons.forEach(function (button, i) {
      button.setAttribute('aria-pressed', String(i === currentMode));
    });
    taskButtons.forEach(function (button, i) {
      button.setAttribute('aria-pressed', String(i === currentTask));
    });

    if (ticketMeta) ticketMeta.textContent = 'Экзаменационный билет № ' + task.num;
    if (ticketTask) ticketTask.innerHTML = ticketHtml(mode, task);
    if (sideTitle) sideTitle.textContent = mode.name;
    if (sideSub) sideSub.textContent = mode.code + ' · вариант ' + task.num + (task.dims ? ' · ' + task.dims : '');
    if (answerBtn) answerBtn.hidden = !scored;
    if (checkBtn) checkBtn.hidden = false;
    if (soonNote) soonNote.hidden = true;
    board.setAttribute('aria-label', 'Лист для предмета «' + mode.name + '»');
  }

  function setTicketOpen(open) {
    if (!ticketCard || !drawTicketBtn) return;
    var show = Boolean(open);
    ticketCard.hidden = !show;
    if (ticketBackdrop) ticketBackdrop.hidden = !show;
    document.body.classList.toggle('is-ticket-open', show);
    if (show) {
      try { ticketCard.scrollTop = 0; } catch (error) { /* ок */ }
    }
    drawTicketBtn.setAttribute('aria-expanded', String(show));
    drawTicketBtn.textContent = show ? 'Скрыть билет' : 'Вытянуть билет';
  }

  function closeTicket() {
    if (!ticketCard || ticketCard.hidden) return;
    setTicketOpen(false);
    announce('Билет скрыт');
  }

  if (drawTicketBtn && !drawTicketBtn.__bound) {
    drawTicketBtn.__bound = true;
    drawTicketBtn.addEventListener('click', function () {
      var open = ticketCard ? ticketCard.hidden : false;
      setTicketOpen(open);
      announce(open ? 'Билет открыт' : 'Билет скрыт');
    });
  }
  if (ticketClose && !ticketClose.__bound) {
    ticketClose.__bound = true;
    ticketClose.addEventListener('click', closeTicket);
  }
  if (ticketBackdrop && !ticketBackdrop.__bound) {
    ticketBackdrop.__bound = true;
    ticketBackdrop.addEventListener('click', closeTicket);
  }

  function boardHasInk() {
    var data = ctx.getImageData(0, 0, W, H).data;
    for (var i = 3; i < data.length; i += 4) {
      if (data[i] > 20) return true;
    }
    return false;
  }

  function saveSnapshot() {
    var key = snapshotKey();
    if (boardHasInk()) {
      try { snapshots[key] = board.toDataURL('image/png'); } catch (error) { /* ок */ }
    } else {
      delete snapshots[key];
    }
  }

  function restoreSnapshot() {
    var key = snapshotKey();
    if (!snapshots[key]) return;
    var img = new Image();
    img.onload = function () {
      if (snapshotKey() !== key) return;
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(img, 0, 0, W, H);
    };
    img.src = snapshots[key];
  }

  function activateTask(index, opts) {
    opts = opts || {};
    var mode = activeMode();
    if (index < 0 || index >= mode.tasks.length) return;
    if (index === currentTask && !opts.force) return;

    if (!opts.force) saveSnapshot();
    currentTask = index;
    applySheetSize();
    drawAnswer(false);
    hideVerdict();
    drawPaper();
    renderTasks();
    renderTaskInfo();
    setTicketOpen(false);
    ctx.clearRect(0, 0, W, H);
    pctx.clearRect(0, 0, W, H);
    restoreSnapshot();
    resetZoom(true);
    fitSheet();
    try { window.localStorage.setItem('blank:v1:drawing:task:' + mode.id, activeTask().id); } catch (error) { /* ок */ }
    if (!opts.quiet) announce('Билет ' + activeTask().num + ': ' + activeTask().name);
  }

  function activateMode(index, opts) {
    opts = opts || {};
    if (index < 0 || index >= MODES.length) return;
    if (index === currentMode && !opts.force) return;

    if (!opts.force) saveSnapshot();
    currentMode = index;
    var mode = activeMode();
    currentTask = 0;
    try {
      var saved = window.localStorage.getItem('blank:v1:drawing:task:' + mode.id);
      if (saved) {
        for (var i = 0; i < mode.tasks.length; i++) {
          if (mode.tasks[i].id === saved) { currentTask = i; break; }
        }
      }
    } catch (error) { /* ок */ }

    applySheetSize();
    applyModeTools(opts.quiet);
    drawAnswer(false);
    hideVerdict();
    drawPaper();
    renderModes();
    renderTasks();
    renderTaskInfo();
    setTicketOpen(false);
    ctx.clearRect(0, 0, W, H);
    pctx.clearRect(0, 0, W, H);
    restoreSnapshot();
    resetZoom(true);
    fitSheet();
    try { window.localStorage.setItem(MODE_KEY, mode.id); } catch (error) { /* ок */ }
    if (!opts.quiet) announce('Предмет: ' + mode.name + '. ' + mode.material);
  }

  /* ============================================================
     ЭКРАН ВЫБОРА: ПРЕДМЕТ (вместо годов) + ВАРИАНТ (билет)
     ============================================================ */

  function renderPicker() {
    if (!pickSubjectsBox || !pickVariantsBox) return;
    pickSubjectsBox.innerHTML = MODES.map(function (mode, i) {
      return '<button type="button" class="pick-chip" data-pick-mode="' + i + '" ' +
        'aria-pressed="' + (i === pickMode) + '" title="' + mode.material + '">' + mode.name + '</button>';
    }).join('');
    var mode = MODES[pickMode] || MODES[0];
    if (pickTask < 0 || pickTask >= mode.tasks.length) pickTask = 0;
    pickVariantsBox.innerHTML = mode.tasks.map(function (task, i) {
      return '<button type="button" class="pick-variant" data-pick-task="' + i + '" ' +
        'aria-pressed="' + (i === pickTask) + '" title="' + task.name + '">' + task.num + '</button>';
    }).join('');
    var task = mode.tasks[pickTask] || mode.tasks[0];
    if (pickLegend) {
      pickLegend.innerHTML = '<b>' + task.name + '</b>' +
        (task.meta ? ' · ' + task.meta : (task.dims ? ' · ' + task.dims : ''));
    }
  }

  function showPicker() {
    if (!picker || !workbench) return;
    saveSnapshot();
    pickMode = currentMode;
    pickTask = currentTask;
    if (focusOn()) setFocus(false);
    hideVerdict();
    picker.hidden = false;
    workbench.hidden = true;
    document.body.classList.remove('is-sheet');
    renderPicker();
  }

  function openWorkspace() {
    if (!picker || !workbench) return;
    picker.hidden = true;
    workbench.hidden = false;
    document.body.classList.remove('is-sheet');
    activateMode(pickMode, { force: true, quiet: true });
    activateTask(pickTask, { force: true, quiet: true });
    fitSheet();
    announce('Открыт лист: ' + activeMode().name + ', вариант ' + activeTask().num);
  }

  function bindPickerUI() {
    if (pickSubjectsBox && !pickSubjectsBox.__bound) {
      pickSubjectsBox.__bound = true;
      pickSubjectsBox.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-pick-mode]') : null;
        if (!btn) return;
        pickMode = Number(btn.getAttribute('data-pick-mode')) || 0;
        pickTask = 0;
        renderPicker();
      });
    }
    if (pickVariantsBox && !pickVariantsBox.__bound) {
      pickVariantsBox.__bound = true;
      pickVariantsBox.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-pick-task]') : null;
        if (!btn) return;
        pickTask = Number(btn.getAttribute('data-pick-task')) || 0;
        renderPicker();
      });
    }
    if (pickStart && !pickStart.__bound) {
      pickStart.__bound = true;
      pickStart.addEventListener('click', openWorkspace);
    }
    if (changePick && !changePick.__bound) {
      changePick.__bound = true;
      changePick.addEventListener('click', showPicker);
    }
  }

  /* ============================================================
     ИНСТРУМЕНТЫ И РИСОВАНИЕ
     ============================================================ */

  var CONFIG = {
    /* Только базовые краски: остальные цвета получаются смешиванием. */
    palette: [
      { hex: '#F7F5EC', name: 'Белила' },
      { hex: '#E6BE2E', name: 'Жёлтая' },
      { hex: '#C0392B', name: 'Красная' },
      { hex: '#2B5F9E', name: 'Синяя' },
      { hex: '#23231F', name: 'Сажа' }
    ],
    defaultColor: '#2B5F9E',
    sizes: {
      pencil: { value: 3, min: 1, max: 24, presets: [2, 3, 5] },
      eraser: { value: 14, min: 4, max: 50, presets: [8, 14, 22] },
      line: { value: 2, min: 1, max: 24, presets: [1, 2, 3] },
      brush: { value: 12, min: 2, max: 48, presets: [6, 12, 20] }
    },
    presetKeys: ['s', 'm', 'l'],
    palmAfterPenMs: 1200,
    smoothing: { minStep: 0.35, sharpCos: 0.5 }
  };

  /* Тона по шкале твёрдости: 2М≈2B, М≈B, ТМ≈HB, Т≈H, 2Т≈2H. */
  var PENCIL_GRADES = {
    '2M': { label: '2М', hb: '2B', rgb: [30, 30, 27], width: 1.16, base: 0.72, pattern: 0.75, speck: 210 },
    'M': { label: 'М', hb: 'B', rgb: [37, 37, 33], width: 1.10, base: 0.63, pattern: 0.70, speck: 175 },
    'TM': { label: 'ТМ', hb: 'HB', rgb: [48, 48, 44], width: 1.02, base: 0.54, pattern: 0.64, speck: 140 },
    'T': { label: 'Т', hb: 'H', rgb: [66, 66, 61], width: 0.96, base: 0.42, pattern: 0.54, speck: 100 },
    '2T': { label: '2Т', hb: '2H', rgb: [88, 88, 82], width: 0.90, base: 0.34, pattern: 0.44, speck: 65 }
  };

  function pencilGrade() {
    return PENCIL_GRADES[state.pencilGrade] || PENCIL_GRADES.TM;
  }

  var state = {
    tool: null,
    sizes: {
      pencil: CONFIG.sizes.pencil.value,
      eraser: CONFIG.sizes.eraser.value,
      line: CONFIG.sizes.line.value,
      brush: CONFIG.sizes.brush.value
    },
    color: CONFIG.defaultColor,
    water: 'normal',
    pencilGrade: 'TM'
  };

  var activeId = null;
  var startPt = null;
  var lastPt = null;
  var lastMid = null;
  var nowPt = null;
  var prevDirX = 0;
  var prevDirY = 0;
  var penActive = false;
  var penSeenAt = -1e9;

  var STORAGE_KEY = 'blank:v1:drawing:settings3';
  var VALID_TOOLS = { pencil: true, eraser: true, line: true, brush: true };

  function isHex(value) {
    return /^#[0-9a-f]{6}$/i.test(String(value || ''));
  }

  function clampFor(tool, value) {
    var config = CONFIG.sizes[tool] || CONFIG.sizes.pencil;
    var number = Math.round(Number(value));
    if (!isFinite(number)) return config.value;
    return Math.max(config.min, Math.min(config.max, number));
  }

  function restoreSettings() {
    var data = null;
    try {
      data = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
    } catch (error) {
      data = null;
    }
    if (!data || typeof data !== 'object') return;
    if (isHex(data.color)) {
      var savedColor = String(data.color).toLowerCase();
      var isBaseColor = CONFIG.palette.some(function (item) {
        return item.hex.toLowerCase() === savedColor;
      });
      if (isBaseColor) state.color = savedColor;
    }
    if (data.water === 'dry' || data.water === 'normal' || data.water === 'wet') {
      state.water = data.water;
    }
    if (PENCIL_GRADES[data.pencilGrade]) state.pencilGrade = data.pencilGrade;
    if (data.sizes && typeof data.sizes === 'object') {
      ['pencil', 'eraser', 'line', 'brush'].forEach(function (tool) {
        state.sizes[tool] = clampFor(tool, data.sizes[tool]);
      });
    }
  }

  function snapshot() {
    return {
      tool: state.tool,
      size: activeSize(),
      color: state.color,
      water: state.water,
      pencilGrade: state.pencilGrade,
      mode: activeMode().id,
      task: activeTask().id,
      focus: focusOn()
    };
  }

  function commit() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        tool: state.tool,
        sizes: state.sizes,
        color: state.color,
        water: state.water,
        pencilGrade: state.pencilGrade
      }));
    } catch (error) { /* хранилище недоступно — рисуем дальше */ }
    if (window.CustomEvent) {
      document.dispatchEvent(new window.CustomEvent('drawing:change', { detail: snapshot() }));
    }
  }

  function isPhoneLayout() {
    try {
      return window.matchMedia('(max-width: 900px), (max-height: 520px) and (pointer: coarse)').matches;
    } catch (error) {
      return window.innerWidth <= 900;
    }
  }

  function shouldRotateSheet() {
    /* Обычный режим не трогаем: там лист всегда альбомный и без поворота.
       В полноэкранном режиме на телефоне лист поворачивается в книжный,
       пока телефон держат вертикально, и остаётся альбомным в горизонтали. */
    if (!focusOn() || !isPhoneLayout()) return false;
    return W > H && window.innerHeight > window.innerWidth;
  }

  function pxScale() {
    var rect = board.getBoundingClientRect();
    if (shouldRotateSheet()) return rect.height > 0 ? W / rect.height : 1;
    return rect.width > 0 ? W / rect.width : 1;
  }

  function pointOf(event) {
    var rect = board.getBoundingClientRect();
    if (shouldRotateSheet()) {
      var sx = event.clientX - rect.left;
      var sy = event.clientY - rect.top;
      return {
        x: rect.height > 0 ? (sy / rect.height) * W : 0,
        y: rect.width > 0 ? H - (sx / rect.width) * H : 0
      };
    }
    var kx = rect.width > 0 ? W / rect.width : 1;
    var ky = rect.height > 0 ? H / rect.height : 1;
    return {
      x: (event.clientX - rect.left) * kx,
      y: (event.clientY - rect.top) * ky
    };
  }

  function activeSize() {
    return state.sizes[state.tool] || CONFIG.sizes.pencil.value;
  }

  function pressureOf(event) {
    if (event && event.pointerType === 'pen' && event.pressure > 0) {
      return Math.max(0.15, Math.min(1, event.pressure));
    }
    return 0.5;
  }

  /* ---------- процедурные текстуры графита и ластика ---------- */

  var graphiteTiles = {};
  var eraserTile = null;
  var currentPoints = [];
  var currentRealPressure = false;
  var lastErasePt = null;

  function makeGraphiteTile(gradeKey) {
    var params = PENCIL_GRADES[gradeKey] || PENCIL_GRADES.TM;
    var rgb = params.rgb;
    var size = 96;
    var canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    var g = canvas.getContext('2d');
    var img = g.createImageData(size, size);
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var i = (y * size + x) * 4;
        var alpha = 0.86 + Math.random() * 0.14;
        /* Шероховатость бумаги: редкие светлые «пропуски» грифеля. */
        if (Math.random() < 0.11) alpha *= 0.22 + Math.random() * 0.4;
        img.data[i] = rgb[0];
        img.data[i + 1] = rgb[1];
        img.data[i + 2] = rgb[2];
        img.data[i + 3] = Math.round(Math.min(1, alpha) * 255);
      }
    }
    g.putImageData(img, 0, 0);
    /* Мелкие крупинки графита: у мягких карандашей их больше. */
    var dark = Math.max(0, Math.round(rgb[0] * 0.78)) + ',' +
      Math.max(0, Math.round(rgb[1] * 0.78)) + ',' +
      Math.max(0, Math.round(rgb[2] * 0.78));
    for (var s = 0; s < params.speck; s++) {
      g.fillStyle = 'rgba(' + dark + ',' + (0.16 + Math.random() * 0.3).toFixed(2) + ')';
      g.fillRect(Math.random() * size, Math.random() * size,
        1 + Math.random() * 1.2, 1 + Math.random() * 1.2);
    }
    return canvas;
  }

  function graphiteTileFor(gradeKey) {
    var key = PENCIL_GRADES[gradeKey] ? gradeKey : 'TM';
    if (!graphiteTiles[key]) graphiteTiles[key] = makeGraphiteTile(key);
    return graphiteTiles[key];
  }

  function makeEraserTile() {
    var size = 128;
    var canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    var g = canvas.getContext('2d');
    var img = g.createImageData(size, size);
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var dx = (x + 0.5) / size * 2 - 1;
        var dy = (y + 0.5) / size * 2 - 1;
        var r = Math.hypot(dx, dy);
        var ang = Math.atan2(dy, dx);
        var edge = 0.86 + 0.045 * Math.sin(ang * 5 + 1.7) + 0.035 * Math.sin(ang * 9 + 0.4);
        var alpha = 0;
        if (r < edge) {
          var fade = r > edge - 0.2 ? Math.max(0, (edge - r) / 0.2) : 1;
          alpha = fade * (0.84 + Math.random() * 0.16);
          if (Math.random() < 0.06) alpha *= 0.4;
        }
        var i = (y * size + x) * 4;
        img.data[i] = 255;
        img.data[i + 1] = 255;
        img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(alpha * 255);
      }
    }
    g.putImageData(img, 0, 0);
    return canvas;
  }

  function ensureTiles() {
    if (!eraserTile) eraserTile = makeEraserTile();
  }

  function tracePolygon(target, pts) {
    if (!pts || pts.length < 2) return false;
    target.beginPath();
    target.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length - 1; i++) {
      var xc = (pts[i][0] + pts[i + 1][0]) / 2;
      var yc = (pts[i][1] + pts[i + 1][1]) / 2;
      target.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
    }
    var last = pts[pts.length - 1];
    target.lineTo(last[0], last[1]);
    target.closePath();
    return true;
  }

  function strokeOutline(points, tool, realPressure) {
    var pf = window.perfectFreehand;
    if (!pf || typeof pf.getStroke !== 'function' || !points.length) return [];
    var base = state.sizes[tool] * pxScale();
    var options;
    if (tool === 'brush') {
      options = {
        size: base,
        thinning: 0.5,
        smoothing: 0.65,
        streamline: 0.5,
        simulatePressure: !realPressure,
        start: { taper: base * 0.35 },
        end: { taper: base * 0.55 }
      };
    } else {
      var grade = pencilGrade();
      base *= grade.width;
      options = {
        size: base,
        thinning: 0.52,
        smoothing: 0.56,
        streamline: 0.42,
        simulatePressure: !realPressure,
        start: { taper: base * 0.7 },
        end: { taper: base * 1.15 }
      };
    }
    return pf.getStroke(points, options);
  }

  function drawPencilStroke(target, outline) {
    if (!outline || !outline.length) return;
    var grade = pencilGrade();
    var tile = graphiteTileFor(state.pencilGrade);
    target.save();
    target.globalCompositeOperation = 'source-over';
    target.globalAlpha = 1;
    if (!tracePolygon(target, outline)) {
      target.restore();
      return;
    }
    target.fillStyle = 'rgba(' + grade.rgb.join(',') + ',' + grade.base.toFixed(2) + ')';
    target.fill();
    var pattern = target.createPattern(tile, 'repeat');
    if (pattern) {
      target.globalAlpha = grade.pattern;
      target.fillStyle = pattern;
      target.fill();
    }
    target.restore();
  }

  function drawBrushStroke(target, outline) {
    if (!outline || !outline.length) return;
    target.save();
    target.globalCompositeOperation = 'source-over';
    target.globalAlpha = 0.82;
    target.fillStyle = state.color;
    if (tracePolygon(target, outline)) target.fill();
    target.restore();
  }

  function renderFreehandStroke(target, points, tool, realPressure) {
    var outline = strokeOutline(points, tool, realPressure);
    if (tool === 'brush') drawBrushStroke(target, outline);
    else drawPencilStroke(target, outline);
  }

  function appendPoint(points, event) {
    var p = pointOf(event);
    var last = points[points.length - 1];
    if (last && Math.hypot(last[0] - p.x, last[1] - p.y) < 0.35) return;
    points.push([p.x, p.y, pressureOf(event)]);
  }

  /* ---------- акварель: мягкие штампы, лессировки и влажность ---------- */

  var waterMask = null;
  var waterTints = {};
  var waterCanvas = null;
  var waterCtx = null;
  var lastWaterPt = null;
  var currentPressure = 0.5;
  var waterBounds = null;

  var WATER_PRESETS = {
    dry: { opacity: 1.0, spacing: 0.24, scale: 0.90, stampAlpha: 0.95, halo: 0, jitter: 0.14, dabs: 2, edge: 0.5, mottle: 0.30, grain: 0.03 },
    normal: { opacity: 0.98, spacing: 0.15, scale: 1.05, stampAlpha: 0.94, halo: 0, jitter: 0.16, dabs: 3, edge: 0.5, mottle: 0.22, grain: 0.015 },
    wet: { opacity: 0.82, spacing: 0.11, scale: 1.22, stampAlpha: 0.86, halo: 0.035, jitter: 0.22, dabs: 4, edge: 0.55, mottle: 0.16, grain: 0.008 }
  };
  var WATER_NAMES = { dry: 'Сухо', normal: 'Обычно', wet: 'Мокро' };

  function waterPreset() {
    return WATER_PRESETS[state.water] || WATER_PRESETS.normal;
  }

  function noteWaterBounds(x, y, r) {
    if (!waterBounds) {
      waterBounds = { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r };
      return;
    }
    if (x - r < waterBounds.minX) waterBounds.minX = x - r;
    if (y - r < waterBounds.minY) waterBounds.minY = y - r;
    if (x + r > waterBounds.maxX) waterBounds.maxX = x + r;
    if (y + r > waterBounds.maxY) waterBounds.maxY = y + r;
  }

  function makeWaterMask() {
    var size = 128;
    var canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    var g = canvas.getContext('2d');
    var img = g.createImageData(size, size);
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var dx = (x + 0.5) / size * 2 - 1;
        var dy = (y + 0.5) / size * 2 - 1;
        var r = Math.hypot(dx, dy);
        var ang = Math.atan2(dy, dx);
        var edge = 0.86 + 0.055 * Math.sin(ang * 4 + 0.8) +
          0.04 * Math.sin(ang * 7 + 2.1) + 0.025 * Math.sin(ang * 11 + 0.3);
        var alpha = 0;
        if (r < edge) {
          var soft = r > edge * 0.72 ? (edge - r) / (edge * 0.28) : 1;
          soft = Math.max(0, Math.min(1, soft));
          alpha = Math.pow(soft, 0.72);
        }
        var i = (y * size + x) * 4;
        img.data[i] = 255;
        img.data[i + 1] = 255;
        img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(alpha * 255);
      }
    }
    g.putImageData(img, 0, 0);
    return canvas;
  }

  /* Плавные «облака» пигмента для неравномерности заливки. */
  var cloudField = null;
  function ensureCloudField() {
    if (cloudField) return;
    var size = 96, cells = 12;
    var grid = [];
    for (var gy = 0; gy < cells; gy++) {
      grid.push([]);
      for (var gx = 0; gx < cells; gx++) grid[gy].push(0.62 + Math.random() * 0.38);
    }
    function smooth(t) { return t * t * (3 - 2 * t); }
    cloudField = new Float32Array(size * size);
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var fx = x / size * cells, fy = y / size * cells;
        var ix = Math.floor(fx), iy = Math.floor(fy);
        var tx = smooth(fx - ix), ty = smooth(fy - iy);
        var x1 = (ix + 1) % cells, y1 = (iy + 1) % cells;
        var a = grid[iy][ix], b = grid[iy][x1];
        var c = grid[y1][ix], d = grid[y1][x1];
        var top = a + (b - a) * tx;
        var bot = c + (d - c) * tx;
        cloudField[y * size + x] = top + (bot - top) * ty;
      }
    }
  }

  function sampleCloud(x, y) {
    var size = 96;
    var xi = ((Math.floor(x) % size) + size) % size;
    var yi = ((Math.floor(y) % size) + size) % size;
    return cloudField[yi * size + xi];
  }

  function ensureWaterResources() {
    if (!waterMask) waterMask = makeWaterMask();
    if (!waterCanvas || waterCanvas.width !== W || waterCanvas.height !== H) {
      waterCanvas = document.createElement('canvas');
      waterCanvas.width = W;
      waterCanvas.height = H;
      waterCtx = waterCanvas.getContext('2d', { willReadFrequently: true });
    }
  }

  function waterTint(color) {
    ensureWaterResources();
    if (waterTints[color]) return waterTints[color];
    var canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    var g = canvas.getContext('2d');
    g.drawImage(waterMask, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, 128, 128);
    waterTints[color] = canvas;
    return canvas;
  }

  function stampWater(point, pressure) {
    ensureWaterResources();
    var preset = waterPreset();
    var tint = waterTint(state.color);
    var diameter = activeSize() * pxScale();
    var pf = 0.78 + pressure * 0.44;
    var radius = diameter / 2 * preset.scale * pf *
      (1 - preset.jitter + Math.random() * preset.jitter * 2);
    noteWaterBounds(point.x, point.y, radius * 1.45);

    waterCtx.save();
    waterCtx.globalCompositeOperation = 'source-over';
    waterCtx.translate(point.x, point.y);
    waterCtx.rotate(Math.random() * Math.PI * 2);
    if (preset.halo > 0) {
      waterCtx.globalAlpha = preset.halo;
      var halo = radius * 1.3;
      waterCtx.drawImage(tint, -halo, -halo, halo * 2, halo * 2);
    }
    var dabs = preset.dabs || 1;
    for (var k = 0; k < dabs; k++) {
      var rr = radius * (k === 0 ? 1 : 0.7 + Math.random() * 0.3);
      var ox = k === 0 ? 0 : (Math.random() - 0.5) * radius * 0.5;
      var oy = k === 0 ? 0 : (Math.random() - 0.5) * radius * 0.5;
      waterCtx.globalAlpha = preset.stampAlpha * (k === 0 ? 1 : 0.8);
      waterCtx.drawImage(tint, ox - rr, oy - rr, rr * 2, rr * 2);
    }
    waterCtx.restore();
  }

  /* Тёмный край высохшей акварели: усиливаем пигмент у границы мазка. */
  function enhanceWaterEdges(preset) {
    if (!waterBounds || !waterCtx) return;
    var x0 = Math.max(0, Math.floor(waterBounds.minX));
    var y0 = Math.max(0, Math.floor(waterBounds.minY));
    var x1 = Math.min(W, Math.ceil(waterBounds.maxX));
    var y1 = Math.min(H, Math.ceil(waterBounds.maxY));
    var w = x1 - x0, h = y1 - y0;
    if (w < 2 || h < 2) return;
    var img;
    try { img = waterCtx.getImageData(x0, y0, w, h); } catch (error) { return; }
    var data = img.data;
    var n = w * h;
    var src = new Float32Array(n);
    var tmp = new Float32Array(n);
    var blur = new Float32Array(n);
    var i;
    for (i = 0; i < n; i++) src[i] = data[i * 4 + 3] / 255;

    var rad = Math.max(3, Math.min(14, Math.round(activeSize() * pxScale() * 0.24)));
    var count = rad * 2 + 1;
    var x, y, sum;
    for (y = 0; y < h; y++) {
      var row = y * w;
      sum = 0;
      for (var kx = -rad; kx <= rad; kx++) {
        var xx = kx < 0 ? 0 : (kx >= w ? w - 1 : kx);
        sum += src[row + xx];
      }
      for (x = 0; x < w; x++) {
        tmp[row + x] = sum / count;
        var addX = x + rad + 1; if (addX >= w) addX = w - 1;
        var remX = x - rad; if (remX < 0) remX = 0;
        sum += src[row + addX] - src[row + remX];
      }
    }
    for (x = 0; x < w; x++) {
      sum = 0;
      for (var ky = -rad; ky <= rad; ky++) {
        var yy = ky < 0 ? 0 : (ky >= h ? h - 1 : ky);
        sum += tmp[yy * w + x];
      }
      for (y = 0; y < h; y++) {
        blur[y * w + x] = sum / count;
        var addY = y + rad + 1; if (addY >= h) addY = h - 1;
        var remY = y - rad; if (remY < 0) remY = 0;
        sum += tmp[addY * w + x] - tmp[remY * w + x];
      }
    }

    ensureCloudField();
    var strength = preset.edge || 1;
    var mottle = preset.mottle === undefined ? 0.85 : preset.mottle;
    var grainAmt = preset.grain === undefined ? 0.05 : preset.grain;
    var cloudScale = 14.5 / Math.max(8, activeSize() * pxScale());
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = y * w + x;
        var a = src[i];
        if (a <= 0.004) continue;
        var rim = Math.max(0, a - blur[i]) / (a + 0.06);
        var cloud = sampleCloud((x0 + x) * cloudScale, (y0 + y) * cloudScale);
        var interior = 1 - mottle * (1 - cloud);
        var grain = 1 - grainAmt * Math.random();
        var base = a * interior * grain;
        var boost = Math.min(2.8, rim * strength * 3.2) * (0.62 + cloud * 0.6);
        var boosted = base * (1 + boost);
        data[i * 4 + 3] = Math.round(Math.min(1, boosted) * 255);
      }
    }
    waterCtx.putImageData(img, x0, y0);
  }

  function waterSegment(a, b, pressure) {
    var diameter = activeSize() * pxScale();
    var step = Math.max(2, diameter * waterPreset().spacing);
    var dist = Math.hypot(b.x - a.x, b.y - a.y);
    var n = Math.max(1, Math.ceil(dist / step));
    for (var i = 1; i <= n; i++) {
      var t = i / n;
      stampWater({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, pressure);
    }
  }

  function renderWaterPreview() {
    pctx.clearRect(0, 0, W, H);
    pctx.save();
    pctx.globalCompositeOperation = 'source-over';
    pctx.globalAlpha = waterPreset().opacity;
    pctx.drawImage(waterCanvas, 0, 0);
    pctx.restore();
  }

  function beginWaterStroke(point, event) {
    ensureWaterResources();
    waterCtx.clearRect(0, 0, W, H);
    pctx.clearRect(0, 0, W, H);
    waterBounds = null;
    currentStrokeLength = 0;
    currentRealPressure = event.pointerType === 'pen' && event.pressure > 0;
    currentPressure = pressureOf(event);
    lastWaterPt = point;
    stampWater(point, currentRealPressure ? currentPressure : 0.5);
    renderWaterPreview();
  }

  function moveWaterStroke(point, event) {
    currentPressure = pressureOf(event);
    if (lastWaterPt) {
      currentStrokeLength += Math.hypot(point.x - lastWaterPt.x, point.y - lastWaterPt.y);
      waterSegment(lastWaterPt, point, currentRealPressure ? currentPressure : 0.5);
    }
    lastWaterPt = point;
    renderWaterPreview();
  }

  function finishWaterStroke(event) {
    var point = pointOf(event);
    if (!isFinite(point.x) || !isFinite(point.y)) point = lastWaterPt || nowPt;
    if (lastWaterPt) {
      currentStrokeLength += Math.hypot(point.x - lastWaterPt.x, point.y - lastWaterPt.y);
      waterSegment(lastWaterPt, point, currentRealPressure ? currentPressure : 0.5);
    }
    var preset = waterPreset();
    enhanceWaterEdges(preset);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = preset.opacity;
    ctx.drawImage(waterCanvas, 0, 0);
    ctx.restore();
    if (waterCtx) waterCtx.clearRect(0, 0, W, H);
    pctx.clearRect(0, 0, W, H);
    lastWaterPt = null;
    waterBounds = null;
  }

  /* ---------- ластик: зернистые штампы с мягким краем ---------- */

  function stampEraser(point) {
    ensureTiles();
    var diameter = activeSize() * pxScale();
    var radius = diameter / 2;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 0.95;
    ctx.translate(point.x, point.y);
    ctx.rotate(Math.random() * Math.PI * 2);
    ctx.drawImage(eraserTile, -radius, -radius, radius * 2, radius * 2);
    ctx.restore();
  }

  function eraseFrom(a, b) {
    var diameter = activeSize() * pxScale();
    var step = Math.max(1.5, diameter * 0.12);
    var dist = Math.hypot(b.x - a.x, b.y - a.y);
    var n = Math.max(1, Math.ceil(dist / step));
    for (var i = 1; i <= n; i++) {
      var t = i / n;
      stampEraser({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }

  function coalesced(event) {
    var list = null;
    if (event.getCoalescedEvents) {
      try { list = event.getCoalescedEvents(); } catch (error) { list = null; }
    }
    if (!list || !list.length) list = [event];
    return list;
  }

  function paintRulerLine(target, a, b, shift) {
    var grade = pencilGrade();
    var tile = graphiteTileFor(state.pencilGrade);
    var endX = b.x;
    var endY = b.y;
    if (shift) {
      var angle = Math.atan2(b.y - a.y, b.x - a.x);
      var snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
      var length = Math.hypot(b.x - a.x, b.y - a.y);
      endX = a.x + Math.cos(snapped) * length;
      endY = a.y + Math.sin(snapped) * length;
    }

    target.save();
    target.globalCompositeOperation = 'source-over';
    target.globalAlpha = 1;
    target.lineCap = 'butt';
    target.lineJoin = 'round';
    target.lineWidth = Math.max(0.8, state.sizes.line * pxScale() * grade.width);

    target.strokeStyle = 'rgba(' + grade.rgb.join(',') + ',' + grade.base.toFixed(2) + ')';
    target.beginPath();
    target.moveTo(a.x, a.y);
    target.lineTo(endX, endY);
    target.stroke();

    var pattern = target.createPattern(tile, 'repeat');
    if (pattern) {
      target.globalAlpha = grade.pattern;
      target.strokeStyle = pattern;
      target.beginPath();
      target.moveTo(a.x, a.y);
      target.lineTo(endX, endY);
      target.stroke();
    }
    target.restore();
  }

  /* ---------- курсор ---------- */

  function placeRing(clientX, clientY, size) {
    var rect = wrap.getBoundingClientRect();
    var diameter = Math.max(6, size);
    ring.hidden = false;
    ring.classList.toggle('ring--eraser', state.tool === 'eraser');
    ring.style.width = diameter + 'px';
    ring.style.height = diameter + 'px';
    ring.style.transform =
      'translate(' + (clientX - rect.left) + 'px,' + (clientY - rect.top) + 'px) ' +
      'translate(-50%,-50%)';
  }

  function showMouseRing(event) {
    if (event.pointerType !== 'mouse') return;
    if (activeId !== null) {
      hideRing();
      return;
    }
    if (state.tool === 'pencil' || state.tool === 'brush' || state.tool === 'eraser') {
      placeRing(event.clientX, event.clientY, activeSize());
    } else {
      hideRing();
    }
  }

  function hideRing() {
    ring.hidden = true;
  }

  /* ---------- события рисования ---------- */

  function onDown(event) {
    if (!state.tool) return;
    if (pinch || touchPoints.size > 1) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.pointerType === 'pen') {
      penActive = true;
      penSeenAt = performance.now();
    }
    if (event.pointerType === 'touch' && (penActive || performance.now() - penSeenAt < CONFIG.palmAfterPenMs)) {
      return;
    }
    if (activeId !== null) return;

    activeId = event.pointerId;
    try { board.setPointerCapture(event.pointerId); } catch (error) { /* старые браузеры */ }
    hideVerdict();
    currentStrokeLength = 0;

    var point = pointOf(event);
    startPt = point;
    nowPt = point;

    if (state.tool === 'eraser') {
      currentPoints = [];
      lastErasePt = point;
      ring.classList.add('ring--eraser');
      placeRing(event.clientX, event.clientY, activeSize());
      stampEraser(point);
    } else if (state.tool === 'line') {
      hideRing();
      pctx.clearRect(0, 0, W, H);
      paintRulerLine(pctx, startPt, point, event.shiftKey);
    } else if (state.tool === 'brush') {
      hideRing();
      beginWaterStroke(point, event);
    } else {
      hideRing();
      currentRealPressure = event.pointerType === 'pen' && event.pressure > 0;
      currentPoints = [[point.x, point.y, pressureOf(event)]];
      pctx.clearRect(0, 0, W, H);
      renderFreehandStroke(pctx, currentPoints, state.tool, currentRealPressure);
    }
    event.preventDefault();
  }

  function onMove(event) {
    if (activeId === null || event.pointerId !== activeId) return;
    var points = coalesced(event);
    var last = points[points.length - 1];
    var point = pointOf(last);
    nowPt = point;

    if (state.tool === 'eraser') {
      if (lastErasePt) {
        currentStrokeLength += Math.hypot(point.x - lastErasePt.x, point.y - lastErasePt.y);
        eraseFrom(lastErasePt, point);
        lastErasePt = point;
      }
      ring.classList.add('ring--eraser');
      placeRing(last.clientX, last.clientY, activeSize());
    } else if (state.tool === 'line') {
      pctx.clearRect(0, 0, W, H);
      paintRulerLine(pctx, startPt, point, last.shiftKey);
    } else if (state.tool === 'brush') {
      moveWaterStroke(point, last);
    } else {
      for (var i = 0; i < points.length; i++) appendPoint(currentPoints, points[i]);
      pctx.clearRect(0, 0, W, H);
      renderFreehandStroke(pctx, currentPoints, state.tool, currentRealPressure);
    }
    event.preventDefault();
  }

  function endStroke(event) {
    if (event.pointerType === 'pen') {
      penActive = false;
      penSeenAt = performance.now();
    }
    if (state.tool === 'eraser' && event.pointerType !== 'mouse') hideRing();
    activeId = null;
    startPt = null;
    nowPt = null;
    currentPoints = [];
    lastErasePt = null;
    lastWaterPt = null;
  }

  function onUp(event) {
    if (activeId === null || event.pointerId !== activeId) return;

    if (state.tool === 'eraser') {
      var ep = pointOf(event);
      if (lastErasePt && isFinite(ep.x) && isFinite(ep.y)) {
        currentStrokeLength += Math.hypot(ep.x - lastErasePt.x, ep.y - lastErasePt.y);
        eraseFrom(lastErasePt, ep);
      }
      recordStroke('eraser', currentStrokeLength);
    } else if (state.tool === 'line') {
      if (startPt) {
        var lp = pointOf(event);
        if (!isFinite(lp.x) || !isFinite(lp.y)) lp = nowPt;
        paintRulerLine(ctx, startPt, lp, event.shiftKey);
        pctx.clearRect(0, 0, W, H);
        recordStroke('line', Math.hypot(lp.x - startPt.x, lp.y - startPt.y));
      }
    } else if (state.tool === 'brush') {
      finishWaterStroke(event);
      recordStroke('brush', currentStrokeLength);
    } else {
      appendPoint(currentPoints, event);
      if (currentPoints.length) {
        renderFreehandStroke(ctx, currentPoints, state.tool, currentRealPressure);
        recordStroke('pencil', polylineLength(currentPoints));
      }
      pctx.clearRect(0, 0, W, H);
    }
    endStroke(event);
  }

  function onCancel(event) {
    if (activeId === null || event.pointerId !== activeId) return;
    pctx.clearRect(0, 0, W, H);
    if (state.tool === 'brush') {
      if (waterCtx) waterCtx.clearRect(0, 0, W, H);
      lastWaterPt = null;
    }
    endStroke(event);
  }

  function abortStroke() {
    hideRing();
    if (activeId === null) return;
    try { board.releasePointerCapture(activeId); } catch (error) { /* уже отпущен */ }
    pctx.clearRect(0, 0, W, H);
    if (waterCtx) waterCtx.clearRect(0, 0, W, H);
    lastWaterPt = null;
    activeId = null;
    startPt = null;
    nowPt = null;
    currentPoints = [];
    lastErasePt = null;
    penActive = false;
  }

  window.addEventListener('blur', abortStroke);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) abortStroke();
  });

  board.addEventListener('pointerdown', onDown, { passive: false });
  board.addEventListener('pointermove', onMove, { passive: false });
  board.addEventListener('pointerup', onUp);
  board.addEventListener('pointercancel', onCancel);
  wrap.addEventListener('pointermove', showMouseRing);
  wrap.addEventListener('pointerleave', hideRing);
  wrap.addEventListener('contextmenu', function (event) { event.preventDefault(); });

  /* ---------- инструменты ---------- */

  var toolButtons = Array.prototype.slice.call(document.querySelectorAll('.tool'));
  var TOOL_NAMES = {
    pencil: 'Карандаш',
    eraser: 'Ластик',
    line: 'Линейка',
    brush: 'Кисть'
  };

  var openSettings = null;

  function setToolSettings(tool, open) {
    var mode = activeMode();
    var show = Boolean(open) && (tool === 'pencil' || tool === 'brush') &&
      mode.tools.indexOf(tool) !== -1;
    openSettings = show ? tool : null;
    if (gradesBox) gradesBox.hidden = openSettings !== 'pencil';
    if (colorGroup) colorGroup.hidden = openSettings !== 'brush';
    if (sizeRow) sizeRow.hidden = !openSettings;
    toolButtons.forEach(function (button) {
      var name = button.getAttribute('data-tool');
      var expanded = (name === 'pencil' && openSettings === 'pencil') ||
        (name === 'brush' && openSettings === 'brush');
      button.setAttribute('aria-expanded', String(expanded));
    });
    if (openSettings) {
      syncGradesUI();
      syncSizeUI();
      markSwatch();
      syncWaterUI();
    }
  }

  function setToolDrawer(open) {
    if (!toolDrawer) return;
    var show = Boolean(open);
    toolDrawer.setAttribute('data-open', show ? '1' : '0');
    toolDrawer.setAttribute('aria-hidden', String(!show));
    if (toolcaseBtn) toolcaseBtn.setAttribute('aria-expanded', String(show));
    if (!show) setToolSettings(null, false);
  }

  if (toolcaseBtn && !toolcaseBtn.__bound) {
    toolcaseBtn.__bound = true;
    toolcaseBtn.addEventListener('click', function () {
      setToolDrawer(toolDrawer ? toolDrawer.getAttribute('data-open') !== '1' : false);
    });
  }

  function setTool(tool, quiet) {
    if (!VALID_TOOLS[tool]) return;
    var allowed = activeMode().tools;
    if (allowed.indexOf(tool) === -1) return;
    state.tool = tool;
    toolButtons.forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-tool') === tool));
    });
    wrap.setAttribute('data-tool', tool);
    hideRing();
    syncSizeUI();
    syncGradesUI();
    setToolSettings(null, false);
    if (!quiet) {
      announce(TOOL_NAMES[tool] + ', ' + activeSize() + ' px');
      commit();
    } else {
      commit();
    }
  }

  function applyModeTools(quiet) {
    var mode = activeMode();
    var brushOnly = mode.tools.length === 1 && mode.tools[0] === 'brush';
    toolButtons.forEach(function (button) {
      var tool = button.getAttribute('data-tool');
      button.hidden = mode.tools.indexOf(tool) === -1;
      button.setAttribute('aria-pressed', 'false');
    });
    state.tool = null;
    wrap.setAttribute('data-tool', '');
    hideRing();
    setToolSettings(null, false);
    if (toolcaseBtn) toolcaseBtn.hidden = brushOnly;
    if (brushOnly) {
      if (toolDrawer) {
        toolDrawer.setAttribute('data-open', '1');
        toolDrawer.setAttribute('aria-hidden', 'false');
      }
      if (toolcaseBtn) toolcaseBtn.setAttribute('aria-expanded', 'true');
    } else {
      setToolDrawer(false);
    }
    setPaletteVisible(brushOnly);
    if (sheetToolsLabel) sheetToolsLabel.textContent = brushOnly ? 'Кисть' : 'Пенал';
    syncSizeUI();
    syncGradesUI();
    markSwatch();
    commit();
  }

  toolButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var tool = button.getAttribute('data-tool');
      if (tool === 'pencil' || tool === 'brush') {
        var already = state.tool === tool;
        if (!already) setTool(tool);
        setToolSettings(tool, already ? openSettings !== tool : true);
        return;
      }
      setTool(tool);
      setToolSettings(null, false);
    });
  });

  /* ---------- тип карандаша: 2М / М / ТМ / Т / 2Т ---------- */

  var gradesBox = document.getElementById('pencilGrades');
  var gradeButtons = Array.prototype.slice.call(document.querySelectorAll('.grades button'));

  function syncGradesUI() {
    gradeButtons.forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-grade') === state.pencilGrade));
    });
  }

  gradeButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var key = button.getAttribute('data-grade');
      if (!PENCIL_GRADES[key]) return;
      state.pencilGrade = key;
      syncGradesUI();
      commit();
      announce('Карандаш ' + PENCIL_GRADES[key].label + ' (' + PENCIL_GRADES[key].hb + ')');
      setToolSettings(null, false);
    });
  });

  /* ---------- толщина: пресеты S / M / L и живой кружок ---------- */

  var sizeDot = document.getElementById('sizeDot');
  var presetButtons = Array.prototype.slice.call(document.querySelectorAll('.size-presets button'));

  function activePresets() {
    var config = CONFIG.sizes[state.tool] || CONFIG.sizes.pencil;
    return config.presets;
  }

  function syncSizeUI() {
    var tool = state.tool;
    var config = CONFIG.sizes[tool] || CONFIG.sizes.pencil;
    var value = activeSize();

    var isEraser = tool === 'eraser';
    sizeDot.style.setProperty('--d', Math.max(4, Math.min(32, value)) + 'px');
    sizeDot.style.setProperty('--c', tool === 'brush' ? state.color : 'var(--ink)');
    sizeDot.classList.toggle('is-brush', tool === 'brush');
    sizeDot.classList.toggle('is-eraser', isEraser);

    var values = config.presets;
    presetButtons.forEach(function (button) {
      var index = CONFIG.presetKeys.indexOf(button.getAttribute('data-preset'));
      button.setAttribute('aria-pressed', String(values[index] === value));
    });
  }

  function setSize(value) {
    if (!state.tool) return;
    var size = clampFor(state.tool, value);
    state.sizes[state.tool] = size;
    syncSizeUI();
    commit();
  }

  presetButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var index = CONFIG.presetKeys.indexOf(button.getAttribute('data-preset'));
      var values = activePresets();
      if (index >= 0) {
        setSize(values[index]);
        announce(activeSize() + ' px');
        setToolSettings(null, false);
      }
    });
  });

  /* ---------- акварельные краски: базовая палитра и смешивание ---------- */

  var basePalette = document.getElementById('basePalette');
  var paintPalette = document.getElementById('paintPalette');
  var paletteHead = document.getElementById('paletteHead');
  var paletteCurrent = document.getElementById('paletteCurrent');
  var paletteFold = document.getElementById('paletteFold');
  var paletteHint = document.getElementById('paletteHint');
  var mixWell = document.getElementById('mixWell');
  var mixWellDot = document.getElementById('mixWellDot');
  var mixWellLabel = document.getElementById('mixWellLabel');
  var mixClear = document.getElementById('mixClear');
  var mixModeBtn = document.getElementById('mixModeBtn');
  var swatches = [];
  var mixParts = [];
  var mixSelected = false;
  var mixMode = false;
  var lastPureColor = CONFIG.defaultColor;

  function hexToHsl(hex) {
    var value = String(hex || '').replace('#', '');
    if (value.length === 3) value = value[0] + value[0] + value[1] + value[1] + value[2] + value[2];
    var r = parseInt(value.slice(0, 2), 16) / 255;
    var g = parseInt(value.slice(2, 4), 16) / 255;
    var b = parseInt(value.slice(4, 6), 16) / 255;
    if (!isFinite(r) || !isFinite(g) || !isFinite(b)) return { h: 0, s: 0, l: 0.5 };
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var h = 0, s = 0, l = (max + min) / 2;
    var d = max - min;
    if (d > 0.0001) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return { h: h, s: s, l: l, chroma: d };
  }

  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s = Math.max(0, Math.min(1, s));
    l = Math.max(0, Math.min(1, l));
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs((h / 60) % 2 - 1));
    var m = l - c / 2;
    var r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    function toHex(v) {
      var n = Math.round((v + m) * 255);
      return (n < 16 ? '0' : '') + Math.max(0, Math.min(255, n)).toString(16);
    }
    return '#' + toHex(r) + toHex(g) + toHex(b);
  }

  function mixPaintColor(parts) {
    if (!parts.length) return null;
    var total = 0, x = 0, y = 0, chromaSum = 0, lSum = 0;
    parts.forEach(function (part) {
      var w = part.weight || 1;
      var hsl = hexToHsl(part.hex);
      total += w;
      var hueWeight = w * Math.min(1, hsl.chroma * 3.2);
      var rad = hsl.h * Math.PI / 180;
      x += Math.cos(rad) * hueWeight;
      y += Math.sin(rad) * hueWeight;
      chromaSum += hsl.chroma * w;
      lSum += hsl.l * w;
    });
    if (!total) return null;
    var avgChroma = chromaSum / total;
    var avgL = lSum / total;
    var mag = Math.hypot(x, y);
    var hue = mag > 0.0001 ? Math.atan2(y, x) * 180 / Math.PI : 40;
    if (hue < 0) hue += 360;
    var maxChroma = avgL <= 0.5 ? 2 * avgL : 2 * (1 - avgL);
    var sat = maxChroma > 0.001 ? Math.min(1, avgChroma / maxChroma) : 0;
    /* Почти взаимно нейтрализующие цвета дают приглушённый оттенок. */
    var chromaWeight = 0;
    parts.forEach(function (part) {
      var hsl = hexToHsl(part.hex);
      chromaWeight += Math.min(1, hsl.chroma * 3.2) * (part.weight || 1);
    });
    var cancel = chromaWeight > 0 ? mag / chromaWeight : 0;
    if (cancel < 0.12) sat *= 0.4 + 0.6 * (cancel / 0.12);
    return hslToHex(hue, sat, avgL);
  }

  function currentMixColor() {
    return mixPaintColor(mixParts);
  }

  function setMixMode(on) {
    mixMode = Boolean(on);
    if (mixModeBtn) mixModeBtn.setAttribute('aria-pressed', String(mixMode));
    if (paintPalette) paintPalette.classList.toggle('is-mixing', mixMode);
    if (paletteHint) {
      paletteHint.textContent = mixMode
        ? 'Нажимайте краски — они добавятся в смесь. Потом нажмите «Смесь».'
        : 'Клик — чистая краска. Перетащите краску в лужу или включите «Смешивать».';
    }
  }

  function syncMixUI() {
    var color = currentMixColor();
    if (mixWellDot) mixWellDot.style.setProperty('--c', color || 'transparent');
    if (mixWell) {
      mixWell.classList.toggle('has-mix', Boolean(color));
      mixWell.classList.toggle('is-on', Boolean(color) && mixSelected);
    }
    if (mixWellLabel) mixWellLabel.textContent = color ? ('Смесь · ' + mixParts.length) : 'Смесь';
    if (paletteCurrent) paletteCurrent.style.setProperty('--c', state.color);
  }

  function buildPalette() {
    if (!basePalette) return;
    basePalette.innerHTML = '';
    CONFIG.palette.forEach(function (item, index) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'swatch';
      button.setAttribute('data-color', item.hex);
      button.setAttribute('data-paint', String(index));
      button.setAttribute('style', '--c:' + item.hex);
      button.setAttribute('aria-label', item.name);
      button.title = item.name + ' (' + (index + 1) + ')';
      button.addEventListener('click', function () {
        if (button.__suppressClick) { button.__suppressClick = false; return; }
        if (mixMode) {
          addPaintToMix(item);
          return;
        }
        state.color = item.hex;
        mixSelected = false;
        lastPureColor = item.hex;
        markSwatch();
        syncSizeUI();
        commit();
        announce(item.name);
        setToolSettings(null, false);
      });
      bindPaletteDrag(button, item);
      basePalette.appendChild(button);
    });
    swatches = Array.prototype.slice.call(basePalette.querySelectorAll('.swatch'));
  }

  function addPaintToMix(item) {
    if (!item) return;
    mixParts.push({ hex: item.hex, name: item.name, weight: 1 });
    if (mixParts.length > 12) mixParts.shift();
    mixSelected = true;
    state.color = currentMixColor();
    markSwatch();
    syncSizeUI();
    commit();
    announce('Смесь: ' + item.name);
  }

  function bindPaletteDrag(button, item) {
    var drag = null;

    function onMove(event) {
      if (!drag || event.pointerId !== drag.id) return;
      var dx = event.clientX - drag.x;
      var dy = event.clientY - drag.y;
      if (!drag.active && Math.hypot(dx, dy) > 8) {
        drag.active = true;
        button.classList.add('is-dragging');
      }
      if (!drag.active) return;
      event.preventDefault();
      var rect = mixWell ? mixWell.getBoundingClientRect() : null;
      var over = rect && event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (mixWell) mixWell.classList.toggle('is-drop', Boolean(over));
    }

    function onUp(event) {
      if (!drag || event.pointerId !== drag.id) return;
      var rect = mixWell ? mixWell.getBoundingClientRect() : null;
      var over = drag.active && rect && event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom;
      button.classList.remove('is-dragging');
      if (mixWell) mixWell.classList.remove('is-drop');
      if (drag.active) {
        button.__suppressClick = true;
        window.setTimeout(function () { button.__suppressClick = false; }, 0);
      }
      if (over) addPaintToMix(item);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      drag = null;
    }

    button.addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (drag) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false };
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  if (mixWell) {
    mixWell.addEventListener('click', function () {
      var color = currentMixColor();
      if (!color) { announce('Лужа пуста: перетащите в неё краску или включите «Смешивать»'); return; }
      state.color = color;
      mixSelected = true;
      setMixMode(false);
      markSwatch();
      syncSizeUI();
      commit();
      announce('Смесь выбрана');
    });
  }

  if (mixModeBtn) {
    mixModeBtn.addEventListener('click', function () {
      setMixMode(!mixMode);
      announce(mixMode ? 'Режим смешивания: нажимайте краски' : 'Режим чистой краски');
    });
  }

  if (mixClear) {
    mixClear.addEventListener('click', function () {
      mixParts = [];
      if (mixSelected) {
        mixSelected = false;
        state.color = lastPureColor || CONFIG.defaultColor;
        syncSizeUI();
        commit();
      }
      markSwatch();
      announce('Смесь смыта');
    });
  }

  function markSwatch() {
    swatches.forEach(function (swatch) {
      var same = !mixSelected && swatch.getAttribute('data-color').toLowerCase() === state.color.toLowerCase();
      swatch.classList.toggle('is-on', same);
    });
    syncMixUI();
  }

  var waterButtons = Array.prototype.slice.call(document.querySelectorAll('.water button'));

  function syncWaterUI() {
    waterButtons.forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-water') === state.water));
    });
  }

  waterButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var mode = button.getAttribute('data-water');
      if (!WATER_PRESETS[mode]) return;
      state.water = mode;
      syncWaterUI();
      commit();
      announce('Влажность: ' + WATER_NAMES[mode]);
      setToolSettings(null, false);
    });
  });

  /* ---------- плавающая палитра: показ в «Живописи» и перетаскивание ---------- */

  var PALETTE_POS_KEY = 'blank:v1:drawing:palettePos';
  var PALETTE_FOLD_KEY = 'blank:v1:drawing:paletteFold';

  function setPalettePos(left, top) {
    if (!paintPalette || !stage) return;
    var maxX = Math.max(0, stage.clientWidth - paintPalette.offsetWidth);
    var maxY = Math.max(0, stage.clientHeight - paintPalette.offsetHeight);
    var x = Math.max(0, Math.min(maxX, left));
    var y = Math.max(0, Math.min(maxY, top));
    paintPalette.style.left = Math.round(x) + 'px';
    paintPalette.style.top = Math.round(y) + 'px';
  }

  function clampPalette() {
    if (!paintPalette || paintPalette.hidden || !stage) return;
    var left = parseFloat(paintPalette.style.left);
    var top = parseFloat(paintPalette.style.top);
    if (!isFinite(left)) left = 12;
    if (!isFinite(top)) top = 56;
    setPalettePos(left, top);
  }

  function savePalettePos() {
    if (!paintPalette) return;
    try {
      window.localStorage.setItem(PALETTE_POS_KEY, JSON.stringify({
        left: paintPalette.offsetLeft,
        top: paintPalette.offsetTop
      }));
    } catch (error) { /* ок */ }
  }

  function restorePalettePos() {
    if (!paintPalette) return;
    try {
      var saved = JSON.parse(window.localStorage.getItem(PALETTE_POS_KEY) || 'null');
      if (saved && isFinite(saved.left) && isFinite(saved.top)) {
        paintPalette.style.left = Math.round(saved.left) + 'px';
        paintPalette.style.top = Math.round(saved.top) + 'px';
      }
    } catch (error) { /* ок */ }
  }

  function setPaletteVisible(show) {
    if (!paintPalette) return;
    var visible = Boolean(show);
    paintPalette.hidden = !visible;
    if (visible) {
      clampPalette();
      if (window.requestAnimationFrame) window.requestAnimationFrame(clampPalette);
    }
  }

  function setPaletteCollapsed(collapsed, save) {
    if (!paintPalette) return;
    var folded = Boolean(collapsed);
    paintPalette.classList.toggle('is-collapsed', folded);
    if (paletteFold) {
      paletteFold.setAttribute('aria-label', folded ? 'Развернуть палитру' : 'Свернуть палитру');
      paletteFold.title = folded ? 'Развернуть палитру' : 'Свернуть палитру';
    }
    if (save) {
      try { window.localStorage.setItem(PALETTE_FOLD_KEY, folded ? '1' : '0'); } catch (error) { /* ок */ }
    }
    clampPalette();
    if (window.requestAnimationFrame) window.requestAnimationFrame(clampPalette);
  }

  function restorePaletteFold() {
    if (!paintPalette) return;
    var saved = null;
    try { saved = window.localStorage.getItem(PALETTE_FOLD_KEY); } catch (error) { /* ок */ }
    var narrow = false;
    try {
      narrow = Boolean(window.matchMedia && window.matchMedia('(max-width: 900px)').matches);
    } catch (error) { narrow = false; }
    setPaletteCollapsed(saved == null ? narrow : saved === '1', false);
  }

  if (paletteFold) {
    paletteFold.addEventListener('pointerdown', function (event) { event.stopPropagation(); });
    paletteFold.addEventListener('click', function () {
      if (!paintPalette) return;
      setPaletteCollapsed(!paintPalette.classList.contains('is-collapsed'), true);
    });
  }

  if (paletteHead && paintPalette && stage) {
    paletteHead.addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      var pid = event.pointerId;
      var stageRect = stage.getBoundingClientRect();
      var palRect = paintPalette.getBoundingClientRect();
      var offsetX = event.clientX - palRect.left;
      var offsetY = event.clientY - palRect.top;
      event.preventDefault();
      try { paletteHead.setPointerCapture(pid); } catch (error) { /* ок */ }

      function onMove(ev) {
        if (ev.pointerId !== pid) return;
        ev.preventDefault();
        setPalettePos(ev.clientX - stageRect.left - offsetX, ev.clientY - stageRect.top - offsetY);
      }
      function onUp(ev) {
        if (ev.pointerId !== pid) return;
        paletteHead.removeEventListener('pointermove', onMove);
        paletteHead.removeEventListener('pointerup', onUp);
        paletteHead.removeEventListener('pointercancel', onUp);
        savePalettePos();
      }
      paletteHead.addEventListener('pointermove', onMove, { passive: false });
      paletteHead.addEventListener('pointerup', onUp);
      paletteHead.addEventListener('pointercancel', onUp);
    });
  }

  restorePalettePos();
  restorePaletteFold();

  /* ---------- очистка листа ---------- */

  var clearButton = document.getElementById('clear');
  var clearTimer = null;
  var clearArmed = false;

  function disarmClear() {
    clearArmed = false;
    clearButton.classList.remove('is-armed');
    clearButton.textContent = 'Очистить';
    if (clearTimer) {
      window.clearTimeout(clearTimer);
      clearTimer = null;
    }
  }

  function clearBoard() {
    ctx.clearRect(0, 0, W, H);
    pctx.clearRect(0, 0, W, H);
    delete snapshots[snapshotKey()];
    delete taskStats[snapshotKey()];
    disarmClear();
    hideVerdict();
    announce('Лист очищен');
  }

  clearButton.addEventListener('click', function () {
    if (!clearArmed) {
      clearArmed = true;
      clearButton.classList.add('is-armed');
      clearButton.textContent = 'Точно?';
      clearTimer = window.setTimeout(disarmClear, 3200);
      announce('Нажмите «Очистить» ещё раз, чтобы стереть лист');
      return;
    }
    clearBoard();
  });

  /* ---------- только лист ---------- */

  var focusButton = document.getElementById('focus');
  var focusLabel = document.getElementById('focusLabel');
  var sheetToolsBtn = document.getElementById('sheetToolsBtn');
  var sheetToolsLabel = document.getElementById('sheetToolsLabel');
  var sheetExitBtn = document.getElementById('sheetExitBtn');
  var sheetToolsClose = document.getElementById('sheetToolsClose');
  var sheetToolsBackdrop = document.getElementById('sheetToolsBackdrop');
  var sidePanel = document.getElementById('sidePanel');
  var sideResize = document.getElementById('sideResize');
  var sideExpand = document.getElementById('sideExpand');
  var SIDE_SIZE_KEY = 'blank:v1:drawing:sidePanelSize';

  function applySideSize(size) {
    if (!sidePanel || !size) return;
    var maxW = Math.max(160, window.innerWidth - 74);
    var maxH = Math.max(110, window.innerHeight - 16);
    var w = Math.max(140, Math.min(maxW, Number(size.w) || 0));
    var h = Math.max(90, Math.min(maxH, Number(size.h) || 0));
    sidePanel.classList.add('is-resized');
    sidePanel.style.setProperty('--focus-side-w', Math.round(w) + 'px');
    sidePanel.style.setProperty('--focus-side-h', Math.round(h) + 'px');
    sidePanel.style.setProperty('--focus-side-max-h', 'none');
  }

  function restoreSideSize() {
    try {
      var saved = JSON.parse(window.localStorage.getItem(SIDE_SIZE_KEY) || 'null');
      if (saved && isFinite(saved.w) && isFinite(saved.h)) applySideSize(saved);
    } catch (error) { /* ок */ }
  }

  function saveSideSize() {
    if (!sidePanel || !sidePanel.classList.contains('is-resized')) return;
    try {
      window.localStorage.setItem(SIDE_SIZE_KEY, JSON.stringify({
        w: sidePanel.offsetWidth,
        h: sidePanel.offsetHeight
      }));
    } catch (error) { /* ок */ }
  }

  if (sideResize && sidePanel) {
    sideResize.addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      sidePanel.classList.remove('is-expanded');
      if (sideExpand) {
        sideExpand.setAttribute('aria-label', 'Развернуть панель');
        sideExpand.title = 'Развернуть панель';
      }
      var pid = event.pointerId;
      var startX = event.clientX;
      var startY = event.clientY;
      var startW = sidePanel.offsetWidth;
      var startH = sidePanel.offsetHeight;
      event.preventDefault();
      event.stopPropagation();
      try { sideResize.setPointerCapture(pid); } catch (error) { /* ок */ }

      function onMove(ev) {
        if (ev.pointerId !== pid) return;
        ev.preventDefault();
        applySideSize({
          w: startW - (ev.clientX - startX),
          h: startH - (ev.clientY - startY)
        });
      }
      function onUp(ev) {
        if (ev.pointerId !== pid) return;
        sideResize.removeEventListener('pointermove', onMove);
        sideResize.removeEventListener('pointerup', onUp);
        sideResize.removeEventListener('pointercancel', onUp);
        saveSideSize();
      }
      sideResize.addEventListener('pointermove', onMove, { passive: false });
      sideResize.addEventListener('pointerup', onUp);
      sideResize.addEventListener('pointercancel', onUp);
    });
  }

  restoreSideSize();

  if (sideExpand && sidePanel) {
    sideExpand.addEventListener('click', function () {
      if (sidePanel.classList.contains('is-expanded')) {
        sidePanel.classList.remove('is-expanded');
        sideExpand.setAttribute('aria-label', 'Развернуть панель');
        sideExpand.title = 'Развернуть панель';
        var prev = sidePanel.__prevSize;
        if (prev) applySideSize(prev);
        else {
          sidePanel.classList.remove('is-resized');
          sidePanel.style.removeProperty('--focus-side-w');
          sidePanel.style.removeProperty('--focus-side-h');
          sidePanel.style.removeProperty('--focus-side-max-h');
        }
      } else {
        sidePanel.__prevSize = { w: sidePanel.offsetWidth, h: sidePanel.offsetHeight };
        sidePanel.classList.add('is-expanded');
        sideExpand.setAttribute('aria-label', 'Свернуть панель');
        sideExpand.title = 'Свернуть панель';
        applySideSize({ w: window.innerWidth - 74, h: window.innerHeight - 16 });
      }
    });
  }

  function focusOn() {
    return document.body.classList.contains('is-sheet');
  }

  function setSheetToolsOpen(open) {
    var show = Boolean(open) && focusOn() && isPhoneLayout();
    document.body.classList.toggle('is-sheet-tools', show);
    if (sheetToolsBackdrop) sheetToolsBackdrop.hidden = !show;
    if (sheetToolsBtn) sheetToolsBtn.setAttribute('aria-expanded', String(show));
    if (show) setToolDrawer(true);
  }

  if (sheetToolsBtn && !sheetToolsBtn.__bound) {
    sheetToolsBtn.__bound = true;
    sheetToolsBtn.addEventListener('click', function () {
      setSheetToolsOpen(!document.body.classList.contains('is-sheet-tools'));
    });
  }
  if (sheetExitBtn && !sheetExitBtn.__bound) {
    sheetExitBtn.__bound = true;
    sheetExitBtn.addEventListener('click', function () {
      setSheetToolsOpen(false);
      setFocus(false);
    });
  }
  if (sheetToolsClose && !sheetToolsClose.__bound) {
    sheetToolsClose.__bound = true;
    sheetToolsClose.addEventListener('click', function () { setSheetToolsOpen(false); });
  }
  if (sheetToolsBackdrop && !sheetToolsBackdrop.__bound) {
    sheetToolsBackdrop.__bound = true;
    sheetToolsBackdrop.addEventListener('click', function () { setSheetToolsOpen(false); });
  }

  function setFocus(on) {
    document.body.classList.toggle('is-sheet', on);
    setSheetToolsOpen(false);
    focusButton.setAttribute('aria-pressed', String(on));
    focusButton.setAttribute('aria-label', on ? 'Выйти из режима только лист' : 'Только лист');
    focusButton.title = on ? 'Выйти (Esc)' : 'Только лист (F)';
    focusLabel.textContent = on ? 'Выйти' : 'Только лист';
    hideRing();
    fitSheet();
    announce(on ? 'Только лист включён. Выход — та же кнопка или Esc.' : 'Обычный вид');
  }

  focusButton.addEventListener('click', function () {
    setFocus(!focusOn());
  });

  /* ---------- подгонка листа под сцену и масштаб картины ---------- */

  var fitFrame = 0;
  var fitW = 0;
  var fitH = 0;
  var zoom = 1;
  var MIN_ZOOM = 0.5;
  var MAX_ZOOM = 4;
  var zoomOutBtn = document.getElementById('zoomOut');
  var zoomResetBtn = document.getElementById('zoomReset');
  var zoomInBtn = document.getElementById('zoomIn');

  function applyZoom() {
    if (!wrap) return;
    var w = Math.max(80, Math.floor(fitW * zoom));
    var h = Math.max(60, Math.floor(fitH * zoom));
    wrap.style.width = w + 'px';
    wrap.style.height = h + 'px';
    var rotated = shouldRotateSheet();
    wrap.classList.toggle('is-rotated', rotated);
    document.body.classList.toggle('sheet-rotated', rotated);
    if (canvasRotor) {
      if (rotated) {
        canvasRotor.style.width = Math.max(1, wrap.clientHeight) + 'px';
        canvasRotor.style.height = Math.max(1, wrap.clientWidth) + 'px';
      } else {
        canvasRotor.style.width = '';
        canvasRotor.style.height = '';
      }
    }
    if (sheet) sheet.classList.toggle('is-zoomed', zoom > 1.001);
    if (zoomResetBtn) zoomResetBtn.textContent = Math.round(zoom * 100) + '%';
    if (zoomOutBtn) zoomOutBtn.disabled = zoom <= MIN_ZOOM + 0.001;
    if (zoomInBtn) zoomInBtn.disabled = zoom >= MAX_ZOOM - 0.001;
  }

  function resetZoom(silent) {
    zoom = 1;
    if (sheet) {
      sheet.scrollLeft = 0;
      sheet.scrollTop = 0;
    }
    applyZoom();
    if (!silent) announce('Масштаб 100%');
  }

  function setZoom(next, opts) {
    opts = opts || {};
    if (!sheet || !wrap) return;
    var value = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(next * 100) / 100));
    if (Math.abs(value - zoom) < 0.001) return;
    var oldW = wrap.offsetWidth || fitW || 1;
    var oldH = wrap.offsetHeight || fitH || 1;
    var cx = (sheet.scrollLeft + sheet.clientWidth / 2) / oldW;
    var cy = (sheet.scrollTop + sheet.clientHeight / 2) / oldH;
    zoom = value;
    applyZoom();
    if (zoom > 1.001) {
      sheet.scrollLeft = Math.max(0, cx * wrap.offsetWidth - sheet.clientWidth / 2);
      sheet.scrollTop = Math.max(0, cy * wrap.offsetHeight - sheet.clientHeight / 2);
    } else {
      sheet.scrollLeft = 0;
      sheet.scrollTop = 0;
    }
    if (!opts.silent) announce(Math.round(zoom * 100) + '%');
  }

  function fitSheet() {
    if (fitFrame) window.cancelAnimationFrame(fitFrame);
    fitFrame = window.requestAnimationFrame(function () {
      fitFrame = 0;
      if (!wrap || !stage) return;
      var rect = stage.getBoundingClientRect();
      var cs = window.getComputedStyle(stage);
      var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      var availW = Math.max(120, rect.width - padX);
      var availH = Math.max(85, rect.height - padY);
      if (focusOn() && isPhoneLayout()) {
        /* В полноэкранном режиме на телефоне лист растягивается на весь экран. */
        fitW = availW;
        fitH = availH;
      } else {
        var ratio = shouldRotateSheet() ? H / W : W / H;
        fitW = Math.min(availW, availH * ratio);
        fitH = fitW / ratio;
      }
      applyZoom();
    });
  }

  if (zoomOutBtn) zoomOutBtn.addEventListener('click', function () { setZoom(zoom - 0.1); });
  if (zoomInBtn) zoomInBtn.addEventListener('click', function () { setZoom(zoom + 0.1); });
  if (zoomResetBtn) zoomResetBtn.addEventListener('click', function () { setZoom(1); });
  if (sheet) {
    sheet.addEventListener('wheel', function (event) {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1), { silent: true });
    }, { passive: false });
  }

  /* ---------- зум двумя пальцами на телефоне ---------- */

  var pinch = null;
  var touchPoints = new Map();

  function pinchPair() {
    var pts = [];
    touchPoints.forEach(function (p) { pts.push(p); });
    if (pts.length < 2) return null;
    return { a: pts[0], b: pts[1] };
  }

  function onPinchDown(event) {
    if (event.pointerType !== 'touch') return;
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.size < 2) return;
    var pair = pinchPair();
    if (!pair) return;
    abortStroke();
    var dx = pair.a.x - pair.b.x;
    var dy = pair.a.y - pair.b.y;
    pinch = {
      startDist: Math.max(1, Math.hypot(dx, dy)),
      startZoom: zoom,
      lastMid: { x: (pair.a.x + pair.b.x) / 2, y: (pair.a.y + pair.b.y) / 2 }
    };
    event.preventDefault();
  }

  function onPinchMove(event) {
    if (event.pointerType !== 'touch' || !touchPoints.has(event.pointerId)) return;
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!pinch) return;
    var pair = pinchPair();
    if (!pair) return;
    var dx = pair.a.x - pair.b.x;
    var dy = pair.a.y - pair.b.y;
    var dist = Math.max(1, Math.hypot(dx, dy));
    var mid = { x: (pair.a.x + pair.b.x) / 2, y: (pair.a.y + pair.b.y) / 2 };
    if (sheet && zoom > 1.001) {
      sheet.scrollLeft += pinch.lastMid.x - mid.x;
      sheet.scrollTop += pinch.lastMid.y - mid.y;
    }
    var next = pinch.startZoom * (dist / pinch.startDist);
    next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(next * 100) / 100));
    if (Math.abs(next - zoom) > 0.001) {
      var oldRect = wrap.getBoundingClientRect();
      var nx = oldRect.width ? (mid.x - oldRect.left) / oldRect.width : 0.5;
      var ny = oldRect.height ? (mid.y - oldRect.top) / oldRect.height : 0.5;
      zoom = next;
      applyZoom();
      var newRect = wrap.getBoundingClientRect();
      if (sheet) {
        if (zoom > 1.001) {
          sheet.scrollLeft += (newRect.left + nx * newRect.width) - mid.x;
          sheet.scrollTop += (newRect.top + ny * newRect.height) - mid.y;
        } else {
          sheet.scrollLeft = 0;
          sheet.scrollTop = 0;
        }
      }
    }
    pinch.lastMid = mid;
    event.preventDefault();
  }

  function onPinchUp(event) {
    if (event.pointerType !== 'touch') return;
    touchPoints.delete(event.pointerId);
    if (touchPoints.size < 2) {
      if (pinch) {
        pinch = null;
        announce(Math.round(zoom * 100) + '%');
      }
    }
  }

  if (sheet) {
    sheet.addEventListener('pointerdown', onPinchDown, true);
  }
  window.addEventListener('pointermove', onPinchMove, { passive: false });
  window.addEventListener('pointerup', onPinchUp, true);
  window.addEventListener('pointercancel', onPinchUp, true);

  /* ---------- ответ, проверка и закрытие результата ---------- */

  var verdictClose = document.getElementById('verdictClose');

  if (answerBtn) {
    answerBtn.addEventListener('click', function () {
      if (!hasReference(activeTask())) return;
      drawAnswer(!answerShown);
      announce(answerShown ? 'Эталонные проекции показаны' : 'Ответ скрыт');
    });
  }

  if (checkBtn) {
    checkBtn.addEventListener('click', function () {
      var result = scoreCurrent();
      showVerdict(result);
    });
  }

  if (verdictClose) {
    verdictClose.addEventListener('click', function () {
      hideVerdict();
      if (checkBtn && !checkBtn.hidden) checkBtn.focus();
    });
  }

  /* ---------- клавиатура ---------- */

  document.addEventListener('keydown', function (event) {
    var target = event.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    var key = String(event.key || '').toLowerCase();
    var tools = { b: 'pencil', e: 'eraser', k: 'brush', l: 'line' };

    if (tools[key]) {
      setTool(tools[key]);
      event.preventDefault();
      return;
    }
    if (key === '[') {
      setSize(activeSize() - 1);
      announce(activeSize() + ' px');
      event.preventDefault();
      return;
    }
    if (key === ']') {
      setSize(activeSize() + 1);
      announce(activeSize() + ' px');
      event.preventDefault();
      return;
    }
    if (key === 'f') {
      setFocus(!focusOn());
      event.preventDefault();
      return;
    }
    if (key === '+' || key === '=') {
      setZoom(zoom + 0.1);
      event.preventDefault();
      return;
    }
    if (key === '-' || key === '_') {
      setZoom(zoom - 0.1);
      event.preventDefault();
      return;
    }
    if (key === '0') {
      setZoom(1);
      event.preventDefault();
      return;
    }
    if (key === 'enter' && verdict && !verdict.hidden) {
      return;
    }
    if (key === 'escape') {
      disarmClear();
      if (ticketCard && !ticketCard.hidden) {
        closeTicket();
        return;
      }
      if (verdict && !verdict.hidden) {
        hideVerdict();
        return;
      }
      if (focusOn() && document.body.classList.contains('is-sheet-tools')) {
        setSheetToolsOpen(false);
        return;
      }
      if (focusOn()) {
        setFocus(false);
        focusButton.focus();
      }
    }
  });

  /* ---------- запуск ---------- */

  restoreSettings();
  lastPureColor = state.color;
  buildPalette();
  syncWaterUI();

  var initialMode = 2;
  try {
    var savedMode = window.localStorage.getItem(MODE_KEY);
    if (savedMode) {
      for (var mi = 0; mi < MODES.length; mi++) {
        if (MODES[mi].id === savedMode) { initialMode = mi; break; }
      }
    }
  } catch (error) { /* ок */ }

  currentMode = initialMode;
  bindPickerUI();
  renderModes();
  activateMode(initialMode, { force: true, quiet: true });
  pickMode = currentMode;
  pickTask = currentTask;
  renderPicker();
  if (picker && workbench) {
    picker.hidden = false;
    workbench.hidden = true;
  }
  fitSheet();

  if (window.ResizeObserver) {
    new ResizeObserver(function () { fitSheet(); clampPalette(); }).observe(stage);
  }
  window.addEventListener('resize', function () { fitSheet(); clampPalette(); });
  window.addEventListener('orientationchange', function () {
    abortStroke();
    window.setTimeout(function () { fitSheet(); clampPalette(); }, 140);
  });

  /* Подписи на canvas используют локальные шрифты — перерисуем после загрузки. */
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      drawPaper();
      if (answerShown) drawAnswer(true);
    }).catch(function () {});
  }

  ready = true;

  /* Небольшая точка расширения для проверок и будущих экспериментов. */
  window.BLANK_DRAWING = {
    modes: MODES,
    tickets: TICKETS,
    scoreBoard: scoreBoard,
    scoreCurrent: scoreCurrent,
    switchMode: function (index) { activateMode(index); },
    switchTicket: function (index) { activateTask(index); },
    setZoom: setZoom,
    getZoom: function () { return zoom; }
  };
})();
