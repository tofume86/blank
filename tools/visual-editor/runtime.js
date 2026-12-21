/**
 * визуальный редактор · Ядро на стороне браузера
 *
 * Проектные точки
 * - Все UI надеть Shadow DOM внутри: страница CSS В него невозможно войти, а стиль редактора не загрязняет страницу.
 * - Изменения следует сначала поместить в «слой, подлежащий сохранению».(pending), нажмите «Сохранить» перед записью на диск; сервер автоматически создает резервную копию перед записью на диск.
 * - Все способности могут быть отозваны: каждая key Сохранить before Снимок.
 * - не совершать никаких действий из AI сценарий,AI Могут быть выполнены только операции с белым списком.
 */

import {
  createHistory, snapMove, elementKey, keyToSelector, buildSelector, styleToCss,
  aspectSize, px, pxStr, round, clamp, GRID_PRESETS, fmt,
  parseGradSpec, gradSpec, gradCss, gradId, gradVector, gradStops, gradColorAt,
} from "./core.mjs";

const BOOT = (typeof window !== "undefined" && window.__VE_BOOT__) || {};
const TOKEN = BOOT.token || "";
const API = "/__ve";

/* Собирайте ошибки времени выполнения для облегчения устранения неполадок (а также позволяйте средствам автоматической диагностики их считывать). */
const ERRORS = (window.__VE_ERRORS__ = window.__VE_ERRORS__ || []);
window.addEventListener("error", (e) => ERRORS.push(`${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
window.addEventListener("unhandledrejection", (e) => ERRORS.push(`unhandled: ${e.reason && e.reason.message ? e.reason.message : e.reason}`));

/* ────────────────────────────── Статус ────────────────────────────── */

const S = {
  draftDirty: false,
  appliedText: "",
  lockMargin: false,
  lockPadding: false,
  lockRadius: true,
  removedKeys: new Set(),
  on: false,
  preview: false,
  embedded: false,
  marquee: false,
  marqueeItems: [],
  flashOn: false,
  pickStack: [],
  pickIndex: 0,
  pickStackPos: "",
  linkEl: null,
  blockKey: "",
  blockEl: null,
  hover: null,
  selected: null,
  editing: null,
  overrides: {},
  pending: {},
  orig: {},
  panelTab: "text",
  origText: "",
  history: createHistory(200),
  grid: { on: true, size: 8, objects: true },
  drag: null,
  toastAt: 0,
  aiOps: null,
  aiBusy: false,
  hooks: (typeof window !== "undefined" && window.__VE_HOOKS__) || null,
  autoSave: false,
  pickMode: "deepest",
  group: null,
  autoSaving: false,
  saving: false,
  lastAutoSaveAt: 0,
};

const $ = (sel, root = document) => root.querySelector(sel);
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

/* ────────────────────────────── Стиль ────────────────────────────── */

const CSS = `
:host{all:initial}
*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.ve-ui{position:fixed;inset:0;pointer-events:none;font-size:12px;line-height:1.5;color:#111}
.ve-ui>*{pointer-events:auto}
/* Чистый предварительный просмотр: скройте все плавающие слои редактора, оставив только кнопку выхода; сама страница взаимодействует как обычно */
.ve-ui.ve-preview>*:not(.ve-exit):not(.ve-stage){display:none!important}
.ve-exit{all:unset;position:fixed;right:16px;bottom:16px;z-index:70;display:none;cursor:pointer;pointer-events:auto;background:rgba(17,17,17,.88);color:#fff;border:1px solid rgba(255,255,255,.16);border-radius:999px;padding:8px 16px;font:12px/1 system-ui,sans-serif;letter-spacing:.04em;box-shadow:0 10px 30px rgba(0,0,0,.38);opacity:.75;transition:opacity .25s}
.ve-exit:hover{opacity:1}
.ve-ui.ve-preview .ve-exit{display:block}
.ve-ui.ve-preview .ve-stage{pointer-events:none!important}
.ve-ui.ve-preview .ve-stage .ve-ins{pointer-events:none!important;outline:0 dashed transparent!important}
.ve-ui.ve-preview .ve-stage .ve-ins[data-sel="1"]{outline:0 dashed transparent!important}
.ve-ui.ve-preview .ve-stage .ve-ins::before{display:none!important}
.ve-ui.ve-pure-hard .ve-exit{display:none!important}
.ve-pagenav-ui{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:30;display:flex;align-items:center;gap:4px;padding:4px;border-radius:999px;background:rgba(255,255,255,.88);backdrop-filter:blur(12px) saturate(1.25);-webkit-backdrop-filter:blur(12px) saturate(1.25);border:1px solid rgba(0,0,0,.10);box-shadow:0 10px 26px rgba(0,0,0,.16),inset 0 1px 0 rgba(255,255,255,.65);font:600 13px/1.4 Inter,system-ui,sans-serif;color:#333;max-width:calc(100vw - 40px)}
.ve-pagenav-ui button.ve-pagenav-toggle{width:30px;height:30px;flex:0 0 auto;border-radius:999px;border:0;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.14);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;color:#111;font-size:10px;line-height:1;margin:0;transition:transform .18s cubic-bezier(.22,1,.36,1),box-shadow .18s}
.ve-pagenav-ui button.ve-pagenav-toggle:hover{transform:scale(1.06);box-shadow:0 4px 14px rgba(0,0,0,.2)}
.ve-pagenav-ui button.ve-pagenav-toggle:active{transform:scale(.95)}
.ve-pagenav-ui .ve-pagenav-links{display:none;align-items:center;gap:2px;white-space:nowrap;overflow-x:auto;overflow-y:hidden;max-width:min(70vw,760px);scrollbar-width:none}
.ve-pagenav-ui .ve-pagenav-links::-webkit-scrollbar{display:none}
.ve-pagenav-ui[data-open="1"] .ve-pagenav-links{display:inline-flex}
.ve-pagenav-ui .ve-pagenav-links a{display:inline-flex;align-items:center;padding:6px 11px;border-radius:999px;text-decoration:none;color:inherit;font:600 13px/1.4 Inter,system-ui,sans-serif;opacity:.66;border:1px solid transparent;white-space:nowrap;transition:opacity .16s,background .16s}
.ve-pagenav-ui .ve-pagenav-links a:hover{opacity:.95;background:rgba(127,127,127,.16)}
.ve-pagenav-ui .ve-pagenav-links a[data-current="1"]{opacity:.95;border-color:rgba(127,127,127,.45);background:rgba(127,127,127,.10)}
.ve-pagenav-ui .ve-pagenav-empty{display:inline-flex;align-items:center;padding:6px 10px;font:500 12px/1.4 Inter,system-ui,sans-serif;opacity:.5;white-space:nowrap}
.ve-ui.ve-pure .ve-pagenav-ui{display:none!important}
.ve-ui.tb-top .ve-tb{top:14px;bottom:auto}
.ve-tb{left:50%;bottom:18px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:5px;background:#fff;border:1px solid #111;box-shadow:0 8px 24px rgba(0,0,0,.18);border-radius:8px;position:fixed;z-index:20}
.ve-tb button{all:unset;cursor:pointer;padding:6px 9px;border-radius:5px;font-size:12px;font-weight:600;color:#222;white-space:nowrap}
.ve-tb button:hover{background:#f0f0f0}
.ve-tb button[data-active="1"]{background:#111;color:#fff}
.ve-tb .sep{width:1px;height:18px;background:#ddd;margin:0 3px}
.ve-tb .save{background:#111;color:#fff}
.ve-tb .save:hover{background:#000}
.ve-tb .save[data-dirty="1"]{background:#2f5cff}
.ve-badge{display:inline-block;min-width:16px;padding:0 4px;margin-left:4px;border-radius:8px;background:#2f5cff;color:#fff;font-size:10px;line-height:16px;text-align:center}
.ve-panel{position:fixed;right:14px;top:14px;width:min(320px, calc(100vw - 28px));box-sizing:border-box;max-height:calc(100vh - 28px);overflow-x:hidden;overflow-y:auto;background:#fff;border:1px solid #111;border-radius:10px;box-shadow:0 18px 50px rgba(0,0,0,.22);z-index:60;transition:left .16s ease,right .16s ease}
.ve-panel[hidden]{display:none}
.ve-ph{display:flex;align-items:center;justify-content:space-between;padding:9px 11px;border-bottom:1px solid #111;gap:8px}
.ve-ph b{font-size:12px}
.ve-ver{flex:0 0 auto;font:10px/1 ui-monospace,Menlo,Consolas,monospace;color:#9aa3b2;background:#f1f3f7;border:1px solid #e3e7ee;border-radius:99px;padding:2px 5px;white-space:nowrap;cursor:pointer;user-select:none}
.ve-ver:hover{background:#e8ecf4;color:#5b6472}
.ve-ph code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10.5px;color:#666;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;text-align:left;max-width:150px}
.ve-close{all:unset;cursor:pointer;padding:2px 6px;font-size:14px;color:#888}
.ve-align{display:flex;gap:4px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid #f0f2f5;background:#fbfcff}
.ve-align button{all:unset;cursor:pointer;border:1px solid #dfe3ea;border-radius:5px;padding:2px 7px;font-size:11px;color:#333;background:#fff}
.ve-align button:hover{background:#eef2ff;border-color:#c7d2fe}
.ve-tabs{display:flex;border-bottom:1px solid #e6e6e6}
.ve-tabs button{all:unset;flex:1;text-align:center;padding:7px 0;cursor:pointer;font-size:12px;color:#666}
.ve-tabs button[data-on="1"]{color:#111;font-weight:700;box-shadow:inset 0 -2px 0 #111}
.ve-crumb{display:flex;flex-wrap:wrap;gap:3px;padding:5px 9px;border-bottom:1px solid #eef1f6;background:#fafbfd;font:10.5px/1.2 ui-monospace,Menlo,Consolas,monospace}
.ve-crumb button{all:unset;cursor:pointer;padding:2px 5px;border-radius:5px;color:#475569;border:1px solid transparent}
.ve-crumb button:hover{background:#eef2ff;border-color:#c7d2fe;color:#1e3a8a}
.ve-crumb button[data-on="1"]{background:#111;color:#fff}
.ve-body{padding:11px}
.ve-row{display:flex;align-items:center;gap:6px;margin:6px 0}
.ve-row>label{flex:0 0 62px;color:#666;font-size:11.5px}
.ve-row input[type=text],.ve-row input[type=number],.ve-row select,.ve-row textarea{flex:1;min-width:0;border:1px solid #ddd;border-radius:5px;padding:4px 6px;font-size:12px;background:#fafafa;color:#111;outline:none}
.ve-row input:focus,.ve-row select:focus,.ve-row textarea:focus{border-color:#111;background:#fff}
.ve-row textarea{min-height:64px;resize:vertical;font-family:inherit;line-height:1.5}
.ve-2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.ve-chip{display:flex;gap:4px;flex-wrap:wrap}
.ve-chip button{all:unset;cursor:pointer;border:1px solid #ddd;border-radius:5px;padding:3px 7px;font-size:11px;color:#333}
.ve-chip button[data-on="1"]{background:#111;color:#fff;border-color:#111}
.ve-btn{all:unset;box-sizing:border-box;cursor:pointer;display:block;width:100%;text-align:center;border:1px solid #111;border-radius:6px;padding:7px;font-size:12px;font-weight:600;margin-top:7px;color:#111}
.ve-btn:hover{background:#111;color:#fff}
.ve-btn.primary{background:#111;color:#fff}
.ve-btn.primary:hover{background:#000}
.ve-btn.danger{border-color:#c0392b;color:#c0392b}
.ve-btn.danger:hover{background:#c0392b;color:#fff}
.ve-hint{margin:8px 0 0;color:#888;font-size:11px;line-height:1.5;word-break:break-word}
.ve-modal .ve-row{margin:6px 0}
.ve-modal .ve-q4{display:flex;gap:4px;align-items:center}
.ve-modal .ve-q4 input{flex:1;min-width:0;border:1px solid #ddd;border-radius:5px;padding:4px 5px;font-size:12px;background:#fafafa;outline:none}
.ve-pf{position:sticky;bottom:0;display:flex;gap:5px;padding:8px 9px;border-top:1px solid rgba(17,17,17,.10);background:#fbfcfe !important;z-index:3;border-radius:0 0 12px 12px}
.ve-pf .ve-btn{flex:1 1 0;min-width:0;margin-top:0;font-size:11px;padding:7px 2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box}
.ve-suffix{color:#999;font-size:11px;flex:0 0 auto}
/* —— Редактор градиентов: Pull Bar + Точка + Прозрачность + угловой диск —— */
.ve-gradbar{position:relative;height:22px;margin:9px 4px 16px;border-radius:6px;border:1px solid #d9dde5;cursor:crosshair;
  background-image:linear-gradient(45deg,#eceff4 25%,transparent 25%),linear-gradient(-45deg,#eceff4 25%,transparent 25%),
    linear-gradient(45deg,transparent 75%,#eceff4 75%),linear-gradient(-45deg,transparent 75%,#eceff4 75%);
  background-size:10px 10px;background-position:0 0,0 5px,5px -5px,-5px 0}
.ve-gradbar .ve-gradfill{position:absolute;inset:0;border-radius:5px;pointer-events:none}
.ve-graddot{position:absolute;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;padding:0;border-radius:50%;border:2px solid #fff;
  box-shadow:0 0 0 1px rgba(17,17,17,.35),0 1px 3px rgba(0,0,0,.35);cursor:grab;touch-action:none;z-index:1}
.ve-graddot[data-on="1"]{box-shadow:0 0 0 2px #2f5cff,0 1px 4px rgba(0,0,0,.4);z-index:2}
.ve-graddot[data-del="1"]{box-shadow:0 0 0 2px #e11d48,0 0 14px rgba(225,29,72,.7);border-color:#fff;z-index:3}
.ve-graddot[data-del="1"]::after{content:"✕";position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  font-size:9px;font-weight:700;line-height:1;color:#fff;border-radius:50%;background:rgba(225,29,72,.72);pointer-events:none}
.ve-grad-swatch{flex:0 0 34px;height:26px;padding:0;border:1px solid #ddd;border-radius:5px;background:none}
.ve-grad-hex{flex:1;min-width:0;border:1px solid #ddd;border-radius:5px;padding:4px 6px;font-size:12px;background:#fafafa;color:#111;outline:none}
.ve-grad-num{flex:0 0 50px;border:1px solid #ddd;border-radius:5px;padding:4px 4px;font-size:12px;background:#fafafa;color:#111;text-align:center;outline:none}
.ve-mini{all:unset;cursor:pointer;border:1px solid #ddd;border-radius:5px;padding:4px 7px;font-size:11px;color:#333;background:#fff;flex:0 0 auto}
.ve-mini:hover{background:#f3f4f6}
.ve-mini:disabled{opacity:.4;cursor:default}
.ve-row input[type=range]{flex:1;min-width:0;accent-color:#111}
.ve-dial{position:relative;width:40px;height:40px;border-radius:50%;border:1px solid #d9dde5;flex:0 0 auto;margin:2px 2px 2px 0;
  background:radial-gradient(circle at 50% 50%,#fff 0 42%,#eef1f6 43% 100%);touch-action:none;cursor:grab}
.ve-dial::after{content:"";position:absolute;left:50%;top:50%;width:5px;height:5px;margin:-2.5px 0 0 -2.5px;border-radius:50%;background:#9aa3b2}
.ve-dial-needle{position:absolute;left:50%;top:50%;width:2px;height:15px;margin:-15px 0 0 -1px;border-radius:2px;background:#2f5cff;
  transform-origin:50% 100%;pointer-events:none}
.ve-quad{display:flex;gap:4px;align-items:center;flex:1;min-width:0}
.ve-quad input{flex:1;min-width:0;width:100%;border:1px solid #ddd;border-radius:5px;padding:4px 5px;font-size:12px;background:#fafafa;color:#111;outline:none}
.ve-quad input:focus{border-color:#111;background:#fff}
.ve-lock{border:1px solid #ddd;background:#fff;border-radius:5px;cursor:pointer;font-size:11px;line-height:1;padding:4px 6px;flex:0 0 auto}
.ve-lock[data-on="1"]{background:#111;color:#fff;border-color:#111}
#lockBtn[data-on="1"]{background:#111!important;color:#fff!important;border-color:#111!important}
.ve-quick button.ins{color:#0a7a4e;border-color:#bfe3d0}
.ve-force-select ::selection,.ve-force-select *::selection{background:#2f5cff!important;color:#fff!important}
.ve-force-select textarea::selection,.ve-force-select input::selection{background:#2f5cff!important;color:#fff!important}
.ve-force-select{user-select:text!important;-webkit-user-select:text!important}
.ve-force-select input,.ve-force-select textarea{user-select:text!important;-webkit-user-select:text!important}
.ve-layers{max-height:240px;overflow:auto;border:1px solid #e5e7eb;border-radius:6px;margin:0 0 8px;background:#fff}
.ve-layer{display:flex;align-items:center;gap:4px;padding:3px 6px;font:11px/1.5 Consolas,monospace;color:#334155;cursor:pointer;white-space:nowrap;overflow:hidden}
.ve-layer:hover{background:#eef2ff}
.ve-layer[data-sel="1"]{background:#dbeafe;color:#1d4ed8;font-weight:600}
.ve-layer .lt{color:#93a3b8}
.ve-layer .lh{margin-left:auto;border:0;background:none;cursor:pointer;color:#94a3b8;padding:0 3px}
.ve-layer .lh:hover{color:#b91c1c}
.ve-left{position:fixed;left:14px;top:50%;transform:translateY(-50%);z-index:12;display:flex;flex-direction:column;gap:5px;transition:transform .26s cubic-bezier(.22,1,.36,1),opacity .26s cubic-bezier(.22,1,.36,1);
  background:rgba(255,255,255,.97);border:1px solid #e5e7eb;border-radius:12px;padding:8px;width:126px;
  box-shadow:0 12px 34px rgba(15,23,42,.18);font:12px/1.2 Inter,system-ui,sans-serif}
.ve-left h4{margin:2px 0 5px;font-size:10.5px;color:#8a93a6;font-weight:600;letter-spacing:.05em}
.ve-left{cursor:grab}
.ve-left h4{cursor:grab}
.ve-left[data-dragging="1"]{cursor:grabbing;transition:none!important;user-select:none}
.ve-left[data-moved="1"]{transform:none}
.ve-left[data-moved="1"][data-closed="1"]{transform:translateX(calc(-100% - 24px));opacity:0;pointer-events:none}
.ve-left[data-closed="1"]{transform:translateY(-50%) translateX(calc(-100% - 24px));opacity:0;pointer-events:none}
.ve-dockclose{position:absolute;right:6px;top:5px;width:20px;height:20px;padding:0;justify-content:center;border:1px solid #e5e7eb;border-radius:6px;background:#fff;color:#94a3b8;font-size:13px;line-height:1;cursor:pointer}
.ve-dockclose:hover{background:#fef2f2;border-color:#fecaca;color:#dc2626}
.ve-left button{display:flex;align-items:center;height:29px;border:1px solid #e5e7eb;background:#fff;border-radius:8px;font-size:12px;color:#333;cursor:pointer;padding:0 8px;text-align:left}
.ve-left button:hover{background:#f3f4f6;border-color:#c9cfdb}
.ve-left .sep{height:1px;background:#eef0f4;margin:3px 0}
.ve-outline{position:fixed;border:1px solid #2f5cff;pointer-events:none;z-index:5;display:none;will-change:transform,width,height}
.ve-outline .ve-lbl{position:absolute;left:-1px;top:-19px;background:#2f5cff;color:#fff;font-size:10px;padding:1px 5px;border-radius:3px 3px 0 0;white-space:nowrap;font-family:ui-monospace,monospace}
.ve-hover{position:fixed;border:1px dashed #2f5cff;background:rgba(47,92,255,.06);pointer-events:none;z-index:4;display:none}
.ve-handle{position:absolute;width:9px;height:9px;background:#fff;border:1.5px solid #2f5cff;border-radius:2px;pointer-events:auto;z-index:6}
.ve-handle[data-dir=nw]{left:-5px;top:-5px;cursor:nwse-resize}
.ve-handle[data-dir=n]{left:50%;top:-5px;margin-left:-5px;cursor:ns-resize}
.ve-handle[data-dir=ne]{right:-5px;top:-5px;cursor:nesw-resize}
.ve-handle[data-dir=e]{right:-5px;top:50%;margin-top:-5px;cursor:ew-resize}
.ve-handle[data-dir=se]{right:-5px;bottom:-5px;cursor:nwse-resize}
.ve-handle[data-dir=s]{left:50%;bottom:-5px;margin-left:-5px;cursor:ns-resize}
.ve-handle[data-dir=sw]{left:-5px;bottom:-5px;cursor:nesw-resize}
.ve-handle[data-dir=w]{left:-5px;top:50%;margin-top:-5px;cursor:ew-resize}
.ve-guide{position:fixed;background:#ff3b8d;pointer-events:none;z-index:7;display:none}
.ve-guide[data-kind="centerX"],.ve-guide[data-kind="centerY"]{background:#22c55e}
.ve-guide[data-axis=x]{width:1px;top:0;bottom:0}
.ve-guide[data-axis=y]{height:1px;left:0;right:0}
.ve-marquee{position:fixed;display:none;border:1.5px solid #2f5cff;background:rgba(47,92,255,.10);z-index:8;pointer-events:none;box-shadow:0 0 0 9999px rgba(15,23,42,.18)}
.ve-embed-hint{position:fixed;left:50%;top:14px;transform:translateX(-50%);background:#111;color:#fff;padding:6px 14px;border-radius:999px;font-size:12px;z-index:45;display:none;pointer-events:none}
.ve-embed .ve-tb,.ve-embed .ve-off{display:none!important}
.ve-flash{position:fixed;display:none;pointer-events:none;z-index:9;border:2px solid #ff3b8d;box-shadow:0 0 0 2px rgba(255,59,141,.35);animation:veBlink .5s ease-in-out 0s 7 alternate}
@keyframes veBlink{from{opacity:1}to{opacity:.15}}
.ve-quick{display:flex;gap:4px;flex-wrap:wrap;padding:6px 11px;border-bottom:1px solid #f0f2f5;background:#fbfcff}
.ve-quick button{all:unset;cursor:pointer;border:1px solid #dfe3ea;border-radius:5px;padding:2px 7px;font-size:11px;color:#333;background:#fff}
.ve-quick button:hover{background:#eef2ff;border-color:#b9c5f2}
.ve-quick button[data-on="1"]{background:#111;color:#fff;border-color:#111}
.ve-info{padding:5px 11px;font-size:10.5px;color:#7a8397;border-bottom:1px solid #f5f6f9;font-family:ui-monospace,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ve-linkrow{display:flex;align-items:center;gap:6px;margin:6px 0}
.ve-linkrow label{flex:0 0 62px;color:#666;font-size:11.5px}
.ve-linkrow input{flex:1;min-width:0;border:1px solid #ddd;border-radius:5px;padding:4px 6px;font-size:12px;background:#fafafa;color:#111;outline:none}
.ve-linkrow input:focus{border-color:#111;background:#fff}
.ve-grid{position:fixed;inset:0;pointer-events:none;z-index:1;display:none;opacity:.42}
.ve-pageguides{position:fixed;inset:0;pointer-events:none;z-index:6;display:none}
.ve-pageguides[data-on="1"]{display:block}
.ve-pageguides i{position:absolute;background:#ff3b8d;opacity:.9}
.ve-pageguides i.x{top:0;bottom:0;width:1px}
.ve-pageguides i.y{left:0;right:0;height:1px}
.ve-pageguides b{position:absolute;background:#ff3b8d;color:#fff;font:10px/1.4 ui-monospace,monospace;padding:1px 4px;border-radius:3px;transform:translate(-50%,-50%)}
.ve-guidebtn{position:fixed;right:14px;bottom:70px;z-index:65;border:1px solid #111;background:#fff;color:#111;border-radius:999px;padding:6px 12px;font:600 11.5px/1.2 Inter,system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.12)}
.ve-guidebtn:hover{background:#111;color:#fff}
.ve-quick-rot{display:flex;align-items:center;gap:4px;padding:6px 10px;border-bottom:1px solid #f0f2f5;font-size:11px;color:#333;background:#fff}
.ve-quick-rot label{display:flex;align-items:center;gap:3px;flex:1}
.ve-quick-rot input{width:52px;border:1px solid #dfe3ea;border-radius:5px;padding:3px 4px;font-size:11px}
.ve-quick-rot button{all:unset;cursor:pointer;border:1px solid #dfe3ea;border-radius:5px;padding:2px 6px;font-size:11px;background:#fff}
.ve-quick-rot button:hover{background:#eef2ff}
.ve-stools{position:fixed;left:14px;top:64px;z-index:66;display:flex;align-items:center;gap:4px;padding:5px;background:#fff;border:1px solid #111;border-radius:10px;box-shadow:0 10px 26px rgba(0,0,0,.14);font:12px/1.2 Inter,system-ui,sans-serif}
.ve-stools[hidden]{display:none}
.ve-stools button{all:unset;cursor:pointer;padding:5px 8px;border-radius:6px;color:#111;font-size:12px;white-space:nowrap}
.ve-stools button:hover{background:#eef2ff}
.ve-stools button[data-on="1"]{background:#111;color:#fff}
.ve-stools .sep2{width:1px;height:18px;background:#e5e7eb;margin:0 3px}
.ve-smenu{position:absolute;left:0;top:38px;min-width:150px;background:#fff;border:1px solid #111;border-radius:8px;box-shadow:0 14px 30px rgba(0,0,0,.16);padding:6px}
.ve-smenu[hidden]{display:none}
.ve-smenu label{display:flex;align-items:center;gap:7px;padding:6px 8px;border-radius:5px;cursor:pointer;font-size:12px;color:#111}
.ve-smenu label:hover{background:#f3f6ff}
.ve-ui.ve-dark .ve-tb,.ve-ui.ve-dark .ve-panel,.ve-ui.ve-dark .ve-guidebox,.ve-ui.ve-dark .ve-stools{background:#151922;color:#e8ecf5;border-color:#3a4356}
.ve-ui.ve-dark .ve-tb button,.ve-ui.ve-dark .ve-panel,.ve-ui.ve-dark .ve-panel label,.ve-ui.ve-dark .ve-guidebox{color:#e8ecf5}
.ve-ui.ve-dark .ve-tb button:hover,.ve-ui.ve-dark .ve-stools button:hover{background:#263041}
.ve-ui.ve-dark .ve-stools button,.ve-ui.ve-dark .ve-smenu label{color:#e8ecf5}
.ve-ui.ve-dark .ve-smenu{background:#151922;border-color:#3a4356}
.ve-ui.ve-dark .ve-panel input,.ve-ui.ve-dark .ve-panel select,.ve-ui.ve-dark .ve-panel textarea{background:#0f131a;color:#e8ecf5;border-color:#3a4356}
.ve-guidebox{position:fixed;right:14px;top:64px;z-index:70;width:250px;background:#fff;border:1px solid #111;border-radius:10px;box-shadow:0 18px 44px rgba(0,0,0,.18);font:12px/1.5 Inter,system-ui,sans-serif;color:#111;padding:10px}
.ve-guidebox[hidden]{display:none}
.ve-gb-head{display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:8px}
.ve-gb-head button{all:unset;cursor:pointer;padding:0 4px;font-size:16px;line-height:1}
.ve-gb-row{display:flex;gap:8px;align-items:center;margin:5px 0}
.ve-gb-row label{flex:1;display:flex;align-items:center;gap:4px;font-size:11px;color:#555}
.ve-gb-row input[type=number]{width:58px;border:1px solid #dfe3ea;border-radius:5px;padding:3px 4px;font-size:11px}
.ve-gb-chk{display:flex;align-items:center;gap:6px;font-size:11px;color:#333;margin:6px 0}
.ve-gb-foot{display:flex;justify-content:space-between;align-items:center;margin-top:8px;font-size:10px;color:#999}
.ve-gb-foot button{all:unset;cursor:pointer;color:#2f5cff;font-size:11px}
.ve-toast{position:fixed;left:50%;top:64px;transform:translateX(-50%);background:#111;color:#fff;padding:7px 14px;border-radius:20px;font-size:12px;z-index:40;opacity:0;transition:opacity .2s;pointer-events:none;white-space:nowrap}
.ve-toast[data-show="1"]{opacity:1}
.ve-stage{position:fixed;inset:0;pointer-events:none;z-index:3}
.ve-stage .ve-ins{position:absolute;pointer-events:auto;touch-action:none;outline:0 dashed transparent;user-select:none;-webkit-user-select:none}
.ve-stage .ve-ins[data-sel="1"]{outline:1px solid #2f5cff}
/* Тонкие компоненты (например, вертикальные разделительные линии) добавляются с помощью прозрачной горячей зоны. Мышь может схватить его, даже если он находится всего в нескольких пикселях, и не щелкнет случайно по всей странице позади него. canvas */
.ve-stage .ve-ins[data-thin="1"]::before{content:"";position:absolute;inset:-9px;border-radius:8px}
.ve-modal{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:460px;max-width:calc(100vw - 30px);background:#fff;border:1px solid #111;border-radius:12px;box-shadow:0 24px 70px rgba(0,0,0,.3);z-index:50}
.ve-modal[hidden]{display:none}
.ve-mh{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid #111}
.ve-mh b{font-size:13px}
.ve-mb{padding:12px}
.ve-ai-list{margin:9px 0 0;max-height:200px;overflow:auto;border:1px solid #eee;border-radius:6px;padding:7px 9px;font-size:11.5px;color:#333;background:#fafafa}
.ve-ai-list div{padding:2px 0;border-bottom:1px dashed #eee}
.ve-ai-list div:last-child{border:0}
.ve-ai-list .t{color:#2f5cff;font-weight:600}
.ve-off{position:fixed;right:16px;bottom:16px;z-index:60;border:1px solid #111;background:#fff;border-radius:22px;padding:8px 14px;cursor:pointer;font-size:12px;font-weight:700;box-shadow:0 6px 20px rgba(0,0,0,.16)}
.ve-off:hover{background:#111;color:#fff}
.ve-chrome-restore{position:fixed;right:10px;bottom:10px;z-index:70;width:30px;height:30px;padding:0;display:flex;align-items:center;justify-content:center;border:1px solid #111;border-radius:50%;background:rgba(255,255,255,.72);backdrop-filter:blur(6px);cursor:pointer;font-size:14px;line-height:1;opacity:.45;box-shadow:0 4px 14px rgba(0,0,0,.12);transition:opacity .15s}
.ve-chrome-restore:hover{opacity:1}
.ve-ui.ve-dark .ve-chrome-restore{background:rgba(21,25,34,.82);color:#e8ecf5;border-color:#3a4356}
.ve-tb .ve-hidebar{color:#888;padding:6px 7px}
.ve-tb .ve-hidebar:hover{background:#fef2f2;color:#dc2626}
.ve-stools .ve-hidebar:hover{background:#fef2f2;color:#dc2626}
[hidden]{display:none!important}
`;

/* ────────────────────────────── UI скелет ────────────────────────────── */

const VE_VERSION = "1.1.0";
// Окно чистого просмотра(?ve_pure=1): скройте редактор сразу после выполнения скрипта, чтобы избежать обновления./Интерфейс мигает при записи экрана
const PURE_BOOT = (() => {
  try { return new URLSearchParams(location.search).get("ve_pure") === "1"; } catch { return false; }
})();

const host = document.createElement("div");
host.id = "__ve_host";
host.setAttribute("data-ve-host", "");
host.style.cssText = "position:fixed;inset:0;z-index:2147483000;pointer-events:none;";
host.style.userSelect = "text";
host.style.webkitUserSelect = "text";
document.documentElement.appendChild(host);
const shadow = host.attachShadow({ mode: "open" });
shadow.innerHTML = `
<style>${CSS}</style>
<div class="ve-ui" id="ui">
  <div class="ve-grid" id="grid"></div>
  <div class="ve-stage" id="stage"></div>
  <div class="ve-hover" id="hover"><span class="ve-lbl"></span></div>
  <div class="ve-outline" id="outline">
    <span class="ve-lbl"></span>
    <i class="ve-handle" data-dir="nw"></i><i class="ve-handle" data-dir="n"></i><i class="ve-handle" data-dir="ne"></i>
    <i class="ve-handle" data-dir="e"></i><i class="ve-handle" data-dir="se"></i><i class="ve-handle" data-dir="s"></i>
    <i class="ve-handle" data-dir="sw"></i><i class="ve-handle" data-dir="w"></i>
  </div>
  <div class="ve-guide" id="guideX" data-axis="x"></div>
  <div class="ve-guide" id="guideY" data-axis="y"></div>
  <div class="ve-marquee" id="marquee"></div>
  <div class="ve-flash" id="flash"></div>
  <div class="ve-pageguides" id="pageGuides"></div>
  <div class="ve-stools" id="stools" hidden>
    <button data-sact="align-left" title="По левому краю">⇤</button>
    <button data-sact="align-centerX" title="По центру по горизонтали">↔</button>
    <button data-sact="align-right" title="По правому краю">⇥</button>
    <span class="sep2"></span>
    <button data-sact="theme" id="stTheme">Тёмная</button>
    <button data-sact="fixate" title="Применить изменения к исходному коду (относительные стили, не перезаписывая исходный CSS)">Применить</button>
    <button data-sact="styles" title="Применить сохранённый стиль">Стили</button>
    <button data-sact="more" id="stMore">☰</button>
    <button data-sact="hide-stools" class="ve-hidebar" title="Скрыть верхнюю панель (H — скрыть/показать обе)">✕</button>
    <div class="ve-smenu" id="smenu" hidden>
      <label><input type="checkbox" id="stAuto" disabled> Автосохранение (только вручную)</label>
      <label><input type="checkbox" id="stGrid"> Привязка к сетке</label>
      <label><input type="checkbox" id="stObjects"> Привязка к элементам / осевым линиям</label>
    </div>
  </div>
  <button type="button" class="ve-guidebtn" id="guideBtn" title="Поля страницы / направляющие макета (с привязкой)">Направляющие</button>
  <div class="ve-guidebox" id="guideBox" hidden>
    <div class="ve-gb-head"><b>Поля страницы / направляющие</b><button data-gact="close" title="Закрыть">×</button></div>
    <div class="ve-gb-row"><label>Сверху <input type="number" id="gTop" min="0" step="1"></label><label>Снизу <input type="number" id="gBottom" min="0" step="1"></label></div>
    <div class="ve-gb-row"><label>Слева <input type="number" id="gLeft" min="0" step="1"></label><label>Справа <input type="number" id="gRight" min="0" step="1"></label></div>
    <label class="ve-gb-chk"><input type="checkbox" id="gCenterX"> Вертикальная ось</label>
    <label class="ve-gb-chk"><input type="checkbox" id="gCenterY"> Горизонтальная ось</label>
    <div class="ve-gb-foot"><span>Автопривязка при перетаскивании элементов</span><button data-gact="off">Скрыть направляющие</button></div>
  </div>

  <div class="ve-pagenav-ui" id="vePagenav" hidden>
    <button type="button" class="ve-pagenav-toggle" id="vePagenavToggle" aria-label="Развернуть/свернуть навигацию по страницам">▶</button>
    <span class="ve-pagenav-links" id="vePagenavLinks"></span>
  </div>
  <div class="ve-tb" id="tb" hidden>
    <button data-act="select" data-active="1" title="Выбор элемента (V)">Выбрать</button>
    <button data-act="text" title="Редактировать текст (T)">Текст</button>
    <span class="sep"></span>
    <button data-act="undo" title="Отменить (Ctrl+Z)">↶</button>
    <button data-act="redo" title="Повторить (Ctrl+Shift+Z)">↷</button>
    <span class="sep"></span>
    <button data-act="grid" data-active="1" title="Привязка к сетке">Сетка</button>
    <select id="gridSize" title="Шаг сетки" style="all:unset;cursor:pointer;border:1px solid #ddd;border-radius:5px;padding:4px 4px;font-size:11.5px"></select>
    <button data-act="device-pc" title="Открыть версию для ПК">ПК</button>
    <button data-act="device-phone" title="Открыть версию для телефона (окно 430×900)">Телефон</button>
    <span class="sep"></span>
    <button data-act="cam-hand" data-active="0" title="Панорама: тяните страницу мышью (или зажмите пробел / среднюю кнопку мыши)">✥ Рука</button>
    <button data-act="zoom-out" title="Отдалить (Ctrl+колесо вниз)">−</button>
    <button data-act="zoom-reset" id="zoomLabel" title="Сбросить масштаб и панораму (100%)">100%</button>
    <button data-act="zoom-in" title="Приблизить (Ctrl+колесо вверх)">+</button>
    <span class="sep"></span>
    <button data-act="delete-el" title="Удалить выбранный элемент (Delete)">🗑 Удалить</button>
    <button data-act="objects" data-active="1" title="Привязка к краям и осевым линиям элементов">Выравнивание</button>
    <button data-act="guides" title="Поля страницы / направляющие макета (с привязкой)">Направляющие</button>
    <button data-act="pick-mode" data-active="0" title="Сейчас «элемент» (выбирается минимальный элемент под курсором); нажмите, чтобы переключить на «контейнер». Shift+клик — выбрать родительский контейнер">Элемент</button>
    <span class="sep"></span>
    <button data-act="ai" title="AI-правка">AI</button>
    <button data-act="newwin" title="Просмотр страницы: открыть всю страницу в новом окне (F11 — полноэкранный режим)">⛶ Просмотр страницы</button>
    <button data-act="pure" title="Чистое окно просмотра: новое окно без интерфейса редактора (после обновления остаётся чистым, удобно для записи экрана)">Окно чистого просмотра</button>
    <button data-act="preview" title="Просмотр (скрыть редактор)">Просмотр</button>
    <button data-act="save" class="save" title="Сохранить (Ctrl+S)">Сохранить<span class="ve-badge" id="dirty" hidden>0</span></button>
    <button data-act="hide-tb" class="ve-hidebar" title="Скрыть нижнюю панель (H — скрыть/показать обе)">✕</button>
  </div>

  <div class="ve-left" id="leftDock">
    <button class="ve-dockclose" data-act="dock-close" title="Свернуть панель компонентов (или нажмите на ярлык у левого края)">×</button>
    <h4>Добавить контент</h4>
    <button data-act="ld-text" title="вставить текст">+ Текст</button>
    <button data-act="ld-image" title="Загрузить/вставить изображение">+ Изображение</button>
    <button data-act="ld-svg" title="Вставить SVG">+ SVG</button>
    <button data-act="ld-three" title="Вставить холст Three.js 3D">+ Three.js</button>
    <div class="sep"></div>
    <h4>Компоненты</h4>
    <button data-act="ld-nav" title="Вставить панель навигации">Навигация</button>
    <button data-act="ld-button" title="Вставить кнопку">Кнопка</button>
    <button data-act="ld-card" title="Вставить карточку">Карточка</button>
    <button data-act="ld-divider" title="Вставить разделитель">Разделитель</button>
    <button data-act="ld-pagelink" title="Вставить ссылку на другую страницу">Ссылка на страницу</button>
    <div class="sep"></div>
    <h4>Слои</h4>
    <div class="ve-layers" id="layerTree"></div>
    <button data-act="layer-refresh" title="Обновить дерево слоев">Обновить слои</button>
    <button data-act="export-code" title="Экспортировать HTML + CSS выбранного элемента">Экспорт кода</button>
  </div>

  <div class="ve-panel ve-force-select" id="panel" hidden>
    <div class="ve-ph">
      <b id="elTag">Элемент</b>
      <span class="ve-ver" id="veVer" role="button" title="Версия ядра редактора; нажмите, чтобы обновить ядро просмотра"></span>
      <code id="elPath"></code>
      <button class="ve-close" data-act="deselect" title="Снять выделение (Esc)">✕</button>
    </div>
    <div class="ve-info" id="elInfo"></div>
    <div class="ve-quick" id="quick">
      <button data-act="quick-hide" title="Скрыть / показать этот элемент">👁 Скрыть</button>
      <button data-act="pick-parent" title="Выбрать родителя">↑ Родитель</button>
      <button data-act="quick-flash" title="Подсветка: выбранный элемент мигает несколько раз">✦ Подсветка</button>
      
      <button data-act="pick-up" title="Shift+клик: переключиться на более верхний элемент">⌃ Выше</button>
      <button data-act="pick-down" title="Выбрать более вложенный элемент">⌄ Ниже</button>
      <button data-act="pick-icon" title="Выбрать иконку/SVG внутри кнопки (или Alt+клик по иконке)">◇ Иконка</button>
      <button data-act="edit-block" title="Редактировать весь текст как абзац (объединяет пословную анимацию)">Весь текст</button>
      <button data-act="resp-center" title="Адаптивное центрирование: left:50% + translateX(-50%), остаётся по центру при изменении окна">⇔ Адаптивное центрирование</button>
      <button data-act="parent-fill" title="Растянуть родительский контейнер на всю строку и отцентрировать, затем центрировать элемент относительно страницы">⇔ Родитель на всю ширину</button>
      <button data-act="lock-containers" id="locksBtn" title="Блокировать ширину/позицию контейнера (чтобы не зафиксировать px); высота остаётся настраиваемой">🔒 Блокировка контейнера</button>
      <div class="ve-quick-rot">
        <label>Поворот <input type="number" id="qRotate" step="1" placeholder="0"><span>°</span></label>
        <button data-qrot="-90" title="Против часовой стрелки на 90°">↺90</button>
        <button data-qrot="-15" title="Против часовой стрелки на 15°">↺</button>
        <button data-qrot="15" title="По часовой стрелке на 15°">↻</button>
        <button data-qrot="90" title="По часовой стрелке на 90°">↻90</button>
        <button data-qrot="0" title="Сбросить поворот">Сброс</button>
      </div>
      <button data-act="delete-el" title="Удалить элемент (Del); можно восстановить через «Сбросить этот элемент»">🗑 Удалить</button>
    </div>
    <div class="ve-crumb" id="crumb"></div>
    <div class="ve-tabs" id="tabs">
      <button data-tab="text" data-on="1">Текст</button>
      <button data-tab="image">Изображение</button>
      <button data-tab="style">Внешний вид</button>
      <button data-tab="size">Макет</button>
      <button data-tab="ov" hidden>Компонент</button>
    </div>
    <div class="ve-body">
      <div data-pane="text">
        <div class="ve-row" id="tRunRow" hidden><label>Фрагмент текста</label><select id="tRunSelect" title="Если в контейнере несколько текстовых фрагментов, выберите нужный"></select></div>
        <div class="ve-row"><label>Содержимое</label><textarea id="tContent"></textarea></div>
        <div class="ve-row"><label>Размер шрифта</label><input type="number" id="tSize" step="1"><span style="color:#999;font-size:11px">px</span>
          <label style="flex:0 0 auto;margin-left:6px">Насыщенность</label><select id="tWeight" style="flex:0 0 70px"></select></div>
        <div class="ve-row"><label>Высота строки</label><input type="number" id="tLine" step="1"><span class="ve-suffix">px</span>
          <label style="flex:0 0 auto;margin-left:6px">Межбуквенный интервал</label><input type="number" id="tSpacing" step="0.5"><span class="ve-suffix">px</span></div>
        <div class="ve-row" id="tColorModeRow"><label>Цвет</label><div class="ve-chip" id="tColorMode">
          <button type="button" data-mode="solid">Однотонный</button><button type="button" data-mode="grad">Градиент</button>
        </div></div>
        <div class="ve-row" id="tSolidRow"><label></label><input type="color" id="tColor" style="flex:0 0 36px;height:26px;padding:0;border:1px solid #ddd;border-radius:5px;background:none">
          <input type="text" id="tColorHex" placeholder="#111111"></div>
        <div id="tGradBox" hidden>
          <div class="ve-gradbar" id="tGradBar" title="Кликните по полосе, чтобы добавить точку; перетаскивайте точки для настройки; потяните точку вверх/вниз за пределы полосы, чтобы удалить"><div class="ve-gradfill" id="tGradFill"></div></div>
          <div class="ve-row"><label id="tStopLabel">Точка 1/2</label><input type="color" class="ve-grad-swatch" id="tStopColor"><input type="text" class="ve-grad-hex" id="tStopHex"><button type="button" class="ve-mini" id="tStopDel" title="Удалить эту точку">×</button></div>
          <div class="ve-row"><label>Прозрачность</label><input type="range" id="tStopAlpha" min="0" max="100" step="1"><input type="number" class="ve-grad-num" id="tStopAlphaNum" min="0" max="100" step="1"><span class="ve-suffix">%</span></div>
          <div class="ve-row"><label>Угол</label><div class="ve-dial" id="tGradDial" title="Потяните диск, чтобы изменить угол градиента"><span class="ve-dial-needle" id="tGradNeedle"></span></div><input type="number" class="ve-grad-num" id="tGradAngle" min="0" max="360" step="1"><span class="ve-suffix">°</span></div>
        </div>
        <div class="ve-row"><label>Выравнивание</label><div class="ve-chip" id="tAlign">
          <button data-align="left">Слева</button><button data-align="center">По центру</button><button data-align="right">Справа</button><button data-align="justify">По ширине</button>
        </div></div>
        <p class="ve-hint" id="tTextHint" hidden></p>
        <div class="ve-row"><label>Шрифт</label><select id="tFamily">
          <option value="">Наследовать</option>
          <option value="Inter, ui-sans-serif, system-ui, sans-serif">Inter</option>
          <option value="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif">Системный без засечек</option>
          <option value="'Microsoft YaHei', 'PingFang SC', sans-serif">Microsoft YaHei</option>
          <option value="'Songti SC', SimSun, serif">SimSun</option>
          <option value="'Kaiti SC', KaiTi, serif">KaiTi</option>
          <option value="Georgia, 'Times New Roman', serif">Georgia</option>
          <option value="ui-monospace, Menlo, Consolas, monospace">Моноширинный</option>
        </select></div>
        <div class="ve-linkrow" id="linkRow" hidden><label>Ссылка</label><input type="text" id="tHref" placeholder="https://… или #якорь или /путь (в режиме редактирования переход не выполняется)"></div>

                <div class="ve-row" style="margin-top:10px"><span style="font-size:11px;color:#94a3b8;letter-spacing:.04em">Текстовые эффекты (при выделении текста)</span></div>
        <div class="ve-row"><label><input type="checkbox" id="tStrokeOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Обводка текста</label><input type="color" id="tStrokeColor" style="flex:0 0 36px;height:26px;padding:0;border:1px solid #ddd;border-radius:5px;background:none"><input type="number" id="tStrokeWidth" placeholder="px" style="flex:0 0 62px"><span class="ve-suffix">px</span></div>
        <div class="ve-row"><label><input type="checkbox" id="tShadowOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Тень текста</label><input type="number" id="tShadowY" placeholder="Y" style="flex:0 0 52px"><input type="number" id="tShadowBlur" placeholder="Размытие" style="flex:0 0 62px"><input type="number" id="tShadowAlpha" step="0.05" min="0" max="1" placeholder="Прозрачность" style="flex:0 0 70px"></div>
        <div class="ve-row"><label><input type="checkbox" id="tGlassOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Матовое стекло (текст)</label><input type="range" id="tGlassBlur" min="0" max="40" step="1"><input type="number" id="tGlassBlurNum" min="0" max="40" step="1" style="flex:0 0 62px"><span class="ve-suffix">px</span></div>
      </div>

      <div data-pane="image" hidden>
        <div class="ve-row" id="iColorModeRow" hidden><label>Цвет</label><div class="ve-chip" id="iColorMode">
          <button type="button" data-mode="solid">Однотонный</button><button type="button" data-mode="grad">Градиент</button><button type="button" data-mode="bg">Фон</button>
        </div></div>
        <div class="ve-row" id="iColorRow" hidden><label></label><input type="text" id="iColor" placeholder="#E2DBC8 / inherit"></div>
        <div id="iBgBox" hidden>
          <div class="ve-row"><label>Цвет фона</label><input type="color" class="ve-grad-swatch" id="iBgColor"><input type="text" class="ve-grad-hex" id="iBgHex" placeholder="#232428"></div>
          <div class="ve-row"><label>Непрозрачность</label><input type="range" id="iBgAlpha" min="0" max="100" step="1"><input type="number" class="ve-grad-num" id="iBgAlphaNum" min="0" max="100" step="1"><span class="ve-suffix">%</span></div>
          <div class="ve-row"><label>Матовое стекло</label><div class="ve-chip" id="iBgBlur">
            <button type="button" data-blur="0">Выкл</button><button type="button" data-blur="12">12</button><button type="button" data-blur="18">18</button><button type="button" data-blur="28">28</button>
          </div></div>
          <p class="ve-hint">Изменить фон выбранного элемента (можно и контейнера, не затрагивая внутренние иконки)</p>
        </div>
        <div id="iGradBox" hidden>
          <div class="ve-gradbar" id="iGradBar" title="Кликните по полосе, чтобы добавить точку; перетаскивайте точки для настройки; потяните точку вверх/вниз за пределы полосы, чтобы удалить"><div class="ve-gradfill" id="iGradFill"></div></div>
          <div class="ve-row"><label id="iStopLabel">Точка 1/2</label><input type="color" class="ve-grad-swatch" id="iStopColor"><input type="text" class="ve-grad-hex" id="iStopHex"><button type="button" class="ve-mini" id="iStopDel" title="Удалить эту точку">×</button></div>
          <div class="ve-row"><label>Прозрачность</label><input type="range" id="iStopAlpha" min="0" max="100" step="1"><input type="number" class="ve-grad-num" id="iStopAlphaNum" min="0" max="100" step="1"><span class="ve-suffix">%</span></div>
          <div class="ve-row"><label>Угол</label><div class="ve-dial" id="iGradDial" title="Потяните диск, чтобы изменить угол градиента"><span class="ve-dial-needle" id="iGradNeedle"></span></div><input type="number" class="ve-grad-num" id="iGradAngle" min="0" max="360" step="1"><span class="ve-suffix">°</span></div>
        </div>
        <div class="ve-row"><label>Адрес</label><input type="text" id="iSrc" placeholder="/путь к изображению или https://"></div>
        <div class="ve-row"><label>Описание</label><input type="text" id="iAlt" placeholder="alt-текст"></div>
        <div class="ve-row"><label>Заполнение</label><div class="ve-chip" id="iFit">
          <button data-fit="fill">Растянуть</button><button data-fit="cover">Обрезать</button><button data-fit="contain">Вписать</button>
        </div></div>
        <div class="ve-row"><label>Яркость</label><input type="range" id="iBright" min="0" max="2" step="0.05" value="1"><input type="number" id="iBrightNum" min="0" max="2" step="0.05" style="flex:0 0 60px"></div>
        <div class="ve-row"><label>Контрастность</label><input type="range" id="iContrast" min="0" max="2" step="0.05" value="1"><input type="number" id="iContrastNum" min="0" max="2" step="0.05" style="flex:0 0 60px"></div>
        <div class="ve-row"><label>Насыщенность</label><input type="range" id="iSat" min="0" max="2" step="0.05" value="1"><input type="number" id="iSatNum" min="0" max="2" step="0.05" style="flex:0 0 60px"></div>
        <div class="ve-row"><label>Размытие</label><input type="range" id="iBlur" min="0" max="20" step="1" value="0"><input type="number" id="iBlurNum" min="0" max="20" step="1" style="flex:0 0 60px"></div>
        <div class="ve-row"><label>Обрезка %</label><input type="number" id="iCropT" placeholder="Сверху" style="flex:1 1 0"><input type="number" id="iCropR" placeholder="Справа" style="flex:1 1 0"><input type="number" id="iCropB" placeholder="Снизу" style="flex:1 1 0"><input type="number" id="iCropL" placeholder="Слева" style="flex:1 1 0"></div>
        <button class="ve-btn" data-act="replace-image">Выбрать изображение для замены</button>
        <button class="ve-btn" data-act="paste-svg">Заменить, вставив SVG-код</button>
        <button class="ve-btn" data-act="insert-image">Вставить новое изображение</button>
        <p class="ve-hint" id="iHint"></p>
      </div>

        <div data-pane="ov" hidden></div>
      <div data-pane="size" hidden>
        <div class="ve-row"><label>Ширина</label><input type="number" id="sW"><label style="flex:0 0 auto">Высота</label><input type="number" id="sH">
          <button class="ve-chip" style="all:unset;cursor:pointer;border:1px solid #ddd;border-radius:5px;padding:3px 6px;font-size:11px" data-act="lock" id="lockBtn" title="Блокировка соотношения">🔗</button></div>
        <div class="ve-row"><label>X</label><input type="number" id="sX"><label style="flex:0 0 auto">Y</label><input type="number" id="sY"></div>
        <div class="ve-row"><label>Порядок слоя</label><input type="number" id="sZ"></div>
        <p class="ve-hint" id="sizeHint"></p>
        <div class="ve-row" style="margin:10px 0 2px"><span style="font-size:11px;color:#94a3b8;letter-spacing:.04em">Макет</span></div>
        <div class="ve-row"><label>Внешний отступ</label>
          <div class="ve-quad"><input type="number" id="bMarginT" placeholder="Сверху"><input type="number" id="bMarginR" placeholder="Справа"><input type="number" id="bMarginB" placeholder="Снизу"><input type="number" id="bMarginL" placeholder="Слева"></div>
          <span class="ve-suffix">px</span><button class="ve-lock" id="bMarginLock" title="Связать: менять все четыре внешних отступа одновременно">🔗</button></div>
        <div class="ve-row"><label>Внутренний отступ</label>
          <div class="ve-quad"><input type="number" id="bPaddingT" placeholder="Сверху"><input type="number" id="bPaddingR" placeholder="Справа"><input type="number" id="bPaddingB" placeholder="Снизу"><input type="number" id="bPaddingL" placeholder="Слева"></div>
          <span class="ve-suffix">px</span><button class="ve-lock" id="bPaddingLock" title="Связать: менять все четыре внутренних отступа одновременно">🔗</button></div>
        <div class="ve-row"><label>Скругление</label>
          <div class="ve-quad"><input type="number" id="bRadiusTL" placeholder="Сверху слева"><input type="number" id="bRadiusTR" placeholder="Сверху справа"><input type="number" id="bRadiusBR" placeholder="Снизу справа"><input type="number" id="bRadiusBL" placeholder="Снизу слева"></div>
          <span class="ve-suffix">px</span><button class="ve-lock" id="bRadiusLock" title="Связать: менять все четыре скругления одновременно (по умолчанию включено)">🔗</button></div>
        <div class="ve-row"><label>Прозрачность</label><input type="text" id="bOpacity" placeholder="1"></div>
        <div class="ve-row"><label>Отображение</label><select id="bDisplay"><option value="">Наследовать</option><option value="block">block</option><option value="flex">flex</option><option value="inline-block">inline-block</option><option value="none">none</option></select></div>
        <div class="ve-row"><label>Поворот</label><input type="number" id="bRotate" step="1" placeholder="0"><span class="ve-suffix">°</span>
          <button class="ve-mini" data-rot-step="-15" title="Против часовой стрелки на 15°">↺</button>
          <button class="ve-mini" data-rot-step="15" title="По часовой стрелке на 15°">↻</button>
          <button class="ve-mini" data-rot-step="0" title="Отменить ротацию">0°</button></div>
        <div class="ve-row"><label>Трансформация</label><input type="text" id="bTransform" placeholder="rotate(2deg)"></div>
      </div>

      <div data-pane="style" hidden>
        <p class="ve-hint" style="margin:2px 0 8px">Эти три параметра по умолчанию выключены: включите, чтобы добавить; если у элемента они уже есть, редактор обнаружит и включит их.</p>
        <div class="ve-row"><label><input type="checkbox" id="aBorderOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Обводка</label><input type="color" id="aBorderColor" style="flex:0 0 36px;height:26px;padding:0;border:1px solid #ddd;border-radius:5px;background:none"><input type="number" id="aBorderWidth" placeholder="px" style="flex:0 0 62px"><span class="ve-suffix">px</span></div>
        <div class="ve-row"><label><input type="checkbox" id="aBlurOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Матовое стекло</label><input type="range" id="aBackBlur" min="0" max="40" step="1"><input type="number" id="aBackBlurNum" min="0" max="40" step="1" style="flex:0 0 62px"><span class="ve-suffix">px</span></div>
        <div class="ve-row"><label>Прозрачность</label><input type="range" id="aOpacity" min="0" max="1" step="0.01"><input type="number" id="aOpacityNum" min="0" max="1" step="0.01" style="flex:0 0 66px"><span class="ve-suffix"></span></div>
        <div class="ve-row"><label><input type="checkbox" id="aShadowOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Тень</label><input type="number" id="aShadowY" placeholder="Y" style="flex:0 0 52px"><input type="number" id="aShadowBlur" placeholder="Размытие" style="flex:0 0 62px"><input type="number" id="aShadowAlpha" step="0.05" min="0" max="1" placeholder="Прозрачность" style="flex:0 0 70px"></div>
<p class="ve-hint">Белая обводка через outline/inset-тень после включения станет настраиваемой через border; при выключении вернётся как было.</p>
      </div>

    </div>
    <div class="ve-pf">
      <button class="ve-btn pri" data-act="draft-save" title="Применить изменение текста (Enter)">Сохранить</button>
      
      
      <button class="ve-btn" data-act="draft-cancel" title="Не сохранять изменение текста">Отмена</button>
      
    </div>
  </div>

  <div class="ve-modal" id="exportModal" hidden>
    <div class="ve-mh"><b>Экспорт кода</b><button class="ve-close" data-act="export-close">×</button></div>
    <div class="ve-mb">
      <p class="ve-hint">HTML + CSS, можно сразу скопировать в проект.</p>
      <textarea id="exportText" readonly style="width:100%;height:320px;font:11px/1.5 Consolas,monospace;border:1px solid #ddd;border-radius:6px;padding:8px"></textarea>
      <div style="display:flex;gap:8px;margin-top:8px">
        <button class="ve-btn pri" data-act="export-copy">Копировать</button>
        <button class="ve-btn" data-act="export-download">Скачать HTML</button>
      </div>
    </div>
  </div>
  <div class="ve-modal" id="ovPanel" hidden>
    <div class="ve-mh"><b>Вставленный элемент</b><button class="ve-close" data-act="ov-close">✕</button></div>
    <div class="ve-mb">
      <div class="ve-row"><label>X / Y</label>
        <div class="ve-q4"><input type="number" id="ovX"><input type="number" id="ovY"></div></div>
      <div class="ve-row" id="ovWHRow"><label>Ширина / высота</label>
        <div class="ve-q4"><input type="number" id="ovW"><input type="number" id="ovH"></div></div>
      <div class="ve-row" id="ovZRow"><label>Порядок слоя</label><input type="number" id="ovZ"></div>
      <div class="ve-row" id="ovPinRow"><label>Позиционирование</label><div class="ve-chip" id="ovPin">
        <button type="button" data-pin="auto">Следовать за окружением</button><button type="button" data-pin="page">Прокручивать со страницей</button><button type="button" data-pin="screen">Фиксировать на экране</button>
      </div></div>
      <div class="ve-row" id="ovItemsRow" hidden><label>Пункты навигации</label><input id="ovItems" placeholder="Главная,Кейсы,Технологии,Процесс,Контакты"></div>
      <div class="ve-row" id="ovBtnRow" hidden><label>Текст кнопки</label><input id="ovBtnText"></div>
      <div class="ve-row" id="ovCardRow" hidden><label>Заголовок карточки</label><input id="ovCardTitle"></div>
      <div class="ve-row" id="ovCardDescRow" hidden><label>Описание карточки</label><textarea id="ovCardDesc" style="min-height:50px"></textarea></div>
      <div class="ve-row" id="ovDivRow" hidden><label>Разделитель</label><div class="ve-chip" id="ovDivDir">
        <button type="button" data-divdir="h">Горизонтальная линия</button><button type="button" data-divdir="v">Вертикальная линия</button>
      </div></div>
      <div class="ve-row" id="dColorModeRow" hidden><label>Заливка</label><div class="ve-chip" id="dColorMode">
        <button type="button" data-mode="solid">Однотонный</button><button type="button" data-mode="grad">Градиент</button>
      </div></div>
      <div id="dGradBox" hidden>
        <div class="ve-gradbar" id="dGradBar" title="Кликните по полосе, чтобы добавить точку; перетаскивайте точки для настройки; потяните точку вверх/вниз за пределы полосы, чтобы удалить"><div class="ve-gradfill" id="dGradFill"></div></div>
        <div class="ve-row"><label id="dStopLabel">Точка 1/2</label><input type="color" class="ve-grad-swatch" id="dStopColor"><input type="text" class="ve-grad-hex" id="dStopHex"><button type="button" class="ve-mini" id="dStopDel" title="Удалить эту точку">×</button></div>
        <div class="ve-row"><label>Прозрачность</label><input type="range" id="dStopAlpha" min="0" max="100" step="1"><input type="number" class="ve-grad-num" id="dStopAlphaNum" min="0" max="100" step="1"><span class="ve-suffix">%</span></div>
        <div class="ve-row"><label>Угол</label><div class="ve-dial" id="dGradDial" title="Потяните диск, чтобы изменить угол градиента"><span class="ve-dial-needle" id="dGradNeedle"></span></div><input type="number" class="ve-grad-num" id="dGradAngle" min="0" max="360" step="1"><span class="ve-suffix">°</span></div>
      </div>
      <div class="ve-row" id="ovDivLenRow" hidden><label>Длина</label><input type="number" id="ovDivLen" placeholder="px"><label style="flex:0 0 auto">Толщина</label><input type="number" id="ovDivThick" placeholder="px"><span class="ve-suffix">px</span></div>
      <div class="ve-row" id="ovDivColorRow" hidden><label>Цвет линии</label><input type="color" id="ovDivColor" style="flex:0 0 36px;height:26px;padding:0;border:1px solid #ddd;border-radius:5px;background:none"><input type="text" id="ovDivColorHex" placeholder="#E2DBC8"></div>
      <div class="ve-row" id="ovPadRow"><label>Внутренний отступ</label><input type="number" id="ovPad" placeholder="px"></div>
      <div class="ve-row" id="ovRadiusRow"><label>Скругление</label><input type="number" id="ovRadius" placeholder="px"></div>
      <div class="ve-row" id="ovBgRow"><label>Фон</label><input id="ovBg" placeholder="#rrggbb или rgba()"></div>
      <div class="ve-row" id="ovColorRow"><label>Цвет текста</label><input id="ovColorText" placeholder="#E2DBC8"></div>
      <div class="ve-row"><label>Прозрачность</label><input type="number" id="ovOpacity" step="0.05" min="0" max="1"></div>
      <div class="ve-row"><label>Поворот</label><input type="number" id="ovRotate" step="1" placeholder="0"><span class="ve-suffix">°</span>
        <button class="ve-mini" data-ovrot="-15" title="Против часовой стрелки на 15°">↺</button>
        <button class="ve-mini" data-ovrot="15" title="По часовой стрелке на 15°">↻</button>
        <button class="ve-mini" data-ovrot="0" title="Отменить ротацию">0°</button></div>
      <div class="ve-row" id="ovBorderRow"><label><input type="checkbox" id="ovBorderOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Обводка</label><input type="color" id="ovBorderColor" style="flex:0 0 36px;height:26px;padding:0;border:1px solid #ddd;border-radius:5px;background:none"><input type="number" id="ovBorderWidth" placeholder="px" style="flex:0 0 62px"><span class="ve-suffix">px</span></div>
      <div class="ve-row" id="ovBackBlurRow"><label><input type="checkbox" id="ovBlurOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Матовое стекло</label><input type="range" id="ovBackBlur" min="0" max="40" step="1"><input type="number" id="ovBackBlurNum" min="0" max="40" step="1" style="flex:0 0 62px"><span class="ve-suffix">px</span></div>
      <div class="ve-row" id="ovShadowRow"><label><input type="checkbox" id="ovShadowOn" style="width:14px;height:14px;margin-right:4px;vertical-align:-2px">Тень</label><input type="number" id="ovShadowY" placeholder="Y" style="flex:0 0 52px"><input type="number" id="ovShadowBlur" placeholder="Размытие" style="flex:0 0 62px"><input type="number" id="ovShadowAlpha" step="0.05" min="0" max="1" placeholder="Прозрачность" style="flex:0 0 70px"></div>
      <div class="ve-row" id="ovTextRow" hidden><label>Текст</label><textarea id="ovText" placeholder="Вставленный текст"></textarea></div>
      <div class="ve-row" id="ovSvgRow" hidden><label>SVG</label><textarea id="ovSvg" placeholder="<svg …>"></textarea></div>
      <button class="ve-btn" id="ovReplaceBtn" data-act="ov-replace-image">Переключиться на другую картинку</button>
      <button class="ve-btn danger" data-act="ov-delete">Удалить этот элемент</button>
      <p class="ve-hint" id="ovHint">Перетаскивание сразу показывает результат в редакторе; изменения вступят в силу только после нажатия «Сохранить»</p>
    </div>
  </div>

  <div class="ve-modal" id="delModal" hidden>
    <div class="ve-mh"><b>Удалить этот элемент?</b><button class="ve-close" data-act="del-cancel">✕</button></div>
    <div class="ve-mb">
      <p class="ve-hint" style="color:#b45309">После удаления этот элемент больше не будет отображаться на странице; «Сбросить этот элемент» или Ctrl+Z После сохранения его можно восстановить и записать обратно в исходный код.</p>
      <div style="display:grid;gap:6px;margin-top:8px">
        <button class="ve-btn pri" data-act="del-hide">Скрыть (рекомендуется, эффект можно восстановить в любой момент)</button>
        <button class="ve-btn danger" data-act="del-real">Всё равно удалить</button>
        <button class="ve-btn" data-act="del-cancel">Отмена</button>
      </div>
    </div>
  </div>

  <div class="ve-modal" id="createModal" hidden>
    <div class="ve-mh"><b id="createTitle">Новый</b><button class="ve-close" data-act="create-cancel">✕</button></div>
    <div class="ve-mb">
      <div id="createFields" style="display:grid;gap:8px"></div>
      <div style="display:flex;gap:6px;margin-top:10px">
        <button class="ve-btn pri" style="flex:1" data-act="create-save">Сохранить и добавить на страницу</button>
        <button class="ve-btn" style="flex:1" data-act="create-cancel">Отмена</button>
      </div>
      <p class="ve-hint">После сохранения элемент появится на странице; нажмите на него, чтобы продолжить настройку на правой панели.</p>
    </div>
  </div>

  <div class="ve-modal" id="askModal" hidden>
    <div class="ve-mh"><b id="askTitle">Ввод</b><button class="ve-close" data-act="ask-cancel">✕</button></div>
    <div class="ve-mb">
      <div class="ve-row"><label>Содержимое</label><textarea id="askInput" placeholder=""></textarea></div>
      <div style="display:flex;gap:6px;margin-top:8px">
        <button class="ve-btn pri" style="flex:1" data-act="ask-ok">OK</button>
        <button class="ve-btn" style="flex:1" data-act="ask-cancel">Отмена</button>
      </div>
    </div>
  </div>

  <div class="ve-modal" id="aiModal" hidden>
    <div class="ve-mh"><b>AI-правка</b><button class="ve-close" data-act="ai-close">✕</button></div>
    <div class="ve-mb">
      <div class="ve-row"><label>Инструкция</label><textarea id="aiInput" placeholder="Пример: Измените этот заголовок на две строки и увеличьте размер шрифта до 48px, толщина шрифта 700; Если не выбрано, это будет вся страница."></textarea></div>
      <div class="ve-row"><label>Область</label><select id="aiScope"><option value="page">Вся страница</option><option value="selection">Только выбранные элементы</option></select></div>
      <button class="ve-btn primary" data-act="ai-run">Сгенерировать изменения</button>
      <button class="ve-btn" data-act="ai-settings">Настройки AI</button>
      <div class="ve-ai-list" id="aiResult" hidden></div>
      <div class="ve-2" id="aiActions" hidden style="margin-top:8px">
        <button class="ve-btn primary" data-act="ai-apply">Применить к странице</button>
        <button class="ve-btn" data-act="ai-discard">Отмена</button>
      </div>
      <p class="ve-hint" id="aiHint"></p>
    </div>
  </div>

  <div class="ve-modal" id="setModal" hidden>
    <div class="ve-mh"><b>Настройки AI</b><button class="ve-close" data-act="set-close">✕</button></div>
    <div class="ve-mb">
      <div class="ve-row"><label>baseURL</label><input type="text" id="setBase" placeholder="https://api.openai.com/v1"></div>
      <div class="ve-row"><label>модель</label><input type="text" id="setModel" placeholder="gpt-4o-mini"></div>
      <div class="ve-row"><label>apiKey</label><input type="text" id="setKey" placeholder="sk-..."></div>
      <p class="ve-hint">любой OpenAI Подойдет любой совместимый интерфейс (включая локальный ollama / one-api). запись конфигурации .ve-data/ai.json, не будут сданы на склад.</p>
      <button class="ve-btn primary" data-act="set-save">Сохранить</button>
    </div>
  </div>

  <div class="ve-toast" id="toast"></div>
  <button class="ve-off" id="off" hidden>✎ Редактировать</button>
  <button type="button" class="ve-chrome-restore" id="chromeRestore" hidden title="Показать панели редактора (H)">👁</button>
  <button class="ve-exit" id="veExit" data-act="exit-preview" title="Выйти из чистого просмотра (Esc)">✕ Выйти из чистого предварительного просмотра</button>
</div>`;

// Окно чистого просмотра: Скрыть все интерфейсы редактора перед первым кадром (слой компонента .ve-stage зарезервировано, это часть дизайна страницы)
if (PURE_BOOT) {
  try {
    const bootStyle = document.createElement("style");
    bootStyle.textContent = ".ve-ui.ve-pure-boot>*:not(.ve-stage){display:none!important}";
    shadow.appendChild(bootStyle);
    const uiEl = shadow.getElementById("ui");
    if (uiEl) uiEl.classList.add("ve-pure-boot");
  } catch { /* ignore */ }
}

/** Выбор текста на панели: используйте встроенный !important Больше, чем что-либо унаследованное user-select:none */
function forceSelectImportant() {
  try {
    const targets = [host, shadow.getElementById("ui"), shadow.getElementById("panel"), shadow.getElementById("tContent")].filter(Boolean);
    for (const el of targets) {
      el.style.setProperty("user-select", "text", "important");
      el.style.setProperty("-webkit-user-select", "text", "important");
    }
  } catch { /* ignore */ }
}

const ui = (sel) => shadow.querySelector(sel);
const refs = {
  tb: ui("#tb"), panel: ui("#panel"), hover: ui("#hover"), outline: ui("#outline"),
  grid: ui("#grid"), guideX: ui("#guideX"), guideY: ui("#guideY"), toast: ui("#toast"),
  marquee: ui("#marquee"), flash: ui("#flash"), info: ui("#elInfo"), quick: ui("#quick"), ui: ui("#ui"),
  stage: ui("#stage"), off: ui("#off"), elTag: ui("#elTag"), elPath: ui("#elPath"),
  tabs: ui("#tabs"), dirty: ui("#dirty"), aiModal: ui("#aiModal"), setModal: ui("#setModal"),
  aiResult: ui("#aiResult"), aiActions: ui("#aiActions"), aiHint: ui("#aiHint"),
  gridSize: ui("#gridSize"),
  vpSize: ui("#vpSize"),
};

/* ────────────────────────────── Гаджет ────────────────────────────── */

let toastTimer = 0;
function toast(msg, ms = 2000) {
  refs.toast.textContent = msg;
  refs.toast.dataset.show = "1";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { refs.toast.dataset.show = "0"; }, ms);
}

/** Эффективно видимый: видимый самому себе и всем предкам (предкам opacity:0 Анимационный слой тоже невидим) */
function effectiveVisible(el) {
  if (!el || el.nodeType !== 1) return false;
  try {
    if (typeof el.checkVisibility === "function") {
      return el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false });
    }
  } catch { /* Идите ниже и судите вручную */ }
  let n = el;
  for (let i = 0; i < 30 && n && n.nodeType === 1; i += 1) {
    const cs = getComputedStyle(n);
    if (Number(cs.opacity) < 0.03) return false;
    if (cs.visibility === "hidden" || cs.display === "none") return false;
    n = n.parentElement;
  }
  return true;
}

function isConnected(el) {
  return Boolean(el && (typeof el.isConnected === "boolean" ? el.isConnected : document.contains(el)));
}

function insideEditor(e) {
  try {
    if (e.composedPath && e.composedPath().includes(host)) return true;
    const tgt = e.target;
    if (tgt && tgt.closest && tgt.closest("[data-ve-editor-ui], #__ve_docktab, #__ve_multi, #__ve_float_debug")) return true;
    if (!tgt) return false;
    if (tgt === host) return true;
    if (tgt.getRootNode && tgt.getRootNode() === shadow) return true;
    if (shadow.activeElement && shadow.activeElement.contains && shadow.activeElement.contains(tgt)) return true;
  } catch { /* ignore */ }
  return false;
}

function isTextEl(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "INPUT", "TEXTAREA", "BR", "HR"].includes(tag)) return false;
  const kids = [...el.children];
  // Разрешается только «обычный текст» или «текст». + <br>« элемент, чтобы не повредить контейнер
  return kids.every((c) => c.tagName === "BR") && (el.textContent.trim() !== "" || kids.length > 0);
}

/** Найдите блок, который «может рассматриваться как абзац текста» от выбранного элемента вверх (обычно: отслеживание до контейнера уровня блока, который фактически содержит все предложение). */
function findTextBlock(el) {
  if (!el) return el;
  let node = el;
  const isInline = (n) => {
    try { return getComputedStyle(n).display.startsWith("inline"); } catch { return false; }
  };
  for (let i = 0; i < 14 && node.parentElement && node.parentElement !== document.body; i += 1) {
    const parent = node.parentElement;
    if (isInline(parent)) { node = parent; continue; } // Родительский или встроенный (дословно)/Слово за словом span)→ Продолжайте отслеживать
    // Родительский элемент находится на уровне блока: если это текстовый контейнер (все дочерние элементы являются встроенными). / Только эта строка / Первоначально p·h1-6·li), то есть весь абзац
    const kids = [...parent.children];
    const allInline = kids.length > 0 && kids.every((c) => isInline(c));
    const looksTextBlock = allInline || kids.length <= 1 || parent.tagName === "P" || /^H[1-6]$/.test(parent.tagName) || parent.tagName === "LI";
    if (looksTextBlock) return parent;
    return node;
  }
  return node;
}

/** Видимый текстовый узел: родительский элемент виден и имеет ширину. */
function visibleTextNodes(block) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const p = n.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      if (["SCRIPT", "STYLE", "NOSCRIPT"].includes(p.tagName)) return NodeFilter.FILTER_REJECT;
      if (p.classList && p.classList.contains("sr-only")) return NodeFilter.FILTER_REJECT;
      if (!n.nodeValue || !n.nodeValue.length) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) {
    const n = walker.currentNode;
    const p = n.parentElement;
    try {
      if (!effectiveVisible(p)) continue;
      const r = p.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
    } catch { /* Резерв */ }
    nodes.push(n);
  }
  return nodes;
}

/** Напишите весь текст: слово за словом по видимым элементам листа./Пословное присвоение (с сохранением анимации span Структура, больше нет «начала исчезает») */
function writeBlockText(block, text) {
  if (!block) return;
  const value = String(text ?? "");
  // Видимый листовой элемент (элемент, который содержит только текстовые узлы, и его родительский элемент виден)
  const leaves = [];
  const walk = (node) => {
    for (const child of [...node.children]) {
      const cs = getComputedStyle(child);
      if (Number(cs.opacity) < 0.03 || cs.visibility === "hidden" || cs.display === "none") continue;
      if (child.classList && child.classList.contains("sr-only")) continue;
      const hasText = [...child.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
      const r = child.getBoundingClientRect();
      if (hasText && child.childElementCount === 0 && r.width >= 1 && r.height >= 1) {
        leaves.push(child);
      } else {
        walk(child);
      }
    }
  };
  walk(block);

  // sr-only Слой истинностного значения также обновляется одновременно (чтение экрана/SEO)
  const sr = block.querySelector("[class*='sr-only'], .sr-only");
  if (sr) sr.textContent = value;

  if (!leaves.length) {
    // Нет видимых листьев: сохраните исходную структуру и сосредоточьте содержимое на первом текстовом узле.
    const vis = visibleTextNodes(block);
    if (!vis.length) { block.textContent = value; return; }
    vis[0].nodeValue = value;
    for (let i = 1; i < vis.length; i += 1) vis[i].nodeValue = "";
    return;
  }

  // Определить, по словам или по словам
  const lens = leaves.map((el) => (el.textContent || "").trim().length).filter((n) => n > 0);
  const avg = lens.reduce((s, n) => s + n, 0) / Math.max(1, lens.length);
  const charMode = avg <= 2;
  const tokens = charMode ? [...value] : value.split(/(\s+)/).filter((s) => s.length);

  let ti = 0;
  for (const leaf of leaves) {
    let tk = "";
    if (ti < tokens.length) {
      tk = tokens[ti];
      ti += 1;
      // В режиме слов объедините следующие пробелы, чтобы избежать слипания слов.
      if (!charMode && ti < tokens.length && /^\s+$/.test(tokens[ti])) { tk += tokens[ti]; ti += 1; }
    }
    leaf.textContent = tk;
  }
  // Дополнительный текст: добавлен к последнему листу.
  if (ti < tokens.length) leaves[leaves.length - 1].textContent += tokens.slice(ti).join("");
}

/** Читать весь текст: приоритет sr-only Истинная ценность; в противном случае используйте видимые текстовые узлы для объединения (удалите повторяющиеся слои). */
function canonicalBlockText(block) {
  if (!block) return "";
  const sr = block.querySelector("[class*='sr-only'], .sr-only");
  if (sr && sr.textContent.trim()) return sr.textContent.replace(/\s+/g, " ").trim();
  const vis = visibleTextNodes(block);
  const rawJoin = vis.map((n) => n.nodeValue).join("");
  let text = dedupeLayers(rawJoin).replace(/\s+/g, " ").trim();
  return dedupeLayers(text);
}

/** Уровень удаления дублирования: сначала повторяется все предложение (ABAB), второй повторяется для каждого символа k повсюду(AABBCC / AAABBBCCC) */
function dedupeLayers(raw) {
  const text = String(raw || "");
  if (text.length < 2) return text;
  // Повторите все предложение
  if (text.length % 2 === 0) {
    const half = text.slice(0, text.length / 2);
    if (half && text.slice(text.length / 2) === half) return half.trim();
  }
  // Повторяющиеся символы: найти k=2..4, делая «каждый k Только персонаж 0 «Другое» можно восстановить
  for (let k = 2; k <= 4; k += 1) {
    if (text.length % k !== 0) continue;
    let ok = true;
    let out = "";
    for (let i = 0; i < text.length; i += k) {
      const ch = text[i];
      out += ch;
      for (let j = 1; j < k; j += 1) if (text[i + j] !== ch) { ok = false; break; }
      if (!ok) break;
    }
    if (ok && out.trim()) return out.trim();
  }
  return text.trim();
}

function applyBlockText(key, text) {
  const el = resolve(key);
  if (!el) return;
  writeBlockText(el, text);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}

/** Читать текст:<br> нормализовать до новой строки */
function textOf(el) {
  return [...el.childNodes]
    .map((n) => (n.nodeType === 3 ? n.textContent : n.nodeName === "BR" ? "\n" : ""))
    .join("");
}

/** Напишите текст: сохраняйте разрывы строк (обратный <br>), не выполняет никаких HTML */
function writeText(el, text) {
  const kids = [...el.children];
  if (kids.length && !kids.every((c) => c.tagName === "BR")) {
    el.textContent = String(text);
    return;
  }
  el.innerHTML = escapeHtml(text).replace(/\n/g, "<br>");
}

/** Поставь старый key(возможно, из body Усечь/принести html префикс и т. д.), унифицированные в нынешние elementKey каноническая форма */
function canonicalKey(key) {
  try {
    if (!key || key.indexOf("sel:") !== 0) return key;
    const el = resolve(key);
    if (!el) return key;
    return elementKey(el) || key;
  } catch { return key; }
}

/** Нормализовать всю таблицу переопределения: различия в одном элементе key Слияние (последнее перезаписывает первое) */
/** судья key Указывать ли на собственное наложение редактора (они не должны сохраняться как переопределения страницы) */
function isEditorUiKey(key) {
  try {
    const el = resolve(key);
    if (!el) return false;
    if (el.closest && el.closest("[data-ve-editor-ui], #__ve_docktab, #__ve_multi, #__ve_float_debug")) return true;
    const id = el.id || "";
    return id === "__ve_docktab" || id === "__ve_multi" || id === "__ve_float_debug";
  } catch { return false; }
}

/** Отфильтровать перезаписи, указывающие на плавающий слой редактора (необходимо очистить ошибки истории) */
function stripEditorUiKeys(map) {
  const out = {};
  let removed = 0;
  try {
    for (const [k, v] of Object.entries(map || {})) {
      if (isEditorUiKey(k)) { removed += 1; continue; }
      out[k] = v;
    }
  } catch { /* ignore */ }
  if (removed) console.info("[ve] Очищенный " + removed + " Панель указывает на переопределение наложения редактора");
  return out;
}

function normalizeKeyMap(map) {
  const out = {};
  try {
    for (const [k, v] of Object.entries(map || {})) {
      const ck = canonicalKey(k);
      if (!ck) continue;
      if (out[ck]) out[ck] = { ...out[ck], ...v, style: { ...(out[ck].style || {}), ...(v.style || {}) } };
      else out[ck] = v;
    }
  } catch { /* ignore */ }
  return out;
}

function entryOf(key) {
  return S.pending[key] || S.overrides[key] || null;
}

function ensureEntry(key) {
  if (!S.pending[key]) S.pending[key] = clone(S.overrides[key]) || {};
  if (!S.pending[key].style) S.pending[key].style = {};
  return S.pending[key];
}

function isDirty() {
  return Object.keys(S.pending).length > 0;
}

function updateDirty() {
  const n = Object.keys(S.pending).length;
  refs.dirty.hidden = n === 0;
  refs.dirty.textContent = String(n);
  const save = refs.tb.querySelector('[data-act="save"]');
  save.dataset.dirty = n ? "1" : "0";
  // Изменения сохраняются только по кнопке «Сохранить»: без автосохранения и фоновой записи.
}

/* ────────────────────────────── DOM Применить / откат ──────────────────────────────
 * Ключевой дизайн: изменение стиля посредством «инъекций» !important Таблица стилей», не пишите в строке style. 
 * потому что React/Vue Будет переписано при повторном рендеринге style Свойства, встроенные изменения будут сброшены; таблицы стилей !important Могу это вынести.
 * Только текст, атрибуты(src/alt/fill…) и canvas Синхронизация размеров требует реального прикосновения DOM. 
 */

const STYLE_ID = "__ve_style";
let styleTag = null;

function ensureStyleTag() {
  if (styleTag && styleTag.isConnected) return styleTag;
  styleTag = document.getElementById(STYLE_ID);
  if (!styleTag) {
    styleTag = document.createElement("style");
    styleTag.id = STYLE_ID;
    document.body.appendChild(styleTag);
  }
  return styleTag;
}

/** Перезаписать слой + Действующая запись после объединенных изменений не была сохранена. */
function effectiveEntries() {
  const map = {};
  for (const [k, v] of Object.entries(S.overrides)) if (v && !v.__overlay) map[k] = v;
  for (const [k, v] of Object.entries(S.pending)) {
    if (v && v.__overlay) continue;
    // pending пустой объект в = Явная отмена (используется для перезаписи автоматически сохраненных данных при отмене без перезаписи) overrides)
    if (!v || !Object.keys(v).length) { delete map[k]; continue; }
    map[k] = { ...(map[k] || {}), ...v, style: { ...(map[k]?.style || {}), ...(v.style || {}) } };
  }
  for (const k of Object.keys(map)) if (!Object.keys(map[k]).length) delete map[k];
  return map;
}

function refreshStylesheet() {
  const entries = effectiveEntries();
  { const tag = ensureStyleTag(); tag.textContent = styleToCss(entries); try { document.body.appendChild(tag); } catch { /* ignore */ } }
  // SVG Используется для градиента <linearGradient> Синхронизировать со слоем наложения (предварительный просмотр будет восстановлен после сохранения и повторного открытия)
  syncSvgGrads(entries);
}

let lastStyleAt = 0;
/**
 * Синхронно обновлять таблицы стилей.
 * Нет необходимости rAF:Вкладка Серверная часть/В безголовой среде rAF Он будет ограничен или даже не сработает, а стиль будет «застрять и неэффективен»;
 * И вот только для одного <style> наделять textContent, накладные расходы можно игнорировать.
 */
function scheduleStyles() {
  const now = performance.now ? performance.now() : Date.now();
  // Он будет вызываться каждый кадр при перетаскивании, здесь регулирование не производится (одно присвоение ≈ микросекундный уровень), но сохраните временную метку для будущего расширения.
  lastStyleAt = now;
  refreshStylesheet();
}
void lastStyleAt;

const ORIG_ATTRS = ["src", "alt", "href", "fill", "stroke", "title", "type", "aria-label"];

function pickAttrs(el) {
  const out = {};
  for (const a of ORIG_ATTRS) if (el.hasAttribute(a)) out[a] = el.getAttribute(a);
  return out;
}

function resolve(key) {
  const sel = keyToSelector(key);
  if (!sel) return null;
  try { return document.querySelector(sel); } catch { return null; }
}

/** Только ручка «надо прикоснуться» DOM» эта часть */
function applyDom(key, entry) {
  const el = resolve(key);
  if (!el) return;
  if (!entry || !Object.keys(entry).length) return;
  if (entry.attrs) {
    for (const [a, v] of Object.entries(entry.attrs)) {
      try {
        if (v == null) el.removeAttribute(a);
        else el.setAttribute(a, v);
      } catch { /* Недопустимые имена атрибутов игнорируются. */ }
    }
  }
  if (typeof entry.text === "string" && isTextEl(el)) writeText(el, entry.text);
  if (typeof entry.blockText === "string") writeBlockText(el, entry.blockText);
  if (entry.image && el.tagName !== "IMG" && !el.querySelector("[data-ve-replaced]")) {
    const r = entry.imageBox || el.getBoundingClientRect();
    replaceWithImage(el, entry.image, { width: r.width, height: r.height });
  }
  if (el.tagName === "CANVAS") syncCanvas(el, entry);
}

function applyEntry(key, entry) {
  applyDom(key, entry);
}

function syncCanvas(el, entry) {
  if (el.tagName !== "CANVAS") return;
  const box = entry?.box || {};
  const rect = el.getBoundingClientRect();
  const w = Math.round(box.width ?? rect.width);
  const h = Math.round(box.height ?? rect.height);
  if (!w || !h) return;
  const hooks = S.hooks || window.__VE_HOOKS__;
  if (hooks && typeof hooks.resizeCanvas === "function") {
    try { hooks.resizeCanvas(el, w, h); return; } catch (e) { console.warn("[ve] resizeCanvas Ошибка крючка", e); }
  }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
  }
  window.dispatchEvent(new Event("resize"));
}

/** Восстановить элемент в исходное состояние на странице (для кнопки сброса) */
function restoreOriginal(key) {
  const el = resolve(key);
  const orig = S.orig[key];
  delete S.pending[key];
  refreshStylesheet();
  if (!el || !orig) return;
  if (orig.text != null && isTextEl(el)) writeText(el, orig.text);
  for (const [a, v] of Object.entries(orig.attrs || {})) {
    try { el.setAttribute(a, v); } catch { /* ignore */ }
  }
}

/* ────────────────────────────── Выберите и наведите курсор ────────────────────────────── */

const SKIP_TAGS = new Set(["HTML", "HEAD", "BODY", "SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT"]);

/** Получите всех редактируемых кандидатов под точкой (от поверхности до глубины) для обработки «от точки к фону»./Покровный слой */
function pickStackAt(x, y) {
  const raw = typeof document.elementsFromPoint === "function" ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)];
  const out = [];
  for (const el of raw) {
    if (!el || el.nodeType !== 1) continue;
    if (el === host || el.closest?.("#__ve_host")) continue;
    if (el.closest?.("[data-ve-editor-ui], #__ve_docktab, #__ve_multi, #__ve_float_debug")) continue;
    if (SKIP_TAGS.has(el.tagName)) continue;
    if (out.includes(el)) continue;
    if (!effectiveVisible(el)) continue; // наследственная прозрачность/Скрытые дубликаты слоев не участвуют в выделении.
    out.push(el);
  }
  return out;
}

/** Выберите из множества кандидатов тот, который «наиболее похож на редактируемый контент»: СМИ./Отдавайте приоритет мелким компонентам, чтобы их не съели большие слои упаковки. */
function rankCandidate(el, x, y) {
  let score = 0;
  if (!el) return -999;
  const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
  const media = ["IMG", "SVG", "CANVAS", "VIDEO", "PATH", "CIRCLE", "RECT", "USE"].includes(el.tagName);
  const subText = !hasText && el.textContent ? el.textContent.replace(/\s+/g, "").length : 0;
  if (hasText) score += 100;
  if (isTextEl(el)) score += 20;
  // Некоторые названия CSS ::before/::after content или разделить span Нарисовано: обнаружение текста псевдоэлемента.
  let pseudoText = false;
  try {
    for (const pseudo of ["::before", "::after"]) {
      const c = getComputedStyle(el, pseudo).content;
      if (c && c !== "none" && c !== "normal" && /[\w\u4e00-\u9fa5]/.test(c)) { pseudoText = true; break; }
    }
  } catch { /* ignore */ }
  if (pseudoText) score += 60;
  if (media) score += 70; // значок/Изображение/Само видео самое стоящее
  else if (subText > 1 || pseudoText) score += 30; // Текстовый контейнер на втором месте
  // Виджеты (значки, кнопки, значки) проще выбирать по умолчанию.
  try {
    const r = el.getBoundingClientRect();
    const vp = window.innerWidth * window.innerHeight;
    const ratio = vp > 0 ? (r.width * r.height) / vp : 0;
    if (!hasText && r.width <= 160 && r.height <= 160 && r.width * r.height >= 16) score += 22;
    const cs = getComputedStyle(el);
    if (Number(cs.opacity) < 0.05) score -= 80;
    if (!effectiveVisible(el)) score -= 300;
    if (cs.pointerEvents === "none") score -= 30;
    if (cs.visibility === "hidden") score -= 120;
    // Те, которые занимают большую часть экрана и не имеют собственного текста, по сути являются слоями упаковки. / Маска / фиксированный фон
    if (!hasText) {
      if (ratio > 0.6) score -= 45;
      if (ratio > 0.25) score -= 15;
      if (el.children.length > 4 && el !== S.pickHit) score -= 15;
      if (cs.position === "fixed") score -= 20;
      // Чистый медиафайл, покрывающий экран, по сути представляет собой фоновое видео./Декоративное изображение, по умолчанию уступающее место текстовому слою.
      if (media && ratio > 0.55) score -= 130;
      else if (media && ratio > 0.2) score -= 80;
    }
  } catch { /* ignore */ }
  return score;
}

/** То, на что вы нажимаете, — это слой упаковки (a/div/button), автоматически переходит к небольшому медиа-элементу внутри него, закрывающему точку щелчка. */
function descendMedia(el, x, y) {
  if (!el || !el.querySelectorAll) return el;
  if (["IMG", "SVG", "CANVAS", "VIDEO"].includes(el.tagName)) return el;
  if (!["A", "BUTTON", "DIV", "SPAN", "SECTION", "LI"].includes(el.tagName)) return el;
  let best = null;
  for (const child of el.querySelectorAll("svg, img, canvas, video")) {
    const r = child.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const area = r.width * r.height;
    if (!best || area < best.area) best = { el: child, area };
  }
  return best ? best.el : el;
}

/** Сканирование геометрии: плевать pointer-events / z-index, пока прямоугольник закрывает точку и виден, он считается кандидатом (особенно применяется к слою анимированного текста, который появляется при прокрутке) */
function geometricCandidates(x, y) {
  const out = [];
  const all = document.querySelectorAll("body *");
  for (const el of all) {
    if (el === host || el.closest?.("#__ve_host")) continue;
    if (el.closest?.("[data-ve-editor-ui], #__ve_docktab, #__ve_multi, #__ve_float_debug")) continue;
    if (SKIP_TAGS.has(el.tagName)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    if (!effectiveVisible(el)) continue;
    out.push(el);
    if (out.length >= 800) break;
  }
  return out;
}

function pickStack(x, y) {
  const stack = pickStackAt(x, y);
  // Верхний элемент истинного попадания (elementsFromPoint № 1): Это пользователь"увидеть и нажать"что-то
  S.pickHit = stack[0] || null;
  // elementsFromPoint Не могу получить это pointer-events:none слой; когда в хитовом слое нет текста, используйте геометрическое сканирование, чтобы заполнить его
  const hitHasText = stack.some((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1));
  if (!hitHasText) {
    for (const el of geometricCandidates(x, y)) if (!stack.includes(el)) stack.push(el);
  }
  const best = stack
    .map((el, i) => ({ el, i, score: rankCandidate(el, x, y) + (S.pickHit === el ? 30 : (S.pickHit && el.contains(S.pickHit) ? -60 : 0)) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x2) => x2.el);
  // Приоритет текста: если позиция клика приходится на фрагмент текста (даже если он покрыт украшениями)/наложение), оцените этот текст как первого кандидата
  try {
    const caretEl = textElementAtPoint(x, y);
    if (caretEl && caretEl !== best[0]) {
      const rest = best.filter((el) => el !== caretEl);
      rest.unshift(caretEl);
      S.pickStack = rest;
      return rest;
    }
  } catch { /* ignore */ }
  S.pickStack = best;
  return best;
}

/** Текстовый элемент, на который фактически попадает точка (с использованием caret Хит; может проникнуть через наложение, чтобы найти узел ниже, который фактически несет текст)
 *  Решение: вертикально попадает в поле текстовой строки (±10px), оставляя определенный допуск по горизонтали (покрывающий"Пространство между шрифтом Брайля и символами"ситуация).
 */
function textElementAtPoint(x, y) {
  try {
    let node = null;
    let caretRect = null;
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      node = p && p.offsetNode;
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      node = r && r.startContainer;
    }
    if (!node) return null;
    const textNode = (() => {
      let n = node;
      for (let i = 0; i < 4 && n; i++) {
        if (n.nodeType === 3 && String(n.textContent || "").trim()) return n;
        n = n.parentElement;
      }
      return node && node.nodeType === 3 ? node : null;
    })();
    if (!textNode) return null;
    try {
      const range = document.createRange();
      range.selectNodeContents(textNode);
      caretRect = range.getBoundingClientRect();
    } catch { caretRect = null; }
    if (!caretRect || !(caretRect.width > 0) || !(caretRect.height > 0)) return null;
    // Вертикаль должна находиться внутри текстовой строки; допускается горизонтальный допуск (символы разбиваются на несколько span Временные разрывы тоже могут ударить)
    const padY = 10;
    const padX = 64;
    if (y < caretRect.top - padY || y > caretRect.bottom + padY) return null;
    if (x < caretRect.left - padX || x > caretRect.right + padX) return null;
    let el = textNode.parentElement;
    const ownText = (n) => {
      try { return [...n.childNodes].some((c) => c.nodeType === 3 && String(c.textContent || "").trim().length > 0); } catch { return false; }
    };
    let guard = 0;
    while (el && el !== document.body && guard++ < 8 && !ownText(el)) el = el.parentElement;
    if (!el || el === document.body || el === document.documentElement) return null;
    if (SKIP_TAGS.has(el.tagName)) return null;
    if (el.closest && (el.closest("#__ve_host") || el.closest("[data-ve-editor-ui]"))) return null;
    if (!effectiveVisible(el)) return null;
    return el;
  } catch { return null; }
}

/** Возьмите самый глубокий видимый текстовый лист под этой точкой (T Захват текста по шаблону) */
function textLeafAt(x, y) {
  const isTextNode = (el) => el && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
  const pick = (list) => {
    let best = null;
    for (const el of list) {
      if (!el || el.nodeType !== 1) continue;
      if (el.closest && el.closest("#__ve_host")) continue;
      if (!effectiveVisible(el)) continue;
      if (!isTextNode(el)) continue;
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (!best || area < best.area) best = { el, area };
    }
    return best ? best.el : null;
  };
  // Приоритет: все видимые на данный момент текстовые слои (включая те, которые скрыты наложениями, но фактически видимы).
  const hit = pick(pickStackAt(x, y));
  if (hit) return hit;
  const geo = geometricCandidates(x, y);
  const fromGeo = pick(geo);
  if (fromGeo) return fromGeo;
  // Итог: начиная с элемента попадания вверх/Прокрутите вниз, чтобы найти ближайший текстовый элемент.
  const base = pickEl(x, y);
  if (base) {
    let n = base;
    for (let i = 0; i < 6 && n; i += 1) {
      if (isTextNode(n)) return n;
      n = n.parentElement;
    }
    const walk = (node) => {
      for (const child of [...node.children]) {
        if (!effectiveVisible(child)) continue;
        if (isTextNode(child)) return child;
        const deeper = walk(child);
        if (deeper) return deeper;
      }
      return null;
    };
    const downward = walk(base);
    if (downward) return downward;
  }
  return null;
}

function pickEl(x, y, keepStack) {
  if (!keepStack && (!S.pickStack.length || S.pickStackPos !== `${Math.round(x)},${Math.round(y)}`)) {
    S.pickStackPos = `${Math.round(x)},${Math.round(y)}`;
    pickStack(x, y);
    S.pickIndex = 0;
  }
  const stack = S.pickStack;
  if (!stack.length) return null;
  if (S.textMode) { const leaf = textLeafAt(x, y); if (leaf) return leaf; }
  const chosen = stack[S.pickIndex % stack.length];
  // нажмите, чтобы <a>/<div> При обертывании слоя отдавайте приоритет маленькому значку внутри него, закрывающему точку щелчка./Изображение
  const descended = descendMedia(chosen, x, y);
  if (descended !== chosen && !S.pickStack.includes(descended)) S.pickStack.unshift(descended);
  return descended;
}

function rectOf(el) {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height, bottom: r.bottom, right: r.right };
}

/* ── Адаптивное положение панели ──
 * По умолчанию останавливается в правом верхнем углу; когда редактируемый элемент перемещается в правую часть экрана 1/3(будет заблокирован панелью), панель автоматически перемещается влево вверх.
 */
function leftDockShown() {
  try {
    const dock = refs.ui ? refs.ui.querySelector("#leftDock") : null;
    if (!dock) return false;
    if (dock.getAttribute("data-closed") === "1") return false;
    const r = dock.getBoundingClientRect();
    return r.width > 10 && r.height > 10;
  } catch { return false; }
}

function placePanelFor(el) {
  const panel = refs.panel;
  if (!panel) return;
  let side = "right";
  try {
    if (el && el.nodeType === 1 && panel.hidden === false) {
      const r = rectOf(el);
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const cx = r.left + r.width / 2;
      const spansMost = r.width > vw * 0.86; // Полноэкранное полотно: блокируйте любую сторону, которую вы двигаете, сохраняйте правую сторону
      const pr = panel.getBoundingClientRect();
      const overlapsRight = !(r.bottom < pr.top + 10 || r.top > pr.bottom - 10) && r.right > pr.left - 16;
      if (!spansMost) {
        if (overlapsRight && r.left > 120) side = "left";
        else if (vw > 0 && cx > vw * 2 / 3) side = "left";
      }
    }
  } catch { side = "right"; }
  if (panel.dataset.side !== side) panel.dataset.side = side;
  if (side === "left") {
    const left = leftDockShown() ? "152px" : "14px";
    if (panel.style.left !== left) panel.style.left = left;
    if (panel.style.right !== "auto") panel.style.right = "auto";
  } else {
    if (panel.style.left !== "") panel.style.left = "";
    if (panel.style.right !== "") panel.style.right = "";
  }
}


function paintOutline(el) {
  if (S.preview) { refs.outline.style.display = "none"; return; }
  if (!el) { refs.outline.style.display = "none"; return; }
  const r = rectOf(el);
  refs.outline.style.display = "block";
  refs.outline.style.left = `${r.left}px`;
  refs.outline.style.top = `${r.top}px`;
  refs.outline.style.width = `${r.width}px`;
  refs.outline.style.height = `${r.height}px`;
  refs.outline.querySelector(".ve-lbl").textContent =
    `${el.tagName.toLowerCase()}  ${Math.round(r.width)}×${Math.round(r.height)}`;
}

function paintHover(el) {
  if (S.preview) { refs.hover.style.display = "none"; return; }
  if (!el) { refs.hover.style.display = "none"; return; }
  const r = rectOf(el);
  refs.hover.style.display = "block";
  refs.hover.style.left = `${r.left}px`;
  refs.hover.style.top = `${r.top}px`;
  refs.hover.style.width = `${r.width}px`;
  refs.hover.style.height = `${r.height}px`;
}

function layerLabelOf(el) {
  const tag = String(el.tagName || "").toLowerCase();
  const cls = String(el.className || "").split(/\s+/).filter(Boolean).slice(0, 2).join(".");
  return tag + (cls ? "." + cls : "");
}

function renderLayerTree() {
  const host = ui("#layerTree");
  if (!host) return;
  host.textContent = "";
  if (!S.layerCollapsed || typeof S.layerCollapsed !== "object") S.layerCollapsed = {};
  const collapsed = S.layerCollapsed;
  const ancestors = new Set();
  try {
    let n = S.selected && S.selected.parentElement;
    while (n && n !== document.body) { ancestors.add(n); n = n.parentElement; }
  } catch { /* ignore */ }
  let count = 0;
  const walk = (parent, depth) => {
    if (!parent || depth > 6 || count > 180) return;
    for (const el of parent.children) {
      if (count > 180) return;
      if (!el || el.id === "__ve_host" || el.id === "__ve_docktab") continue;
      if (el.hasAttribute("data-ve-editor-ui") || el.hasAttribute("data-ve-applied-overlay")) continue;
      if (["SCRIPT", "STYLE", "LINK", "META"].includes(el.tagName)) continue;
      const key = elementKey(el);
      if (!key) continue;
      count += 1;
      const hasKids = el.children && el.children.length > 0;
      const forceOpen = ancestors.has(el) || el === S.selected;
      const isCollapsed = Boolean(collapsed[key]) && !forceOpen;
      const row = document.createElement("div");
      row.className = "ve-layer";
      row.dataset.layerKey = key;
      row.style.paddingLeft = (4 + depth * 10) + "px";
      if (el === S.selected) row.dataset.sel = "1";
      if (hasKids) {
        const tg = document.createElement("button");
        tg.className = "lt";
        tg.dataset.layerToggle = key;
        tg.textContent = isCollapsed ? "▶" : "▼";
        tg.style.cssText = "border:0;background:none;cursor:pointer;padding:0 2px;color:#8494a8;font-size:9px;min-width:10px";
        row.appendChild(tg);
      } else {
        const sp = document.createElement("span");
        sp.style.cssText = "display:inline-block;width:10px";
        row.appendChild(sp);
      }
      const tag = document.createElement("span");
      tag.className = "lt-name";
      tag.textContent = layerLabelOf(el);
      row.appendChild(tag);
      const hidden = Boolean(entryOf(key)?.hidden) || getComputedStyle(el).display === "none";
      if (hidden) row.style.opacity = "0.45";
      const btn = document.createElement("button");
      btn.className = "lh";
      btn.dataset.layerHide = key;
      btn.title = hidden ? "Отображение" : "Скрыть";
      btn.textContent = hidden ? "◌" : "◉";
      row.appendChild(btn);
      host.appendChild(row);
      if (!isCollapsed) walk(el, depth + 1);
    }
  };
  try {
    walk(document.body, 0);
    // По умолчанию слишком глубокий контент будет расширен до section/Основной контейнер, за исключением выбранного в данный момент пути
    if (Object.keys(collapsed).length === 0) {
      const walkDefault = (parent, depth) => {
        if (!parent || depth > 2) return;
        for (const el of parent.children) {
          const key = elementKey(el);
          if (!key) continue;
          if (el.children && el.children.length > 0 && depth >= 2 && !ancestors.has(el)) collapsed[key] = true;
          walkDefault(el, depth + 1);
        }
      };
      try { walkDefault(document.body, 0); } catch { /* ignore */ }
      if (Object.keys(collapsed).length) { renderLayerTree(); return; }
    }
    if (!host.querySelector('.ve-layer-cur')) {
      const cur = document.createElement('div');
      cur.className = 've-layer ve-layer-cur';
      cur.dataset.sel = '1';
      cur.textContent = 'Текущий выбор:' + (S.selected ? layerLabelOf(S.selected) : 'Нет');
      host.insertBefore(cur, host.firstChild);
    } else {
      host.querySelector('.ve-layer-cur').textContent = 'Текущий выбор:' + (S.selected ? layerLabelOf(S.selected) : 'Нет');
    }
    const selRow = host.querySelector('.ve-layer:not(.ve-layer-cur)[data-sel="1"]');
    if (selRow) { try { selRow.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ } }
  } catch { /* ignore */ }
}
function exportSelectedCode() {
  const el = S.selected;
  if (!el) { toast("Сначала выберите элемент для экспорта", 1600); return; }
  try {
    const clone = el.cloneNode(true);
    clone.querySelectorAll("[data-ve-editor-ui]").forEach((n) => n.remove());
    clone.removeAttribute("contenteditable");
    clone.removeAttribute("data-ve-sel");
    const cls = String(el.className || "").split(/\s+/).filter(Boolean).slice(0, 2).join(".");
    const selector = el.id ? "#" + el.id : String(el.tagName || "div").toLowerCase() + (cls ? "." + cls : "");
    const cs = getComputedStyle(el);
    const props = ["display", "position", "width", "height", "max-width", "margin", "padding", "border", "border-radius", "background", "color", "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "text-align", "box-shadow", "text-shadow", "filter", "backdrop-filter", "transform", "opacity"];
    const decls = props.map((p) => {
      let v = cs.getPropertyValue(p);
      if (!v || v === "none" || v === "normal" || v === "auto" || v === "0px" || v === "rgba(0, 0, 0, 0)") return "";
      return "  " + p + ": " + v + ";";
    }).filter(Boolean).join("\n");
    const css = selector + " {\n" + decls + "\n}";
    const html = clone.outerHTML;
    const text = "<!-- " + selector + " -->\n<style>\n" + css + "\n</style>\n\n" + html;
    const ta = ui("#exportText");
    if (ta) ta.value = text;
    const m = ui("#exportModal");
    if (m) m.hidden = false;
  } catch (e) { toast("Ошибка экспорта:" + (e && e.message || e), 2600); }
}

function copyExportText() {
  const ta = ui("#exportText");
  if (!ta) return;
  try { ta.select(); document.execCommand("copy"); toast("Скопировано", 1200); return; } catch { /* ignore */ }
  try { navigator.clipboard.writeText(ta.value).then(() => toast("Скопировано", 1200)).catch(() => toast("Не удалось скопировать, выделите вручную", 1600)); } catch { toast("Не удалось скопировать", 1600); }
}

function downloadExportText() {
  const ta = ui("#exportText");
  if (!ta) return;
  try {
    const blob = new Blob([ta.value], { type: "text/html;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "selection-" + Date.now() + ".html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch { toast("Ошибка загрузки", 1600); }
}

function select(el, showPanel) {
  try { } catch { /* ignore */ }
  const panelVisible = showPanel === undefined ? true : Boolean(showPanel);
  if (S.draftDirty && el !== S.selected) {
    const ta = ui("#tContent");
    if (ta) { ta.value = S.appliedText || ""; ta.style.borderColor = ""; }
    S.draftDirty = false;
  }
  if (S.editing) stopEditing(false);
  try {
    if (el && el.closest && el.closest("[data-ve-editor-ui], #__ve_docktab, #__ve_multi, #__ve_float_debug")) el = null;
    if (el && (el.id === "__ve_docktab" || el.id === "__ve_multi" || el.id === "__ve_float_debug")) el = null;
  } catch { /* ignore */ }
  S.selected = el || null;
  if (!el) {
    refs.panel.hidden = true;
    placePanelFor(null);
    refs.outline.style.display = "none";
    refs.stage.querySelectorAll(".ve-ins").forEach((n) => n.dataset.sel = "0");
    return;
  }
  if (el.__veOverlayId) {
    refs.panel.hidden = !panelVisible;
    S.ovEl = el;
    refs.stage.querySelectorAll(".ve-ins").forEach((n) => { n.dataset.sel = n === el ? "1" : "0"; });
    paintOutline(el);
    const info = overlayEntry(el);
    const names = { nav: "Навигация", button: "Кнопка", card: "Карточка", divider: "Разделитель", text: "Текст", img: "Изображение", three: "Three.js" };
    const node = info && info.node;
    const presetName = overlayPresetOf(node);
    const label = (presetName ? names[presetName] : null) || (node && names[node.tag]) || "вставить элемент";
    refs.elTag.textContent = label;
    // право на титул + На всех вкладках отображаются определенные типы (разделительные линии/Навигация…), перестаньте показывать общие «компоненты»
    refs.elPath.textContent = presetName ? (names[presetName] || "Компонент") : "Элемент";
    {
      const tabOv = refs.tabs.querySelector('[data-tab="ov"]');
      if (tabOv) tabOv.textContent = presetName ? (names[presetName] || "Компонент") : "Компонент";
    }
    try {
      const rr = rectOf(el);
      if (refs.elInfo) refs.elInfo.textContent = label + " · " + Math.round(rr.width) + "×" + Math.round(rr.height) + " · (" + Math.round(rr.left) + "," + Math.round(rr.top) + ")";
      const lbl = refs.outline && refs.outline.querySelector(".ve-lbl");
      if (lbl) lbl.textContent = label + "  " + Math.round(rr.width) + "×" + Math.round(rr.height);
    } catch { /* ignore */ }
    fillOverlayPanel(el);
    S.panelTab = "ov";
    refs.tabs.querySelectorAll("button").forEach((b) => { b.hidden = b.dataset.tab !== "ov"; b.dataset.on = b.dataset.tab === "ov" ? "1" : "0"; });
    shadow.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== "ov"; });
    updateQuickState();
    placePanelFor(el);
    return;
  }
  { const ovPanelEl = ui("#ovPanel"); if (ovPanelEl) ovPanelEl.hidden = true; }
  S.ovEl = null;
  { const tabOv = refs.tabs.querySelector('[data-tab="ov"]'); if (tabOv) tabOv.textContent = "Компонент"; }
  // При переключении обратно на обычные элементы очистите синее поле на ранее вставленном компоненте, чтобы «синее поле вновь добавленного компонента не исчезло».
  refs.stage.querySelectorAll(".ve-ins").forEach((n) => { n.dataset.sel = "0"; });
  refs.panel.hidden = !panelVisible;
  try { refs.panel.dataset.dark = pageIsDark() ? "1" : "0"; } catch { /* ignore */ }
  if (S.blockEl && S.blockEl !== el) { S.blockKey = ""; S.blockEl = null; }
  S.textLeaf = null;
  paintOutline(el);
  paintInfo(el);
  try { paintCrumb(el); } catch { /* ignore */ }
  if (S.flashOn) startFlash(el);
  updateQuickState();
  const key = elementKey(el);
  ensureSnapshot(el);
  S.origText = S.overrides[key]?.text ?? (isTextEl(el) ? textOf(el) : "");
  refs.elTag.textContent = el.tagName.toLowerCase();
  refs.elPath.textContent = key ? key.replace(/^(id|sel):/, "") : "";
  fillPanel(el, key);
  updatePanes(el);
  refs.tabs.querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.tab === S.panelTab ? "1" : "0"; });
  shadow.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== S.panelTab; });
  placePanelFor(el);
  try { paintMulti(); } catch { /* ignore */ }
}

/** Хлебные крошки на уровне элемента: показывает из body Путь к текущему элементу, кликните по любому слою, чтобы его выделить (также можно выбрать фоновую пластину) */
function paintCrumb(el) {
  try {
    const box = ui("#crumb");
    if (!box) return;
    const chain = [];
    let n = el;
    while (n && n !== document.documentElement && chain.length < 8) {
      chain.unshift(n);
      n = n.parentElement;
    }
    S.crumbEls = chain;
    box.innerHTML = "";
    chain.forEach((node, idx) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.crumbIdx = String(idx);
      const cls = node.getAttribute && node.getAttribute("class");
      const short = (cls ? "." + String(cls).trim().split(/\s+/)[0] : "") || "";
      b.textContent = node.tagName.toLowerCase() + short;
      b.dataset.on = node === el ? "1" : "0";
      b.title = "Выбранный слой:" + node.tagName.toLowerCase() + short;
      box.appendChild(b);
    });
  } catch { /* ignore */ }
}

/** Информационная строка вверху панели: Метка/Имя класса/Размеры/Позиция/исходное местоположение */
function paintInfo(el) {
  if (!el || !refs.info) return;
  const r = rectOf(el);
  const id = el.id ? "#" + el.id : "";
  const cls = el.classList && el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "";
  const src = el.getAttribute("data-ve-id");
  refs.info.textContent = `${el.tagName.toLowerCase()}${id}${cls} · ${Math.round(r.width)}×${Math.round(r.height)} · (${Math.round(r.left)},${Math.round(r.top)})` + (src ? ` · источник ${src}` : "");
  try {
    const c = getComputedStyle(el);
    if (c.position === "fixed") refs.info.textContent += " · 📌Фиксированное позиционирование (не перемещается при прокрутке)";
    else if (c.position === "sticky") refs.info.textContent += " · 📌Потолок";
    if (Number(c.opacity) < 0.05) refs.info.textContent += " · Прозрачность≈0";
    if (c.pointerEvents === "none") refs.info.textContent += " · Не принимать клики";
  } catch { /* ignore */ }
  refs.info.title = el.outerHTML.slice(0, 300);
}

/** Пусть позиция выбранного элемента мигнет несколько раз (не касаясь самой страницы, просто нарисуйте наш прямоугольник) */
function startFlash(el) {
  if (!el || !refs.flash) return;
  const r = rectOf(el);
  const f = refs.flash;
  f.style.display = "block";
  f.style.left = `${r.left}px`;
  f.style.top = `${r.top}px`;
  f.style.width = `${r.width}px`;
  f.style.height = `${r.height}px`;
  f.style.animation = "none";
  void f.offsetWidth;
  f.style.animation = "veBlink .5s ease-in-out 0s 7 alternate";
  clearTimeout(startFlash._t);
  startFlash._t = setTimeout(() => { f.style.display = "none"; }, 3700);
}
function stopFlash() {
  if (!refs.flash) return;
  clearTimeout(startFlash._t);
  refs.flash.style.display = "none";
  refs.flash.style.animation = "none";
}

/* ────────────────────────────── Заливка панели ────────────────────────────── */

const WEIGHTS = [300, 400, 500, 600, 700, 800, 900];
let lockAspect = false;
let aspectRatio = 1;

function cs(el, prop) { return getComputedStyle(el).getPropertyValue(prop); }

/** Разберите первое число в стиле расчета (например, "24px" -> 24) */
function numOrEmpty(v) {
  const s = String(v || "").trim();
  if (!s || s === "normal" || s === "auto" || s === "none") return "";
  const m = s.match(/-?\d+(\.\d+)?/);
  return m ? String(Math.round(Number(m[0]) * 10) / 10) : "";
}

function fillQuad(ids, props, el) {
  ids.forEach((id, i) => { const inp = ui("#" + id); if (inp) inp.value = numOrEmpty(cs(el, props[i])); });
}

/** перетащить/слой анимации tab Показывать только связанные элементы: будет отображаться только текст и только изображения./SVG Показать только «изображения» */
function updatePanes(el) {
  if (el && el.__veOverlayId) {
    refs.tabs.querySelectorAll("button").forEach((b) => { b.hidden = b.dataset.tab !== "ov"; b.dataset.on = b.dataset.tab === "ov" ? "1" : "0"; });
    shadow.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== "ov"; });
    return;
  }
  const hasOwnText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
  const isText = isTextEl(el) || hasOwnText || (el.closest && el.closest("[class*='text']") && el.textContent.trim().length > 0 && el.childElementCount === 0);
  const isMedia = ["IMG", "SVG", "CANVAS", "VIDEO"].includes(el.tagName) || Boolean(el.querySelector && el.querySelector("img, svg, canvas, video"));
  const inBlock = Boolean(S.blockKey && S.blockEl === el);
  const show = { text: Boolean(isText) || inBlock, image: inBlock ? false : (!isText || Boolean(isMedia)), size: true, style: true };
  refs.tabs.querySelectorAll("button").forEach((b) => { b.hidden = !show[b.dataset.tab]; });
  if (S.blockKey && S.blockEl === el) S.panelTab = "text";
  else if (!show[S.panelTab]) S.panelTab = show.text ? "text" : (show.image ? "image" : "size");
}

function overlayEntry(el) {
  const key = el && el.dataset ? el.dataset.veOverlay : null;
  const entry = key ? S.pending[key] || S.overrides[key] : null;
  return entry && entry.__overlay ? { key, node: entry.__overlay } : null;
}

/* ── Вставьте «позиционирование» компонента:Прокручивать со страницей / Фиксировать на экране ──
 * По умолчанию page: Компонент зависает на вставленной странице. При прокрутке на другие страницы он следует за страницей (он будет отображаться не на каждом экране);
 * screen: Исправлено зависание в окне просмотра (старое поведение, всегда видимое при прокрутке).
 * Узел node.y Всегда сохраняйте «координаты документа»; оказывать fixed из stage время page Рисунок нужно уменьшить scrollY. 
 */
function overlayPin(node) {
  if (node && node.pin === "screen") return "screen";
  if (node && node.pin === "page") return "page";
  // По умолчанию «Следовать за окружением»: положение фиксировано, но оно исчезает вместе со слоем, на котором оно находится (например, обложка домашней страницы).
  return "auto";
}

/** Нет исторической составляющей preset кнопка времени HTML Добавьте одну функцию (в настоящее время поддерживает разделительные линии), чтобы вы могли войти в специальную панель после ее выбора. */
function migrateOverlayPreset(node) {
  if (!node) return node;
  const html = node.attrs && typeof node.attrs.html === "string" ? node.attrs.html : "";
  // 1) прочитай сначала HTML закодировано в data-ve-meta(При сохранении сервер сохраняет только поле белого списка и использует его для возврата настроек)
  const metaMatch = /data-ve-meta="([^"]+)"/.exec(html);
  if (metaMatch) {
    try {
      const meta = JSON.parse(decodeURIComponent(metaMatch[1]));
      if (meta && meta.preset) {
        node.preset = meta.preset;
        node.params = { ...(meta.params || {}), ...(node.params || {}) };
        node.style = { ...(meta.style || {}), ...(node.style || {}) };
        if (!node.pin && meta.pin) node.pin = meta.pin;
        if (!node.rotate && meta.rotate) node.rotate = meta.rotate;
        if (node.baseScroll == null && meta.baseScroll) node.baseScroll = meta.baseScroll;
        normalizeDividerParams(node);
        // Восстановить с использованием стилей по умолчанию текущей версии. HTML(Например, разделительная линия по умолчанию меняется на сплошную, и старые данные будут соответствующим образом обновлены)
        try { node.attrs = { ...(node.attrs || {}), html: presetHtml(node) }; } catch { /* ignore */ }
        return node;
      }
    } catch { /* ignore */ }
  }
  if (node.preset) return node;
  // 2) Разделительные линии, вставленные в более ранних версиях: нет. preset Ни один meta, нажмите HTML Распознавание функций
  if (/(linear-gradient|gradient)\((90deg|180deg),\s*transparent/.test(html)) {
    node.preset = "divider";
    node.params = { dir: /180deg/.test(html) ? "v" : "h", thick: 2, ...(node.params || {}) };
    normalizeDividerParams(node);
    node.attrs = { ...(node.attrs || {}), html: presetHtml(node) };
  }
  return node;
}

/** Нормализация параметров разделительной линии: старая отметка «затухание на обоих концах» преобразуется в градиентную заливку (fill/grad) */
function normalizeDividerParams(node) {
  if (!node || node.preset !== "divider") return node;
  node.params = { ...(node.params || {}) };
  const c = (node.style && node.style.color) || "#E2DBC8";
  const dir = node.params.dir === "v" ? "v" : "h";
  if (!node.params.fill) node.params.fill = node.params.fade === true ? "grad" : "solid";
  if (node.params.fill === "grad" && !node.params.grad) {
    node.params.grad = gradSpec({
      angle: dir === "v" ? 180 : 90,
      target: "fill",
      stops: [
        { offset: 0, color: c, alpha: 0 },
        { offset: 0.5, color: c, alpha: 1 },
        { offset: 1, color: c, alpha: 0 },
      ],
    });
  }
  delete node.params.fade;
  return node;
}

/** Тип компонента по умолчанию (совместимый не пишется) preset исторический узел) */
function overlayPresetOf(node) {
  if (!node) return "";
  if (node.preset) return node.preset;
  const html = node.attrs && typeof node.attrs.html === "string" ? node.attrs.html : "";
  const metaMatch = /data-ve-meta="([^"]+)"/.exec(html);
  if (metaMatch) {
    try {
      const meta = JSON.parse(decodeURIComponent(metaMatch[1]));
      if (meta && meta.preset) return meta.preset;
    } catch { /* ignore */ }
  }
  if (/(linear-gradient|gradient)\((90deg|180deg),\s*transparent/.test(html)) return "divider";
  return "";
}

/** область просмотра y → Документация y(page режим) */
function docY(v) {
  return (window.scrollY || 0) + (Number(v) || 0);
}

function overlayTop(node) {
  const y = Number(node && node.y) || 0;
  // page Шаблон соответствует документу;screen / auto все зафиксированы в окне просмотра (auto Затухание от соседних слоев/Двигайтесь, чтобы усилить эффект)
  return overlayPin(node) === "page" ? y - (window.scrollY || 0) : y;
}

/** Расположение вставленных компонентов по умолчанию: следует за окружающими компонентами (положение фиксируется в окне просмотра, но исчезает с соседними слоями)./мобильный) */
function refKeyAt(x, y) {
  try {
    // Домашний покровный слой (.hero) — это контейнер «открыть эту страницу»: щелкните в пределах его диапазона, чтобы перейти к нему,
    // Таким образом, компонент будет следовать заголовку/Копия будет исчезать при прокрутке, а не появляться на каждом экране, как раньше.
    const hero = document.getElementById("hero");
    if (hero && hero.getRootNode() === document) {
      const cs = getComputedStyle(hero);
      const rect = hero.getBoundingClientRect();
      const inView = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      const heroAlive = cs.visibility !== "hidden" && Number(cs.opacity) > 0.02;
      if (inView && heroAlive) return elementKey(hero);
    }
    for (const e of document.elementsFromPoint(x, y)) {
      if (!e || e.getRootNode() !== document) continue; // Пропустить собственные слои редактора
      if (["CANVAS", "HTML", "BODY", "VIDEO"].includes(e.tagName)) continue;
      if (e.id === "loader" || e.id === "splash") continue;
      const c = getComputedStyle(e);
      if (c.visibility === "hidden" || Number(c.opacity) < 0.02) continue;
      const k = elementKey(e);
      if (k) return k;
    }
  } catch { /* ignore */ }
  return "";
}

function initOverlayPin(node) {
  node.pin = "auto";
  node.baseScroll = window.scrollY || 0;
  try {
    node.refKey = refKeyAt((Number(node.x) || 0) + (Number(node.width) || 0) / 2, (Number(node.y) || 0) + (Number(node.height) || 0) / 2);
  } catch { node.refKey = ""; }
  return node;
}

/** Получите фактическую прозрачность после наложения определенного элемента страницы и его предков (обложка домашней страницы исчезает в зависимости от предков) opacity) */
function effectiveOpacity(el) {
  if (!el || el.nodeType !== 1) return 1;
  let o = 1;
  let n = el;
  for (let i = 0; i < 30 && n && n.nodeType === 1; i += 1) {
    try {
      const c = getComputedStyle(n);
      if (c.display === "none" || c.visibility === "hidden") return 0;
      o *= parseFloat(c.opacity || "1");
    } catch { return o; }
    n = n.parentElement;
  }
  return Math.max(0, Math.min(1, o));
}

function overlayRefEl(node) {
  try {
    const sel = node && node.refKey ? keyToSelector(node.refKey) : "";
    if (sel) {
      const found = document.querySelector(sel);
      if (found) return found;
    }
  } catch { /* ignore */ }
  return null;
}

/** открытие/Загрузить маску: когда эти два слоя покроют весь экран, компонент выйдет напрямую (без обрезки). */
function introCoverOpacity() {
  let cover = 0;
  for (const sel of ["#splash", "#loader"]) {
    const el = document.querySelector(sel);
    if (!el) continue;
    try {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      cover = Math.max(cover, Number(cs.opacity) || 0);
    } catch { /* ignore */ }
  }
  return Math.min(1, Math.max(0, cover));
}

/** Черный занавес поднимается внизу (.rise)Текущий верхний край находится в окне просмотра. y;возвращается, когда он не появляется Infinity */
function curtainTopY() {
  try {
    const rise = document.querySelector(".rise") || document.getElementById("rise");
    if (!rise) return Infinity;
    const cs = getComputedStyle(rise);
    if (cs.display === "none" || cs.visibility === "hidden") return Infinity;
    const r = rise.getBoundingClientRect();
    if (!r.height) return Infinity;
    return r.top;
  } catch { return Infinity; }
}

/** Высота, на которой компонент закрыт черным экраном ниже (px): Отрежьте нижнюю часть по верхнему краю черного экрана, и она будет визуально закрыта вместе с окружающим текстом. */
function curtainClipPx(el) {
  try {
    const ctop = curtainTopY();
    if (!Number.isFinite(ctop)) return 0;
    const r = el.getBoundingClientRect();
    if (r.bottom <= ctop) return 0;
    return Math.max(0, Math.min(r.height, r.bottom - ctop));
  } catch { return 0; }
}

function syncAutoOverlays() {
  let intro = 0;
  try { intro = introCoverOpacity(); } catch { intro = 0; }
  try {
    for (const el of refs.stage.querySelectorAll(".ve-ins")) {
      const info = overlayEntry(el);
      if (!info) continue;
      const n = info.node;
      const pin = overlayPin(n);
      let eff = 1;
      if (pin === "auto") {
        let ref = overlayRefEl(n);
        if (!ref) {
          // Если ссылочный элемент не запоминается: найдите элемент страницы ниже в соответствии с текущей центральной точкой компонента и запишите ссылку на узел (только в памяти, она будет повторно выведена при перезапуске)
          try {
            const r = el.getBoundingClientRect();
            const k = refKeyAt(r.left + Math.min(r.width / 2, 20), r.top + Math.min(r.height / 2, 10));
            if (k) {
              n.refKey = k;
              const sel = keyToSelector(k);
              ref = sel ? document.querySelector(sel) : null;
            }
          } catch { /* ignore */ }
        }
        eff = ref ? effectiveOpacity(ref) : 1;
      }
      const manual = n.style && n.style.opacity != null ? Math.max(0, Math.min(1, Number(n.style.opacity))) : 1;
      // открытие/Выйдите сразу, когда маска загрузится и закроет весь экран.
      el.style.opacity = String(Math.max(0, Math.min(1, eff * manual * (1 - intro))));
      // Нижний черный экран: не исчезайте, следуйте за его верхним краем, чтобы отрезать закрытую часть (внешний вид закрытого экрана вместе с окружающим текстом)
      if (pin === "auto") {
        const clip = curtainClipPx(el);
        el.style.clipPath = clip > 0.5 ? `inset(0 0 ${clip.toFixed(1)}px 0)` : "";
      } else {
        el.style.clipPath = "";
      }
    }
  } catch { /* ignore */ }
}

/** укажите положение узла/Размеры/иерархическая обратная запись DOM(Обработка page/screen/auto Три продольные координаты) */
function placeOverlayEl(el, node) {
  if (!el || !node) return;
  el.style.left = `${Number(node.x) || 0}px`;
  el.style.top = `${overlayTop(node)}px`;
  el.style.width = `${Math.max(1, Number(node.width) || 1)}px`;
  el.style.height = `${Math.max(1, Number(node.height) || 1)}px`;
  el.style.zIndex = String(node.z || 900);
  el.dataset.pinMode = overlayPin(node);
  el.dataset.thin = Number(node.width) < 24 || Number(node.height) < 24 ? "1" : "0";
  // Обводка / Матовое стекло / Тень (свойство внешнего вида вставленного элемента)
  try {
    const s = node.style || {};
    if (s.borderWidth) el.style.border = Math.max(0, Number(s.borderWidth)) + "px solid " + (s.borderColor || "rgba(255,255,255,.35)");
    else el.style.border = "";
    const blur = Number(s.backBlur) || 0;
    el.style.backdropFilter = blur > 0 ? "blur(" + blur + "px)" : "";
    el.style.webkitBackdropFilter = el.style.backdropFilter;
    const sy = s.shadowY;
    const sb = s.shadowBlur;
    const sa = s.shadowAlpha;
    if (sy != null || sb != null || sa != null) {
      el.style.boxShadow = "0 " + (Number(sy) || 6) + "px " + (Number(sb) || 18) + "px rgba(0,0,0," + (sa != null ? Math.max(0, Math.min(1, Number(sa))) : 0.25) + ")";
    } else {
      el.style.boxShadow = "";
    }
  } catch { /* ignore */ }
}

/** Когда страница прокручивается:page Узор повторяет страницу,auto Узоры исчезают с соседними слоями */
function syncPinnedOverlays() {
  try {
    for (const el of refs.stage.querySelectorAll(".ve-ins")) {
      const info = overlayEntry(el);
      if (!info) continue;
      if (overlayPin(info.node) === "page") el.style.top = `${overlayTop(info.node)}px`;
    }
  } catch { /* ignore */ }
  syncAutoOverlays();
}

/** Вставленный компонент, редактируемый в данный момент (S.ovEl возможно, срок действия истек/заменяется, возвращая текущий выбранный компонент) */
function currentOverlayEl() {
  for (const el of [S.ovEl, S.selected]) {
    if (el && el.nodeType === 1 && el.isConnected && el.dataset && el.dataset.veOverlay) return el;
  }
  return null;
}

/** При редактировании сохраненного компонента сначала скопируйте его в «Слой для сохранения», иначе изменения не будут внесены. buildOps(не сохранится) */
function editOverlayNode(el) {
  const key = el && el.dataset ? el.dataset.veOverlay : null;
  if (!key) return null;
  if (!S.pending[key] || !S.pending[key].__overlay) {
    const base = S.overrides[key];
    if (!base || !base.__overlay) return null;
    S.pending[key] = clone(base);
    updateDirty();
  }
  // После сохранения сервер вернет только поля белого списка по умолчанию./Цвет/Указания и другую информацию следует получить у HTML из data-ve-meta компенсировать это
  return migrateOverlayPreset(S.pending[key].__overlay);
}

function fillOverlayPanel(el) {
  const info = overlayEntry(el);
  if (!info) return;
  const n = info.node;
  ui("#ovX").value = String(Math.round(n.x || 0));
  ui("#ovY").value = String(Math.round(n.y || 0));
  ui("#ovW").value = String(Math.round(n.width || 200));
  ui("#ovH").value = String(Math.round(n.height || 160));
  ui("#ovZ").value = String(Math.round(n.z || 900));
  // Позиционирование:Прокручивать со страницей(Появляется только во вставленном абзаце)/ Фиксировать на экране(отображается на каждом экране)
  {
    const pin = overlayPin(n);
    if (ui("#ovPin")) ui("#ovPin").querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.pin === pin ? "1" : "0"; });
    if (ui("#ovPinRow")) ui("#ovPinRow").hidden = false;
  }
  // Параметры структурированного компонента
  const preset = overlayPresetOf(n);
  const has = (sel) => Boolean(ui(sel));
  if (has("#ovItemsRow")) {
    ui("#ovItemsRow").hidden = preset !== "nav";
    ui("#ovBtnRow").hidden = preset !== "button";
    ui("#ovCardRow").hidden = preset !== "card";
    ui("#ovCardDescRow").hidden = preset !== "card";
    const pr = n.params || {};
    if (preset === "nav") ui("#ovItems").value = (pr.items || []).join(",");
    if (preset === "button") ui("#ovBtnText").value = pr.text || "";
    if (preset === "card") { ui("#ovCardTitle").value = pr.title || ""; ui("#ovCardDesc").value = pr.desc || ""; }
    const st = n.style || {};
    if (has("#ovPad")) ui("#ovPad").value = st.pad != null ? st.pad : "";
    if (has("#ovRadius")) ui("#ovRadius").value = st.radius != null ? st.radius : "";
    if (has("#ovBg")) ui("#ovBg").value = st.bg || "";
    if (has("#ovColorText")) ui("#ovColorText").value = st.color || "";
    if (has("#ovOpacity")) ui("#ovOpacity").value = st.opacity != null ? st.opacity : "";
    if (has("#ovBorderOn")) ui("#ovBorderOn").checked = Boolean(st.borderWidth);
    if (has("#ovBlurOn")) ui("#ovBlurOn").checked = Boolean(st.backBlur);
    if (has("#ovShadowOn")) ui("#ovShadowOn").checked = st.shadowY != null || st.shadowBlur != null || st.shadowAlpha != null;
    if (has("#ovBorderColor")) ui("#ovBorderColor").value = (st.borderColor && String(st.borderColor).startsWith("#")) ? st.borderColor : "#ffffff";
    if (has("#ovBorderWidth")) ui("#ovBorderWidth").value = st.borderWidth != null ? st.borderWidth : "";
    if (has("#ovBackBlur")) ui("#ovBackBlur").value = st.backBlur != null ? st.backBlur : 0;
    if (has("#ovBackBlurNum")) ui("#ovBackBlurNum").value = st.backBlur != null ? st.backBlur : 0;
    if (has("#ovShadowY")) ui("#ovShadowY").value = st.shadowY != null ? st.shadowY : "";
    if (has("#ovShadowBlur")) ui("#ovShadowBlur").value = st.shadowBlur != null ? st.shadowBlur : "";
    if (has("#ovShadowAlpha")) ui("#ovShadowAlpha").value = st.shadowAlpha != null ? st.shadowAlpha : "";
    if (has("#ovRotate")) ui("#ovRotate").value = n.rotate ? String(Math.round(n.rotate)) : "";
    if (has("#ovDivRow")) {
      const isDiv = preset === "divider";
      ui("#ovDivRow").hidden = !isDiv;
      // Используйте отдельную обтекаемую панель для разделительной линии: оставлено только направление./Длина/Толщина/Цвет линии/Прозрачность/Поворот/расположение,
      // Скройте «общие поля компонента», такие как ширина, высота, отступы, закругленные углы, фон, цвет текста и уровень, чтобы избежать помех.
      const genericRows = ["#ovWHRow", "#ovZRow", "#ovPadRow", "#ovRadiusRow", "#ovBgRow", "#ovColorRow", "#ovBorderRow", "#ovBackBlurRow", "#ovShadowRow"];
      genericRows.forEach((id) => { const row = has(id) ? ui(id) : null; if (row) row.hidden = isDiv; });
      if (has("#ovDivLenRow")) ui("#ovDivLenRow").hidden = !isDiv;
      if (has("#ovDivColorRow")) ui("#ovDivColorRow").hidden = !isDiv;
      if (isDiv) {
        // Направление основано на данных; если данные потеряны, это будет определяться на основе формы элемента (высокая>Ширина=Вертикальная линия) убедитесь, что панель и линия на холсте совпадают.
        const dir = (n.params && n.params.dir === "v") || (n.params && n.params.dir === "h")
          ? n.params.dir
          : (Number(n.height) > Number(n.width) ? "v" : "h");
        ui("#ovDivDir").querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.divdir === dir ? "1" : "0"; });
        const len = dir === "v" ? n.height : n.width;
        const thick = n.params && n.params.thick != null ? n.params.thick : 2;
        const col = (n.style && n.style.color) || "#E2DBC8";
        if (has("#ovDivLen")) ui("#ovDivLen").value = String(Math.round(len));
        if (has("#ovDivThick")) ui("#ovDivThick").value = String(thick);
        if (has("#ovDivColor")) ui("#ovDivColor").value = col;
        if (has("#ovDivColorHex")) ui("#ovDivColorHex").value = col;
        // Цвет заливки: один цвет / Градиент (тот же редактор градиентов, что и текст, перейдите --ve-grad тот же набор описаний)
        fillGradUI("d", el, true);
      } else {
        if (has("#dColorModeRow")) ui("#dColorModeRow").hidden = true;
        if (has("#ovDivColorRow")) ui("#ovDivColorRow").hidden = true;
        if (has("#dGradBox")) ui("#dGradBox").hidden = true;
      }
    }
  }

  const isText = n.tag === "text";
  const isSvg = n.tag === "svg";
  const isImg = n.tag === "img";
  ui("#ovTextRow").hidden = !isText;
  ui("#ovSvgRow").hidden = !isSvg;
  ui("#ovReplaceBtn").hidden = !isImg;
  if (isText) ui("#ovText").value = (n.attrs && n.attrs.text) || "";
  if (isSvg) ui("#ovSvg").value = (n.attrs && n.attrs.html) || "";
  ui("#ovHint").textContent = preset === "divider"
    ? "Это разделительная линия: переключаемая горизонтальная линия/Вертикальные линии, регулировка длины./Толщина/Цвет линии, запись, чтобы перезаписать слой после сохранения."
    : preset
      ? "Это вставленный компонент: параметры справа вступают в силу в реальном времени и записываются на слой наложения после сохранения."
      : isText
        ? "Это вставленный фрагмент текста: содержимое можно изменить/Позиция/Размер, сохранение и запись на слой наложения"
        : isSvg
          ? "Это вставлено SVG: Исходный код может быть изменен/Позиция/Размер, сохранение и запись на слой наложения"
          : "Это вставленное изображение: сменное изображение / Позиция / Размер, сохранение и запись на слой наложения";
}

function applyOverlayField(field, value) {
  const el = currentOverlayEl();
  if (!el) return;
  const n = editOverlayNode(el); // Сохраненные компоненты сначала копируются в слой для сохранения, иначе изменения не сохранятся.
  if (!n) return;
  const v = Math.round(Number(value) || 0);
  if (field === "x") n.x = v;
  if (field === "y") n.y = v;
  if (field === "width") n.width = Math.max(1, v);
  if (field === "height") n.height = Math.max(1, v);
  if (field === "z") n.z = v;
  if (field === "rotate") {
    n.rotate = ((v % 360) + 360) % 360;
    el.style.rotate = n.rotate ? n.rotate + "deg" : "";
    const inp = ui("#ovRotate");
    if (inp) inp.value = n.rotate ? String(n.rotate) : "";
    if (overlayPresetOf(n)) refreshPresetEl(el.dataset.veOverlay, n);
    updateDirty();
    return;
  }
  placeOverlayEl(el, n);
  updateDirty();
}

/* Параметры компонента/Стиль: повторный рендеринг сразу после изменения (сохранять не нужно). */
{
  const applyPreset = () => {
    const el = currentOverlayEl();
    if (!el) return;
    const n = editOverlayNode(el);
    if (!n || !n.preset) return;
    n.params = n.params || {};
    n.style = n.style || {};
    const val = (sel) => (ui(sel) ? ui(sel).value : "");
    if (n.preset === "nav" && ui("#ovItems")) {
      n.params.items = String(val("#ovItems")).split(/[,, ]/).map((x) => x.trim()).filter(Boolean);
    }
    if (n.preset === "button") n.params.text = val("#ovBtnText");
    if (n.preset === "card") { n.params.title = val("#ovCardTitle"); n.params.desc = val("#ovCardDesc"); }
    const num = (v) => (v === "" ? null : Number(v));
    const pad = num(val("#ovPad")); if (pad != null) n.style.pad = pad;
    const radius = num(val("#ovRadius")); if (radius != null) n.style.radius = radius;
    if (val("#ovBg")) n.style.bg = val("#ovBg");
    if (val("#ovColorText")) n.style.color = val("#ovColorText");
    const opacity = num(val("#ovOpacity")); if (opacity != null) n.style.opacity = Math.max(0, Math.min(1, opacity));
    if (ui("#ovBorderOn") && !ui("#ovBorderOn").checked) { delete n.style.borderWidth; delete n.style.borderColor; }
    else {
      if (val("#ovBorderColor")) n.style.borderColor = val("#ovBorderColor");
      const bw = num(val("#ovBorderWidth")); if (bw != null) n.style.borderWidth = Math.max(0, bw);
    }
    if (ui("#ovBlurOn") && !ui("#ovBlurOn").checked) delete n.style.backBlur;
    if (ui("#ovShadowOn") && !ui("#ovShadowOn").checked) { delete n.style.shadowY; delete n.style.shadowBlur; delete n.style.shadowAlpha; }
    const bb = num(val("#ovBackBlur")); if (bb != null) n.style.backBlur = Math.max(0, Math.min(40, bb));
    const sy2 = num(val("#ovShadowY")); if (sy2 != null) n.style.shadowY = sy2;
    const sb2 = num(val("#ovShadowBlur")); if (sb2 != null) n.style.shadowBlur = Math.max(0, sb2);
    const sa2 = num(val("#ovShadowAlpha")); if (sa2 != null) n.style.shadowAlpha = Math.max(0, Math.min(1, sa2));
    placeOverlayEl(el, n);
    refreshPresetEl(el.dataset.veOverlay, n);
    syncAutoOverlays();
  };
  for (const id of ["ovItems", "ovBtnText", "ovCardTitle", "ovCardDesc", "ovPad", "ovRadius", "ovBg", "ovColorText", "ovOpacity", "ovBorderOn", "ovBorderColor", "ovBorderWidth", "ovBlurOn", "ovBackBlur", "ovBackBlurNum", "ovShadowOn", "ovShadowY", "ovShadowBlur", "ovShadowAlpha"]) {
    const inp = ui("#" + id);
    if (inp) inp.addEventListener("input", applyPreset);
  }
  // Переключатель внешнего вида: при включении присваивается значение по умолчанию, при выключении удаляются атрибуты.
  try {
    const wire = (onId, ids, defaults) => {
      const on = ui("#" + onId);
      if (!on || on.dataset.bound === "1") return;
      on.dataset.bound = "1";
      on.addEventListener("change", () => {
        const el = currentOverlayEl();
        if (!el) return;
        if (on.checked) {
          for (const [id, v] of Object.entries(defaults || {})) {
            const inp = ui("#" + id);
            if (inp && !inp.value) inp.value = v;
          }
        }
        applyPreset();
      });
    };
    wire("ovBorderOn", [], { ovBorderWidth: 1, ovBorderColor: "#ffffff" });
    wire("ovBlurOn", [], { ovBackBlur: 12, ovBackBlurNum: 12 });
    wire("ovShadowOn", [], { ovShadowY: 6, ovShadowBlur: 18, ovShadowAlpha: 0.25 });
  } catch { /* ignore */ }
  // Слайдер из матового стекла, синхронизированный с цифровым блоком
  try {
    const r = ui("#ovBackBlur");
    const n2 = ui("#ovBackBlurNum");
    if (r && n2 && r.dataset.bound !== "1") {
      r.dataset.bound = "1";
      r.addEventListener("input", () => { n2.value = r.value; });
      n2.addEventListener("input", () => { r.value = n2.value; });
    }
  } catch { /* ignore */ }
  // Переключение направления разделительной линии: горизонтальная линия / Вертикальные линии (ширина и высота автоматически меняются местами для простоты и прямого использования)
  shadow.querySelectorAll("[data-divdir]").forEach((b) => b.addEventListener("click", () => {
    const el = currentOverlayEl();
    if (!el || !el.dataset) return;
    const n = editOverlayNode(el);
    if (!n || n.preset !== "divider") return;
    const dir = b.dataset.divdir === "v" ? "v" : "h";
    if (((n.params && n.params.dir) || "h") === dir) return;
    n.params = { ...(n.params || {}), dir };
    const w = n.width;
    const h = n.height;
    n.width = h;
    n.height = w;
    placeOverlayEl(el, n);
    refreshPresetEl(el.dataset.veOverlay, n);
    fillOverlayPanel(el);
    updateDirty();
    toast(dir === "v" ? "Переключено на вертикальную линию" : "Переключился на горизонтальную линию", 1600);
  }));
  // Специальная панель для разделительных линий: длина / Толщина / Цвет линии (на панели отображаются только эти + Прозрачность/Поворот/местоположение)
  const divLen = ui("#ovDivLen");
  if (divLen) divLen.addEventListener("input", () => {
    const n = editOverlayNode(S.ovEl);
    if (!n || n.preset !== "divider") return;
    const dir = (n.params && n.params.dir) === "v" ? "v" : "h";
    applyOverlayField(dir === "v" ? "height" : "width", divLen.value);
  });
  const divThick = ui("#ovDivThick");
  if (divThick) divThick.addEventListener("input", () => {
    const el = currentOverlayEl();
    if (!el || !el.dataset) return;
    const n = editOverlayNode(el);
    if (!n || n.preset !== "divider") return;
    n.params = { ...(n.params || {}), thick: Math.max(1, Math.round(Number(divThick.value) || 2)) };
    refreshPresetEl(el.dataset.veOverlay, n);
  });
  const applyDivColor = (hex) => {
    const el = currentOverlayEl();
    if (!el || !el.dataset) return;
    const n = editOverlayNode(el);
    if (!n || n.preset !== "divider") return;
    n.style = { ...(n.style || {}), color: hex };
    refreshPresetEl(el.dataset.veOverlay, n);
    syncAutoOverlays();
    try { if (S.selected === el) paintOutline(el); } catch { /* ignore */ }
  };
  const divColor = ui("#ovDivColor");
  if (divColor) {
    const onColor = () => {
      const hexEl = ui("#ovDivColorHex");
      if (hexEl) hexEl.value = divColor.value;
      applyDivColor(divColor.value);
    };
    // Windows / Собственные средства выбора цвета некоторых браузеров срабатывают только change, не срабатывает input, свяжи их обоих
    divColor.addEventListener("input", onColor);
    divColor.addEventListener("change", onColor);
  }
  const divHex = ui("#ovDivColorHex");
  if (divHex) {
    const apply = () => {
      const raw = String(divHex.value).trim();
      const m6 = /^#?([0-9a-f]{6})$/i.exec(raw);
      const m3 = /^#?([0-9a-f]{3})$/i.exec(raw);
      if (!m6 && !m3) return;
      let c = "#" + (m6 ? m6[1] : m3[1]);
      if (c.length === 4) c = "#" + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
      if (ui("#ovDivColor")) ui("#ovDivColor").value = c;
      applyDivColor(c);
    };
    // Введите юридический hex Эффект вступает в силу в реальном времени, не нужно ждать расфокусировки
    divHex.addEventListener("input", () => {
      const raw = String(divHex.value).trim();
      if (/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) apply();
    });
    divHex.addEventListener("change", apply);
    divHex.addEventListener("blur", apply);
  }
}

["ovX:x", "ovY:y", "ovW:width", "ovH:height", "ovZ:z", "ovRotate:rotate"].forEach((pair) => {
  const [id, field] = pair.split(":");
  const inp = ui("#" + id);
  if (inp) inp.addEventListener("input", () => applyOverlayField(field, inp.value));
});
shadow.querySelectorAll("[data-ovrot]").forEach((b) => b.addEventListener("click", () => {
  const n = editOverlayNode(S.ovEl);
  if (!n) return;
  const cur = Number(n.rotate) || 0;
  const step = Number(b.dataset.ovrot);
  applyOverlayField("rotate", step === 0 ? 0 : cur + step);
}));
// Переключатель позиционирования: следовать за окружением (по умолчанию, фиксированное положение). + Затухание с соседними слоями)/ Прокручивать со страницей / Фиксировать на экране
shadow.querySelectorAll("[data-pin]").forEach((b) => b.addEventListener("click", () => {
  const el = currentOverlayEl();
  if (!el || !el.dataset || !el.dataset.veOverlay) return;
  const n = editOverlayNode(el);
  if (!n) return;
  const mode = ["auto", "page", "screen"].includes(b.dataset.pin) ? b.dataset.pin : "auto";
  if (overlayPin(n) === mode) return;
  const sy = window.scrollY || 0;
  // Сначала преобразуйте его в «текущее положение на экране», а затем сохраните в целевом режиме.
  const viewportTop = overlayPin(n) === "page" ? (Number(n.y) || 0) - sy : (Number(n.y) || 0);
  n.y = mode === "page" ? viewportTop + sy : viewportTop;
  n.pin = mode;
  if (mode === "auto") {
    try {
      const r = el.getBoundingClientRect();
      n.refKey = refKeyAt(r.left + Math.min(r.width / 2, 20), r.top + Math.min(r.height / 2, 10));
    } catch { /* ignore */ }
  }
  placeOverlayEl(el, n);
  if (mode !== "auto") el.style.opacity = "";
  if (overlayPresetOf(n)) refreshPresetEl(el.dataset.veOverlay, n);
  syncAutoOverlays();
  fillOverlayPanel(el);
  updateDirty();
  toast(mode === "auto"
    ? "Установите значение «Следовать за окружением»: положение фиксировано и исчезает вместе с соседними слоями./двигаться"
    : mode === "page"
      ? "было установлено «Прокручивать со страницей«: появляется только во вставленном абзаце."
      : "было установлено «Фиксировать на экране»: будет отображаться на каждом экране", 2400);
}));

{
  const ovText = ui("#ovText");
  if (ovText) {
    ovText.addEventListener("input", () => {
      const n = editOverlayNode(S.ovEl);
      if (!n) return;
      n.attrs = { ...(n.attrs || {}), text: ovText.value };
      if (S.ovEl) S.ovEl.textContent = ovText.value;
      updateDirty();
    });
  }
  const ovSvg = ui("#ovSvg");
  if (ovSvg) {
    ovSvg.addEventListener("input", () => {
      const n = editOverlayNode(S.ovEl);
      if (!n) return;
      n.attrs = { ...(n.attrs || {}), html: ovSvg.value };
      if (S.ovEl) S.ovEl.innerHTML = ovSvg.value;
      updateDirty();
    });
  }
}

async function overlayReplaceImage() {
  const el = currentOverlayEl();
  const info = overlayEntry(el);
  if (!el || !info) return;
  const file = await filePicker("image/*");
  if (!file) return;
  try {
    const url = await upload(file);
    const n = info.node;
    n.tag = "img";
    n.attrs = { src: url };
    // Перерисовать узел
    const fresh = renderOverlay(info.key, n);
    fresh.dataset.sel = "1";
    try { el.remove(); } catch { /* ignore */ }
    S.ovEl = fresh;
    updateDirty();
    toast("Заменено на новое изображение");
  } catch (err) { toast("Не удалось изменить изображение:" + err.message, 4000); }
}

function overlayDelete() {
  const el = currentOverlayEl();
  if (!el) return;
  select(el);
  deleteElement();
}

/** Берем первый абзац «видимый текстовый лист« в элементе (при редактировании текста в панели меняется только этот абзац, а остальной текст в контейнере не трогается) */
function primaryTextLeaf(el) {
  if (!el) return null;
  if (isTextEl(el)) return el;
  const vis = visibleTextNodes(el);
  for (const node of vis) {
    const leaf = node.parentElement;
    if (!leaf) continue;
    if (!isTextEl(leaf)) continue;
    // дословно/Пословная анимация: «Одно слово»/«Слово» преобразуется в целое предложение, чтобы избежать необходимости редактировать только одно слово.
    if ((leaf.textContent || "").trim().length <= 2) {
      const block = findTextBlock(leaf);
      if (block && block !== leaf) return block;
    }
    return leaf;
  }
  // Итог: первый видимый элемент с прямым текстом
  const walk = (node) => {
    for (const child of [...node.children]) {
      if (!effectiveVisible(child)) continue;
      const hasText = [...child.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
      if (hasText && child.childElementCount === 0) return child;
      const deeper = walk(child);
      if (deeper) return deeper;
    }
    return null;
  };
  return walk(el);
}

/** Коллекция «текстовых полей» в контейнере: каждый абзац=Целый блок предложений (удален по элементам блока) */
const __veTextNodeKeys = new WeakMap();
let __veTextNodeSeq = 0;

/**
 * Собираем «текстовые поля» в контейнер:
 *  - Общие элементы листа → Группировать по целым частям предложения
 *  - Смешанное содержимое (внешнее span Есть как прямой текст, так и подэлементы, такие как зеленые индексы)→ Разделите текст на отдельные абзацы
 * Возврат [{ el, text, leaves, textNodes }]
 */
function textRunsIn(el) {
  if (!el) return [];
  if (isTextEl(el)) return [{ el, text: textOf(el), leaves: [el], textNodes: [] }];
  const map = new Map();
  const push = (key, base) => {
    if (!map.has(key)) map.set(key, { el: base.el, text: "", leaves: [], textNodes: [] });
    return map.get(key);
  };
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const raw = node.nodeValue || "";
    if (raw.trim()) {
      const parent = node.parentElement;
      if (parent) {
        const directMixed = [...parent.childNodes].some((n) => n.nodeType === 1) &&
          [...parent.childNodes].some((n) => n.nodeType === 3 && (n.nodeValue || "").trim());
        if (directMixed) {
          // Прямой текст в смешанном контенте: один абзац, при написании меняйте именно этот текстовый узел.
          let k = __veTextNodeKeys.get(node);
          if (!k) { k = "tn" + (++__veTextNodeSeq); __veTextNodeKeys.set(node, k); }
          const run = push("t:" + k, { el: parent });
          run.textNodes.push(node);
          run.text += raw;
        } else if (isTextEl(parent)) {
          const block = findTextBlock(parent) || parent;
          let k = __veTextNodeKeys.get(block);
          if (!k) { k = "blk" + (++__veTextNodeSeq); __veTextNodeKeys.set(block, k); }
          const run = push("b:" + k, { el: block });
          if (!run.leaves.includes(parent)) run.leaves.push(parent);
          run.text += raw;
        }
      }
    }
    node = walker.nextNode();
  }
  const runs = [];
  for (const run of map.values()) {
    const text = String(run.text || "").replace(/\s+/g, " ").trim();
    if (text) runs.push({ el: run.el, text, leaves: run.leaves, textNodes: run.textNodes });
  }
  if (!runs.length) {
    const text = (canonicalBlockText(el) || el.textContent || "").replace(/\s+/g, " ").trim();
    if (text) runs.push({ el, text, leaves: [], textNodes: [] });
  }
  return runs;
}

/** Пишите текст только в этот абзац leaves(Дословно/Пословная структура сохраняется и не конфликтует с другим текстом в том же контейнере (например, с субтитрами кнопок). */
function writeRunText(run, value) {
  const text = String(value ?? "");
  if (!run) return false;
  // ① Узлы прямого текста в смешанном контенте: точная обратная запись
  const tns = (run.textNodes || []).filter((n) => n && n.isConnected !== false);
  if (tns.length) {
    tns[0].nodeValue = text;
    for (let i = 1; i < tns.length; i += 1) tns[i].nodeValue = "";
    return true;
  }
  // ② Обычный текст уходит: по слову/задание по словам
  const alive = (run.leaves || []).filter((el) => el && el.isConnected);
  if (!alive.length) return false;
  if (alive.length === 1) { writeText(alive[0], text); return true; }
  const lens = alive.map((el) => (el.textContent || "").trim().length).filter((n) => n > 0);
  const avg = lens.reduce((a, b) => a + b, 0) / Math.max(1, lens.length);
  const charMode = avg <= 2;
  const tokens = charMode ? [...text] : text.split(/(\s+)/).filter((s) => s.length);
  let ti = 0;
  for (const leaf of alive) {
    let tk = "";
    if (ti < tokens.length) {
      tk = tokens[ti];
      ti += 1;
      if (!charMode && ti < tokens.length && /^\s+$/.test(tokens[ti])) { tk += tokens[ti]; ti += 1; }
    }
    leaf.textContent = tk;
  }
  if (ti < tokens.length) alive[alive.length - 1].textContent += tokens.slice(ti).join("");
  return true;
}

/** Отправьте черновой текст (кнопка «Сохранить» / Входите) */
function commitTextDraft() {
  if (!S.draftDirty) { toast("Текстовые изменения не сохраняются."); return; }
  const el = S.selected;
  if (!el) return;
  const v = ui("#tContent").value;
  const key = elementKey(el);
  ensureSnapshot(el);
  ensureOrig(el);
  const orig = S.appliedText || "";
  if (S.blockKey && key === S.blockKey && S.blockEl) {
    writeBlockText(S.blockEl, v);
    mutate(key, (e) => { e.blockText = v; });
  } else if (isTextEl(el)) {
    writeText(el, v);
    mutate(key, (e) => { e.text = v; if (e.__orig === undefined) e.__orig = orig; });
  } else if (S.textRun && (S.textRun.leaves || []).some((lf) => lf && lf.isConnected && el.contains(lf)) || (S.textRun.textNodes || []).some((nd) => nd && nd.parentElement && el.contains(nd.parentElement))) {
    // Напишите «этот абзац» точно leaves», вы случайно не поменяете кнопку в том же контейнере/Текст субтитров
    const okWrite = writeRunText(S.textRun, v);
    if (okWrite) {
      const leafKey = elementKey(S.textRun.leaves[0]) || key;
      mutate(leafKey, (e) => { e.text = v; if (e.__orig === undefined) e.__orig = orig; });
    }
  } else if (S.textLeaf && el.contains(S.textLeaf)) {
    // В контейнере выбрано «Основное текстовое поле»: измените только этот абзац.
    const leaf = S.textLeaf;
    const leafKey = elementKey(leaf);
    ensureSnapshot(leaf);
    ensureOrig(leaf);
    if (isTextEl(leaf)) {
      writeText(leaf, v);
      mutate(leafKey, (e) => { e.text = v; if (e.__orig === undefined) e.__orig = orig; });
    } else {
      writeBlockText(leaf, v);
      mutate(leafKey, (e) => { e.blockText = v; });
    }
  } else if (el.textContent && el.textContent.trim().length > 0) {
    // Итог: засыпка всего раздела
    writeBlockText(el, v);
    mutate(key, (e) => { e.blockText = v; });
  } else {
    toast("Этот элемент не имеет редактируемого текста");
    return;
  }
  S.appliedText = v;
  S.draftDirty = false;
  toast("Текст былПрименить к странице(Нажмите «Сохранить» выше, чтобы записать исходный код обратно)");
}

function cancelTextDraft() {
  if (!S.draftDirty) { toast("Нет изменений, которые можно было бы отменить."); return; }
  ui("#tContent").value = S.appliedText || "";
  S.draftDirty = false;
  toast("Это изменение текста было отменено");
}

/** Сбросить этот элемент: очистить перезапись + Используйте тот, который был до первого изменения DOM Восстановление моментального снимка, вступает в силу немедленно */
function resetElement() {
  const el = S.selected;
  if (!el) return;
  const key = elementKey(el);
  let fresh = el;
  const snapshot = S.snapshots && S.snapshots[key];
  if (snapshot) {
    try {
      const tpl = document.createElement("template");
      tpl.innerHTML = snapshot.trim();
      const node = tpl.content.firstElementChild;
      if (node && el.parentElement) {
        el.replaceWith(node);
        fresh = node;
      }
    } catch { /* Если восстановление снимка не удалось, только очистите и перезапишите */ }
  }
  // Примечание. Не используйте повторно. restoreOriginal(Он записывает orig.text может быть измененное значение);
  // DOM По снимку он восстановлен. Здесь вам нужно только очистить слой наложения, чтобы таблица стилей больше не вступила в силу.
  delete S.pending[key];
  if (S.overrides) delete S.overrides[key];
  if (S.snapshots) delete S.snapshots[key];
  if (S.orig) delete S.orig[key];
  refreshStylesheet();
  updateDirty();
  S.draftDirty = false;
  select(null);
  select(fresh);
  toast("ужеСбросить этот элемент(Вступает в силу немедленно; нажатие кнопки «Сохранить» выше приведет к обратной записи исходного кода)");
}

/** Удалить запись:Вставленный элементУдалить напрямую; элемент страницы всплывает для подтверждения (скрыть рекомендации) / Удалить в любом случае) */
function deleteElement() {
  const el = S.selected;
  if (!el) return;
  if (el.__veOverlayId) {
    const key = el.dataset.veOverlay;
    try { el.remove(); } catch { /* ignore */ }
    if (key) {
      delete S.pending[key];
      if (S.overrides[key]) S.removedKeys.add(key);
    }
    S.ovEl = null;
    { const ov = ui("#ovPanel"); if (ov) ov.hidden = true; }
    updateDirty();
    toast("УдаленоВставленный элемент");
    select(null);
    return;
  }
  S.delEl = el;
  ui("#delModal").hidden = false;
}

/** Скрытые элементы (рекомендуется) */
function hideSelectedElement(el) {
  const target = el || S.selected;
  if (!target) return;
  const key = elementKey(target);
  mutate(key, (e) => { e.hidden = true; delete e.removed; });
  refreshStylesheet();
  updateQuickState();
  toast("Скрыто: нажмите «👁 дисплей« или «Сбросить этот элемент«Возвратный,Ctrl+Z Также можно отозвать", 4000);
}

/** Истинное удаление: скрыто + ударить removed Отметить (она все равно будет удалена после сохранения и ее можно будет сбросить)/Ctrl+Z восстановление) */
function reallyDeleteElement(el) {
  const target = el || S.selected;
  if (!target) return;
  const key = elementKey(target);
  mutate(key, (e) => { e.hidden = true; e.removed = true; });
  refreshStylesheet();
  updateQuickState();
  toast("Удалено (хотите восстановить: нажмите «Сбросить этот элемент», или нажмите Ctrl+Z отозван)", 4800);
}

/** Введите эластичный слой на панели (Electron из prompt() Нет в наличии, надо красить самостоятельно) */
function askText({ title = "Ввод", placeholder = "", value = "" } = {}) {
  return new Promise((resolve) => {
    const modal = ui("#askModal");
    ui("#askTitle").textContent = title;
    const input = ui("#askInput");
    input.value = value;
    input.placeholder = placeholder;
    modal.hidden = false;
    input.focus();
    S.askResolve = resolve;
  });
}

function closeAsk(value) {
  const modal = ui("#askModal");
  if (modal) modal.hidden = true;
  const resolve = S.askResolve;
  S.askResolve = null;
  if (resolve) resolve(value);
}

async function insertText() {
  const text = await askText({ title: "вставить текст", placeholder: "Войдите вВставленный текст", value: "новый текст" });
  if (!text) return;
  addOverlayNode("text", { text: text.trim() });
}

async function insertSvg() {
  const code = await askText({ title: "Вставить SVG", placeholder: "Вставить <svg> Исходный код" });
  if (!code) return;
  if (!/^\s*<svg[\s>]/i.test(code.trim())) { toast("Это не похоже на SVG Исходный код"); return; }
  addOverlayNode("svg", { html: code.trim() });
}

/** Открыть текущую страницу в новом окне. Боковая панель представляет собой встроенный вид хоста и не может быть увеличена, но ее можно открыть в новом окне. F11 Полноэкранный режим, редактирование также происходит в режиме реального времени. */
/** Окно чистого просмотра: Откройте отдельное чистое окно,URL принести ve_pure=1;обновить/Запись экрана остается в режиме предварительного просмотра (без интерфейса редактора) */
function openPureWindow() {
  try {
    const url = new URL(location.href);
    ["ve", "ve_embed", "ve_win", "ve_preview", "ve_pure"].forEach((k) => url.searchParams.delete(k));
    url.searchParams.set("ve_pure", "1");
    url.hash = "";
    const win = window.open(url.toString(), "_blank", "popup=1,width=1700,height=1000,menubar=no,toolbar=no,location=no,status=no");
    if (!win) {
      enterPurePreview();
      toast("Браузер перехватил новое окно и ввел чистый предварительный просмотр в текущем окне; разрешите всплывающее окно и повторите попытку использовать независимое окно.", 6500);
    }
  } catch (err) {
    enterPurePreview();
  }
}

function openInNewWindow() {
  try {
    const url = new URL(location.href);
    // Новые окна не должны наследоваться“Встроенный режим”параметры, иначе панель инструментов все равно будет скрыта.
    url.searchParams.delete("ve");
    url.searchParams.delete("ve_embed");
    url.searchParams.set("ve_win", "1");
    const win = window.open(url.toString(), "_blank");
    if (!win) toast("Браузер заблокировал новое окно: разрешите всплывающее окно и повторите попытку или откройте его вручную. " + url.toString(), 6500);
  } catch (err) {
    toast("Не удалось открыть новое окно:" + (err && err.message ? err.message : err), 4000);
  }
}

/** Открыть страницу в версии для ПК или телефона (портрет/альбом -> срабатывают нужные media queries) */
function openDeviceWindow(device) {
  try {
    const url = new URL(location.href);
    url.searchParams.delete("ve");
    url.searchParams.delete("ve_embed");
    url.searchParams.delete("ve_pure");
    url.searchParams.set("ve_win", "1");
    let win;
    if (device === "phone") {
      const w = 430;
      const h = 900;
      const scr = window.screen || {};
      const sw = scr.availWidth || scr.width || 1280;
      const sh = scr.availHeight || scr.height || 800;
      const sx = typeof scr.availLeft === "number" ? scr.availLeft : 0;
      const sy = typeof scr.availTop === "number" ? scr.availTop : 0;
      const left = Math.round(sx + Math.max(0, (sw - w) / 2));
      const top = Math.round(sy + Math.max(0, (sh - h) / 2));
      win = window.open(url.toString(), "ve-phone-window",
        `popup=1,width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes,menubar=no,toolbar=no,location=no,status=no`);
      if (win) {
        try { win.resizeTo(w, h); win.moveTo(left, top); win.focus(); } catch (e) { /* ignore */ }
      }
    } else {
      win = window.open(url.toString(), "_blank");
      if (win) { try { win.focus(); } catch (e) { /* ignore */ } }
    }
    if (!win) toast("Браузер заблокировал окно: разрешите всплывающие окна и повторите попытку.", 5000);
  } catch (err) {
    toast("Не удалось открыть окно: " + (err && err.message ? err.message : err), 4000);
  }
}

function fillPanel(el, key) {
  const entry = entryOf(key) || {};
  const textish = Boolean(el.textContent && el.textContent.trim().length > 0 && !["SCRIPT", "STYLE", "INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
  const canText = isTextEl(el) || textish;
  // Примечание. Не вводите здесь автоматически режим «весь абзац», иначе текст будет объединен как целый блок;
  // Панель отдает приоритет редактированию «основного текстового поля» (primaryTextLeaf), пользователь нажимает «Весь текст», когда требуется целый блок.
  const blockEntry = entryOf(elementKey(el)) || {};
  const inBlock = S.blockKey && elementKey(el) === S.blockKey;
  let txt = "";
  let textHint = "";
  if (isTextEl(el)) {
    txt = textOf(el).slice(0, 4000);
  } else if (typeof blockEntry.blockText === "string") {
    txt = blockEntry.blockText;
  } else if (inBlock) {
    txt = canonicalBlockText(el).slice(0, 4000);
  } else if (textish) {
    const runs = textRunsIn(el);
    S.textRuns = runs;
    if (runs.length) {
      // По умолчанию выбирается «самый длинный абзац», чтобы не нажимать кнопку/Мелкий текст на угловых маркерах (например, зеленый 24 times)
      let best = 0;
      const weight = (run) => {
        let w = run.text.length;
        try { if (run.el.closest && run.el.closest("button,[role='button']")) w -= 200; } catch { /* ignore */ }
        return w;
      };
      for (let i = 1; i < runs.length; i += 1) if (weight(runs[i]) > weight(runs[best])) best = i;
      S.textRunIndex = best;
      const run = runs[best];
      S.textLeaf = run.el;
      S.textRun = run;
      txt = String(run.text || "").slice(0, 4000);
      textHint = runs.length > 1
        ? "Этот контейнер содержит " + runs.length + " Абзац текста редактируется. " + (best + 1) + " Абзац (переключитесь с помощью «Текстового поля» выше)"
        : "Редактируем этот короткий абзац (" + run.el.tagName.toLowerCase() + "): Если вы хотите изменить весь блок, нажмите «Весь текст» вверху.";
    } else {
      S.textLeaf = null;
      S.textRuns = [];
      txt = canonicalBlockText(el).slice(0, 4000);
      textHint = "Текст всего контейнера (комбинированное отображение)";
    }
  }
  const isCanvas = el.tagName === "CANVAS";
  const isImg = el.tagName === "IMG" || el.tagName === "VIDEO";
  const isSvg = el.tagName.toLowerCase() === "svg";

  // Текст
  ui("#tContent").value = txt;
  S.appliedText = txt;
  S.draftDirty = false;
  if (ui("#tTextHint")) { ui("#tTextHint").textContent = textHint; ui("#tTextHint").hidden = !textHint; }
  {
    const runRow = ui("#tRunRow");
    const runSel = ui("#tRunSelect");
    const runs = S.textRuns || [];
    if (runRow && runSel) {
      runRow.hidden = runs.length <= 1;
      runSel.innerHTML = runs.map((r, i) => '<option value="' + i + '">Нет.' + (i + 1) + 'Раздел:' + String(r.text).slice(0, 22).replace(/</g, "&lt;") + (String(r.text).length > 22 ? "…" : "") + '</option>').join("");
      runSel.value = String(S.textRunIndex || 0);
    }
  }
  const inBlockMode = S.blockKey && elementKey(el) === S.blockKey;
  // никогда disable: disabled из textarea приведет к двойному щелчку/Ctrl+A/Перетащите, чтобы выбрать/Shift Никто из них не отвечает (т."Не могу выбрать китайские иероглифы"виновник)
  ui("#tContent").disabled = false;
  ui("#tContent").readOnly = false;
  ui("#tContent").placeholder = canText ? "" : "Этот элемент не имеет редактируемого текста (изображение / SVG / холст и др.)";
  ui("#tSize").value = Math.round(px(cs(el, "font-size"), 16));
  ui("#tWeight").innerHTML = WEIGHTS.map((w) => `<option value="${w}">${w}</option>`).join("");
  ui("#tWeight").value = String(clamp(Math.round(Number(cs(el, "font-weight")) / 100) * 100 || 400, 300, 900));
  ui("#tLine").value = numOrEmpty(cs(el, "line-height"));
  ui("#tSpacing").value = numOrEmpty(cs(el, "letter-spacing"));
  const color = rgbToHex(cs(el, "color"));
  // Когда градиент действует, монохромный элемент управления отображает цвет первого узла градиента, поэтому панель не всегда «прозрачна». #000000
  const startGrad = gradOf(key);
  const solidColor = startGrad && startGrad.stops.length ? startGrad.stops[0].color : color;
  ui("#tColor").value = solidColor;
  ui("#tColorHex").value = solidColor;
  fillGradUI("t", el, Boolean(canText) && !svgIn(el));
  {
    const fam = cs(el, "font-family") || "";
    const sel = ui("#tFamily");
    const opt = [...sel.options].find((o) => o.value && fam.replace(/["']/g, "").includes(o.value.split(",")[0].replace(/["']/g, "").trim()));
    sel.value = opt ? opt.value : (entry.style?.["font-family"] || "");
  }
  const align = cs(el, "text-align");
  shadow.querySelectorAll("#tAlign button").forEach((b) => { b.dataset.on = b.dataset.align === align ? "1" : "0"; });

  // Ссылка для перехода (a / area)
  const linkEl = el.closest ? el.closest("a[href]") : null;
  S.linkEl = linkEl || null;
  const linkRow = ui("#linkRow");
  if (linkRow) linkRow.hidden = !linkEl;
  if (linkEl) ui("#tHref").value = linkEl.getAttribute("href") || "";

  // Изображение / SVG значок
  const entryForKey = entryOf(key) || {};
  ui("#iSrc").value = isImg ? el.getAttribute("src") || "" : (isSvg ? "(встроенный SVG, используйте кнопку ниже, чтобы изменить изображение или вставить его SVG)" : (entryForKey.image || ""));
  const svgEl = isSvg ? el : (el.querySelector ? el.querySelector("svg") : null);
  if (svgEl && ui("#iColor")) ui("#iColor").value = getComputedStyle(svgEl).color || "";
  // Страница изображения: отображать только те элементы управления, которые используются в соответствии с типом элемента.
  try {
    const tagName = el.tagName.toLowerCase();
    const ownSvg = tagName === "svg";
    const mediaTag = ["img", "svg", "canvas", "video"].includes(tagName);
    const isContainer = !mediaTag && (el.childElementCount > 0);
    const rowOf = (sel) => { const n = ui(sel); return n ? n.closest(".ve-row") : null; };
    const setHidden = (sel, hidden) => { const n = ui(sel); if (n) n.hidden = hidden; };
    const rowHidden = (sel, hidden) => { const r = rowOf(sel); if (r) r.hidden = hidden; };
    const colorRow = ui("#iColorModeRow");
    const bgBox = ui("#iBgBox");
    const gradBox = ui("#iGradBox");
    const solidRow = ui("#iColorRow");
    if (isContainer) {
      // Контейнер: укажите только «фон» (измените цвет фона), остальное скройте.
      fillGradUI("i", el, false);
      if (colorRow) colorRow.hidden = true;
      if (gradBox) gradBox.hidden = true;
      if (solidRow) solidRow.hidden = true;
      rowHidden("#iSrc", true); rowHidden("#iAlt", true); setHidden("#iFit", true);
      const btnR = shadow.querySelector('[data-act="replace-image"]'); if (btnR) btnR.hidden = true;
      const btnP = shadow.querySelector('[data-act="paste-svg"]'); if (btnP) btnP.hidden = true;
      const btnI = shadow.querySelector('[data-act="insert-image"]'); if (btnI) btnI.hidden = false;
      if (bgBox) { bgBox.hidden = false; fillBgUI(el); }
      if (ui("#iHint")) ui("#iHint").textContent = "Это контейнер (" + tagName + "): используйте «Фон» выше, чтобы изменить собственный цвет фона./Прозрачность/Матовое стекло. Чтобы изменить внутренний значок, дважды щелкните, чтобы войти в группу, а затем выберите svg. ";
    } else if (ownSvg) {
      fillGradUI("i", el, true);
      if (colorRow) colorRow.hidden = false;
      if (bgBox) bgBox.hidden = true;
      rowHidden("#iSrc", true); rowHidden("#iAlt", true); setHidden("#iFit", true);
      const btnR = shadow.querySelector('[data-act="replace-image"]'); if (btnR) btnR.hidden = true;
      const btnP = shadow.querySelector('[data-act="paste-svg"]'); if (btnP) btnP.hidden = false;
      if (ui("#iHint")) ui("#iHint").textContent = "встроенный SVG:Один цвет/Градиент действует на fill/stroke Выше; размер можно изменить на ширину и высоту.";
    } else if (tagName === "img") {
      fillGradUI("i", el, false);
      if (colorRow) colorRow.hidden = true;
      if (gradBox) gradBox.hidden = true;
      if (solidRow) solidRow.hidden = true;
      if (bgBox) bgBox.hidden = true;
      rowHidden("#iSrc", false); rowHidden("#iAlt", false); setHidden("#iFit", false);
      const btnR = shadow.querySelector('[data-act="replace-image"]'); if (btnR) btnR.hidden = false;
      const btnP = shadow.querySelector('[data-act="paste-svg"]'); if (btnP) btnP.hidden = true;
      if (ui("#iHint")) ui("#iHint").textContent = "";
    } else {
      fillGradUI("i", el, false);
      if (colorRow) colorRow.hidden = true;
      if (gradBox) gradBox.hidden = true;
      if (bgBox) bgBox.hidden = true;
      rowHidden("#iSrc", true); rowHidden("#iAlt", true); setHidden("#iFit", true);
      const btnR = shadow.querySelector('[data-act="replace-image"]'); if (btnR) btnR.hidden = true;
      const btnP = shadow.querySelector('[data-act="paste-svg"]'); if (btnP) btnP.hidden = true;
      if (ui("#iHint")) ui("#iHint").textContent = "Выбранное не является картинкой/холст/контейнер.";
    }
  } catch { /* ignore */ }
  ui("#iAlt").value = el.getAttribute("alt") || "";
  shadow.querySelectorAll("#iFit button").forEach((b) => { b.dataset.on = b.dataset.fit === (el.style.objectFit || cs(el, "object-fit")) ? "1" : "0"; });
  ui("#iHint").textContent = isCanvas
    ? "Это canvas: Изменение размера будет синхронизировано. width/height и триггер resize;Если страница зарегистрирована __VE_HOOKS__.resizeCanvas, three.js Это действительно подойдет."
    : (isSvg || svgEl)
      ? "встроенный SVG: вы можете напрямую изменить ширину, высоту и цвет заливки; «Градиент» внедрит градиент на страницу. defs, предварительный просмотр по-прежнему вступит в силу после сохранения и повторного открытия (значок обводки автоматически активируется stroke выше)."
      : isImg ? "" : "Выбранное не является картинкой/холст. Вы можете выбрать сначала <img>или используйте «Вставить новое изображение».";
  ui("#iHint").textContent = ui("#iHint").textContent || "";

  // Размеры
  const r = rectOf(el);
  const w = Math.round(px(el.style.width) ?? r.width);
  const h = Math.round(px(el.style.height) ?? r.height);
  aspectRatio = h ? w / h : 1;
  ui("#sW").value = w;
  ui("#sH").value = h;
  ui("#sX").value = Math.round(entry.box?.x || 0);
  ui("#sY").value = Math.round(entry.box?.y || 0);
  ui("#sZ").value = cs(el, "z-index") === "auto" ? 0 : Number(cs(el, "z-index")) || 0;
  { const lb = ui("#lockBtn"); if (lb) { lb.dataset.on = lockAspect ? "1" : "0"; lb.textContent = lockAspect ? "🔒" : "🔗"; } }
  ui("#sizeHint").textContent = isCanvas
    ? (S.hooks || window.__VE_HOOKS__)
      ? "Обнаружено resizeCanvas Приспособление: перетаскивание размеров будет правильно соответствовать рендерингу."
      : "Перехватчик не обнаружен: в настоящее время только изменено CSS размер и триггер resize, при необходимости зарегистрируйтесь на странице __VE_HOOKS__.resizeCanvas. "
    : isTextEl(el) ? "Рекомендуется использовать равные пропорции для текстовых элементов. + Автоматическая высота." : "";

  // Внешний вид: Инсульт / Матовое стекло / Проекция (обнаружение существующих атрибутов; в противном случае переключатель по умолчанию выключен)
  try {
    const cs2 = getComputedStyle(el);
    let bw = parseFloat(cs2.borderTopWidth) || 0;
    let bc = cs2.borderTopColor || "";
    // Текст: для штрихов -webkit-text-stroke
    if (isTextTarget(el)) {
      const tw = parseFloat(cs2.webkitTextStrokeWidth) || 0;
      if (tw > 0) { bw = tw; bc = cs2.webkitTextStrokeColor || bc; }
    }
    // SVG: Инсульт возникает от stroke(Может быть, в подпункте path (вверх)
    try {
      const isSvgEl = el.tagName && el.tagName.toLowerCase() === "svg";
      const svgRoot = isSvgEl ? el : (el.ownerSVGElement || null);
      if (svgRoot) {
        const pathEl = svgRoot.querySelector ? svgRoot.querySelector("path, line, circle, rect, polyline") : null;
        const st = pathEl ? getComputedStyle(pathEl) : getComputedStyle(svgRoot);
        const sw = parseFloat(st.strokeWidth) || 0;
        const sc = st.stroke && st.stroke !== "none" ? st.stroke : "";
        if (sw > 0 && sc) { bw = sw; bc = sc; }
      }
    } catch { /* ignore */ }
    const shRaw = isTextTarget(el) ? (cs2.textShadow || "") : (cs2.boxShadow || "");
    if (!bw && /inset/.test(shRaw) && /rgba?\(/.test(shRaw)) {
      const cm = shRaw.match(/rgba?\([^)]+\)/);
      if (cm) { bw = 1; bc = cm[0]; }
    }
    const hexOf = (v) => {
      const m = String(v || "").match(/rgba?\(([^)]+)\)/);
      if (!m) return "#ffffff";
      const p = m[1].split(",").map((x) => parseFloat(x.trim()));
      return "#" + [p[0], p[1], p[2]].map((n) => Math.round(n || 0).toString(16).padStart(2, "0")).join("");
    };
    if (ui("#aBorderColor")) ui("#aBorderColor").value = hexOf(bc);
    if (ui("#aBorderWidth")) ui("#aBorderWidth").value = bw ? Math.round(bw) : "";
    if (ui("#aBorderOn")) ui("#aBorderOn").checked = bw > 0;
    const bf = cs2.backdropFilter || cs2.webkitBackdropFilter || "";
    const bm = bf.match(/blur\(([\d.]+)px\)/);
    const blurN = bm ? Math.round(parseFloat(bm[1])) : 0;
    if (ui("#aBackBlur")) ui("#aBackBlur").value = blurN;
    if (ui("#aBackBlurNum")) ui("#aBackBlurNum").value = blurN;
    if (ui("#aBlurOn")) ui("#aBlurOn").checked = blurN > 0;
    const sh = isTextTarget(el) ? (cs2.textShadow || "") : (cs2.boxShadow || "");
    const shNums = sh && sh !== "none" ? (sh.match(/-?\d+(?:\.\d+)?px/g) || []).map((x) => parseFloat(x)) : [];
    if (ui("#aShadowY")) ui("#aShadowY").value = shNums.length ? shNums[0] : "";
    if (ui("#aShadowBlur")) ui("#aShadowBlur").value = shNums.length > 1 ? shNums[1] : "";
    const am = sh && sh !== "none" ? sh.match(/rgba?\([^)]*,\s*([\d.]+)\s*\)/) : null;
    if (ui("#aShadowAlpha")) ui("#aShadowAlpha").value = am ? am[1] : "";
    if (ui("#aShadowOn")) ui("#aShadowOn").checked = Boolean(sh && sh !== "none");
    // Текстовые эффекты (независимо от обводок контейнера)/проекция)
    try {
      const textLike = (() => {
        if (!el || el.nodeType !== 1) return false;
        const tag = String(el.tagName || "").toUpperCase();
        if (["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME"].includes(tag)) return false;
        return el.childElementCount === 0 && String(el.textContent || "").trim().length > 0;
      })();
      if (textLike) {
        const tw = parseFloat(cs2.webkitTextStrokeWidth) || 0;
        if (ui("#tStrokeOn")) ui("#tStrokeOn").checked = tw > 0;
        if (ui("#tStrokeWidth")) ui("#tStrokeWidth").value = tw ? Math.round(tw) : "";
        if (ui("#tStrokeColor")) ui("#tStrokeColor").value = hexOf(cs2.webkitTextStrokeColor || bc);
        const ts = cs2.textShadow || "";
        const tn = ts && ts !== "none" ? (ts.match(/-?\d+(?:\.\d+)?px/g) || []).map((x) => parseFloat(x)) : [];
        if (ui("#tShadowOn")) ui("#tShadowOn").checked = Boolean(tn.length);
        if (ui("#tShadowY")) ui("#tShadowY").value = tn.length ? tn[0] : "";
        if (ui("#tShadowBlur")) ui("#tShadowBlur").value = tn.length > 1 ? tn[1] : "";
        const tam = ts && ts !== "none" ? ts.match(/rgba?\([^)]*,\s*([\d.]+)\s*\)/) : null;
        if (ui("#tShadowAlpha")) ui("#tShadowAlpha").value = tam ? tam[1] : "";
        const tbf = (cs2.backdropFilter || "").match(/blur\(([\d.]+)px\)/);
        if (ui("#tGlassOn")) ui("#tGlassOn").checked = Boolean(tbf);
        if (ui("#tGlassBlur")) ui("#tGlassBlur").value = tbf ? Math.round(parseFloat(tbf[1])) : "";
        if (ui("#tGlassBlurNum")) ui("#tGlassBlurNum").value = tbf ? Math.round(parseFloat(tbf[1])) : "";
      }
    } catch { /* ignore */ }
    const op = Number(cs2.opacity);
    const opVal = Number.isFinite(op) ? op : 1;
    if (ui("#aOpacity")) ui("#aOpacity").value = String(opVal);
    if (ui("#aOpacityNum")) ui("#aOpacityNum").value = String(opVal);
  } catch { /* ignore */ }
  // Доступные состояния переключателей внешнего вида
  try {
    const setEn = (on, sels) => { for (const s of sels) { const n = ui(s); if (n) n.disabled = !on; } };
    setEn(Boolean(ui("#aBorderOn") && ui("#aBorderOn").checked), ["#aBorderColor", "#aBorderWidth"]);
    setEn(Boolean(ui("#aBlurOn") && ui("#aBlurOn").checked), ["#aBackBlur", "#aBackBlurNum"]);
    setEn(Boolean(ui("#aShadowOn") && ui("#aShadowOn").checked), ["#aShadowY", "#aShadowBlur", "#aShadowAlpha"]);
  } catch { /* ignore */ }
  // Макет
  fillQuad(["bMarginT", "bMarginR", "bMarginB", "bMarginL"], ["margin-top", "margin-right", "margin-bottom", "margin-left"], el);
  fillQuad(["bPaddingT", "bPaddingR", "bPaddingB", "bPaddingL"], ["padding-top", "padding-right", "padding-bottom", "padding-left"], el);
  fillQuad(["bRadiusTL", "bRadiusTR", "bRadiusBR", "bRadiusBL"], ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"], el);
  ui("#bMarginLock").dataset.on = S.lockMargin ? "1" : "0";
  ui("#bPaddingLock").dataset.on = S.lockPadding ? "1" : "0";
  ui("#bRadiusLock").dataset.on = S.lockRadius ? "1" : "0";
  ui("#bOpacity").value = entry.style?.["opacity"] || cs(el, "opacity");
  ui("#bDisplay").value = entry.style?.["display"] || "";
  {
    const rot = parseFloat(entry.style?.["rotate"]);
    ui("#bRotate").value = Number.isFinite(rot) && rot !== 0 ? String(rot) : "";
  }
  ui("#bTransform").value = entry.style?.["transform"] || (cs(el, "transform") === "none" ? "" : cs(el, "transform"));
  { const hb = ui("#hideBtn"); if (hb) hb.textContent = entry.hidden ? "Показать" : "Скрыть этот элемент"; }
}

function cssShorthand(el, prop) {
  const parts = ["top", "right", "bottom", "left"].map((s) => cs(el, `${prop}-${s}`));
  return parts.join(" ");
}

function rgbToHex(rgb) {
  const m = String(rgb).match(/(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (!m) return "#111111";
  return "#" + [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, "0")).join("");
}

/* ────────────────────────────── градиент (текст / SVG) ──────────────────────────────
 * В оверлейном слое записывается только один `--ve-grad` Описание (несколько узлов, см. формат core.mjs из parseGradSpec).
 * Взаимодействие с панелью: монохромный / Градиентное переключение → Полоса градиента (точки на обоих концах, добавление узлов посередине, перетаскивание для регулировки положения)
 *           → Выбранный узел: цвет + Прозрачность → угловой диск + Числа.
 * · Текст:styleToCss расширяться в background-image + background-clip:text
 * · SVG : styleToCss расширяться в fill/stroke:url(#veGrad-xxx), соответствующий <linearGradient>
 *         отсюда syncSvgGrads() Внедрить документ; сохранить/Нажмите слой перезаписи, чтобы восстановить его при повторном открытии предварительного просмотра.
 */

const GRAD_DEFS_SVG_ID = "__ve_svg_grad_defs";

/** поместить в документ <linearGradient> сокрытия <svg>, возвращает свое <defs> */
function gradDefs() {
  let svg = document.getElementById(GRAD_DEFS_SVG_ID);
  if (svg && svg.isConnected && svg.firstElementChild) return svg.firstElementChild;
  svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("id", GRAD_DEFS_SVG_ID);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.style.cssText = "position:absolute;left:-9999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none";
  const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
  svg.appendChild(defs);
  document.documentElement.appendChild(svg);
  return defs;
}

/** Поставь все«SVG Градиент «Цели» синхронизируется с градиентом в документе. <linearGradient> */
function syncSvgGrads(entries) {
  try {
    const wanted = new Map();
    for (const [key, entry] of Object.entries(entries || {})) {
      const g = parseGradSpec(entry && entry.style && entry.style["--ve-grad"]);
      if (!g || g.target === "text") continue;
      wanted.set(gradId(key), g);
    }
    if (!wanted.size && !document.getElementById(GRAD_DEFS_SVG_ID)) return;
    const defs = gradDefs();
    for (const node of [...defs.children]) if (!wanted.has(node.id)) node.remove();
    for (const [id, g] of wanted) {
      let node = defs.querySelector(`#${id}`);
      if (!node) {
        node = document.createElementNS("http://www.w3.org/2000/svg", "linearGradient");
        node.setAttribute("id", id);
        node.setAttribute("gradientUnits", "objectBoundingBox");
        defs.appendChild(node);
      }
      const v = gradVector(g.angle);
      node.setAttribute("x1", String(v.x1));
      node.setAttribute("y1", String(v.y1));
      node.setAttribute("x2", String(v.x2));
      node.setAttribute("y2", String(v.y2));
      node.textContent = "";
      for (const s of gradStops(g)) {
        const stop = document.createElementNS("http://www.w3.org/2000/svg", "stop");
        stop.setAttribute("offset", `${round(s.offset * 100, 2)}%`);
        stop.setAttribute("stop-color", s.color);
        stop.setAttribute("stop-opacity", String(s.alpha));
        node.appendChild(stop);
      }
    }
  } catch (e) { console.warn("[ve] Синхронизация градиента не удалась", e); }
}

/** Для редактирования градиента key:Для вставки компонентов overlay:xxx, используйте селекторы для обычных элементов key */
function gradKeyOf(el) {
  if (el && el.dataset && el.dataset.veOverlay) return el.dataset.veOverlay;
  return elementKey(el);
}

function gradOf(key) {
  const entry = entryOf(key) || {};
  if (entry.__overlay) {
    const p = entry.__overlay.params || {};
    return p.fill === "grad" && p.grad ? parseGradSpec(p.grad) : null;
  }
  return parseGradSpec(entry.style && entry.style["--ve-grad"]);
}

/** Является ли выбранный элемент (или содержит)SVG —— Определяет, применяется ли градиент к тексту или fill/stroke */
function svgIn(el) {
  if (!el) return null;
  if (el.tagName && el.tagName.toLowerCase() === "svg") return el;
  return el.querySelector ? el.querySelector("svg") : null;
}

/** SVG Должен быть покрашен fill Тем не менее stroke(Значок обводки использует stroke, заполните значок fill, просто используйте оба both) */
function svgGradTarget(el) {
  const svg = svgIn(el);
  if (!svg) return "fill";
  let fill = false;
  let stroke = false;
  for (const node of [svg, ...svg.querySelectorAll("*")]) {
    try {
      const c = getComputedStyle(node);
      if (c.fill && c.fill !== "none" && c.fill !== "rgba(0, 0, 0, 0)") fill = true;
      if (c.stroke && c.stroke !== "none" && c.stroke !== "rgba(0, 0, 0, 0)" && parseFloat(c.strokeWidth) > 0) stroke = true;
      if (fill && stroke) break;
    } catch { /* ignore */ }
  }
  if (fill && stroke) return "both";
  return stroke ? "stroke" : "fill";
}

function hexRgbOf(hex) {
  let h = String(hex || "").replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clearTextGradProps(e) {
  if (!e || !e.style) return;
  for (const p of ["background-image", "background-clip", "-webkit-background-clip", "-webkit-text-fill-color"]) delete e.style[p];
  if (e.style.color === "transparent") delete e.style.color;
}

/** Удалите градиент (текст также восстановит прозрачный цвет текста) */
function removeGrad(key, el) {
  const entry = entryOf(key) || {};
  if (entry.__overlay) {
    const n = el ? editOverlayNode(el) : null;
    if (n) { n.params = { ...(n.params || {}), fill: "solid" }; refreshPresetEl(key, n); }
    return;
  }
  const isSvg = Boolean(svgIn(el));
  mutate(key, (e) => {
    if (!e.style) return;
    delete e.style["--ve-grad"];
    if (!isSvg) clearTextGradProps(e);
  });
}

function applyGradState(key, state) {
  const entry = entryOf(key) || {};
  if (entry.__overlay) {
    // Вставьте градиент компонента (линию разделения): напишите параметры узла и перегенерируйте компонент. HTML
    const el = [...refs.stage.querySelectorAll(".ve-ins")].find((n) => n.dataset.veOverlay === key);
    const n = el ? editOverlayNode(el) : null;
    if (!n) return;
    n.params = { ...(n.params || {}), fill: "grad", grad: gradSpec(state) };
    refreshPresetEl(key, n);
    return;
  }
  mutate(key, (e) => {
    e.style = { ...(e.style || {}) };
    e.style["--ve-grad"] = gradSpec(state);
  });
}

/** Градиент по умолчанию: текст использует «текущий цвет». → Прозрачный»; разделительная линия использует три узла с «затуханием на обоих концах». */
function gradDefaultState(el) {
  if (el && el.dataset && el.dataset.veOverlay) {
    const info = overlayEntry(el);
    const n = info && info.node;
    const c = (n && n.style && n.style.color) || "#E2DBC8";
    const dir = n && n.params && n.params.dir === "v" ? "v" : "h";
    return {
      angle: dir === "v" ? 180 : 90,
      target: "fill",
      stops: [
        { offset: 0, color: c, alpha: 0 },
        { offset: 0.5, color: c, alpha: 1 },
        { offset: 1, color: c, alpha: 0 },
      ],
    };
  }
  const color = rgbToHex(cs(el, "color"));
  const target = svgIn(el) ? svgGradTarget(el) : "text";
  return {
    angle: 90,
    target,
    stops: [
      { offset: 0, color, alpha: 1 },
      { offset: 1, color, alpha: 0 },
    ],
  };
}

/* —— Редактор градиентов (панель) —— */

function gradEditOf() {
  const G = S.gradEdit;
  if (!G || !G.el || !G.el.isConnected) return null;
  return G;
}

/** Открыть/Повторное использование редактора градиентов. Убедитесь, что этот элемент имеет --ve-grad, выберите первый узел */
function openGradEdit(prefix, el) {
  const key = gradKeyOf(el);
  let state = gradOf(key);
  if (!state) {
    state = gradDefaultState(el);
    applyGradState(key, state);
    state = gradOf(key) || state;
  }
  S.gradEdit = { el, key, prefix, state, sel: state.stops[0] || null };
  renderGradEdit(prefix);
}

/** Commit: обратная запись, чтобы перезаписать слой. → Перерисовать панель */
function commitGradEdit(prefix, apply) {
  const G = gradEditOf();
  if (!G) return;
  G.state.stops.sort((a, b) => a.offset - b.offset);
  if (!G.state.stops.some((s) => s === G.sel)) G.sel = G.state.stops[0] || null;
  if (apply) applyGradState(G.key, G.state);
  renderGradEdit(prefix);
}

function renderGradEdit(prefix) {
  const G = gradEditOf();
  if (!G) return;
  const box = ui("#" + prefix + "GradBox");
  if (box) box.hidden = false;
  const fill = ui("#" + prefix + "GradFill");
  if (fill) fill.style.background = gradCss(G.state);
  const bar = ui("#" + prefix + "GradBar");
  if (bar) {
    bar.querySelectorAll(".ve-graddot").forEach((n) => n.remove());
    G.state.stops.sort((a, b) => a.offset - b.offset);
    for (const s of G.state.stops) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = "ve-graddot";
      dot.dataset.on = s === G.sel ? "1" : "0";
      dot.dataset.del = G.deleteArmed && s === G.sel ? "1" : "0";
      dot.style.left = `${round(s.offset * 100, 2)}%`;
      dot.style.background = `rgba(${hexRgbOf(s.color).join(",")},${s.alpha})`;
      dot._stop = s;
      dot.title = `${Math.round(s.offset * 100)}% · Прозрачность ${Math.round(s.alpha * 100)}%`;
      bar.appendChild(dot);
    }
  }
  const idx = G.sel ? G.state.stops.indexOf(G.sel) : -1;
  const label = ui("#" + prefix + "StopLabel");
  if (label) label.textContent = `Точка ${idx >= 0 ? idx + 1 : "-"}/${G.state.stops.length}`;
  if (G.sel) {
    const colorInput = ui("#" + prefix + "StopColor");
    const hexInput = ui("#" + prefix + "StopHex");
    const alphaRange = ui("#" + prefix + "StopAlpha");
    const alphaNum = ui("#" + prefix + "StopAlphaNum");
    if (colorInput) colorInput.value = G.sel.color;
    if (hexInput && document.activeElement !== hexInput) hexInput.value = G.sel.color;
    const a = Math.round(G.sel.alpha * 100);
    if (alphaRange) alphaRange.value = String(a);
    if (alphaNum && document.activeElement !== alphaNum) alphaNum.value = String(a);
  }
  const del = ui("#" + prefix + "StopDel");
  if (del) del.disabled = G.state.stops.length <= 2;
  const needle = ui("#" + prefix + "GradNeedle");
  if (needle) needle.style.transform = `rotate(${Math.round(G.state.angle)}deg)`;
  const angInput = ui("#" + prefix + "GradAngle");
  if (angInput && document.activeElement !== angInput) angInput.value = String(Math.round(G.state.angle));
}

/** Потяните панель: точка для выбора/Перетащите; нажмите на пустое место, чтобы добавить узлы */
function bindGradBar(prefix) {
  const bar = ui("#" + prefix + "GradBar");
  if (!bar || bar.dataset.bound === "1") return;
  bar.dataset.bound = "1";
  bar.addEventListener("pointerdown", (e) => {
    const G = gradEditOf();
    if (!G) return;
    e.preventDefault();
    const rect = bar.getBoundingClientRect();
    const at = (clientX) => Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const hitDot = e.target && e.target.closest ? e.target.closest(".ve-graddot") : null;
    let stop = hitDot && hitDot._stop;
    if (!stop) {
      // Щелкните посередине полосы вытягивания: вставьте узел в текущую позицию, цвет/Интерполяция прозрачности
      const spot = gradColorAt(G.state, at(e.clientX));
      stop = { offset: at(e.clientX), color: spot.color, alpha: spot.alpha };
      G.state.stops.push(stop);
    }
    G.sel = stop;
    // Нажатие на существующую точку только выбирает ее, не перемещая; при нажатии на пустое место новый узел попадает прямо в выбранную позицию.
    if (!hitDot) stop.offset = at(e.clientX);
    G.deleteArmed = false;
    commitGradEdit(prefix, true);
    const origin = stop.offset;
    const midY = rect.top + rect.height / 2;
    const OUT = 26; // Перетащите точку от тяги более чем на это количество пикселей. = Войдите в состояние «освободить для удаления».
    const move = (ev) => {
      const cur = G.sel;
      if (!cur) return;
      cur.offset = at(ev.clientX);
      const armed = Math.abs(ev.clientY - midY) > OUT;
      if (G.deleteArmed !== armed) {
        G.deleteArmed = armed;
        if (armed) toast(G.state.stops.length > 2 ? "Просто ослабь этоУдалить эту точку" : "Держите как минимум два узла", 1400);
      }
      if (cur.offset !== origin || G.deleteArmed) commitGradEdit(prefix, true);
    };
    const up = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      const G2 = gradEditOf();
      if (G2 && G2.deleteArmed && G2.sel) {
        G2.deleteArmed = false;
        if (G2.state.stops.length > 2) {
          G2.state.stops = G2.state.stops.filter((s) => s !== G2.sel);
          G2.sel = G2.state.stops[0] || null;
          commitGradEdit(prefix, true);
          toast("Узел удален.", 1200);
          return;
        }
        toast("Держите как минимум два узла", 1600);
      }
      if (G2) G2.deleteArmed = false;
      commitGradEdit(prefix, true);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
  });
}

/** Угловой диск: перетащите, чтобы установить угол (0=вверх,90=вправо, по часовой стрелке) */
function bindGradDial(prefix) {
  const dial = ui("#" + prefix + "GradDial");
  if (!dial || dial.dataset.bound === "1") return;
  dial.dataset.bound = "1";
  const setFrom = (clientX, clientY) => {
    const G = gradEditOf();
    if (!G) return;
    const r = dial.getBoundingClientRect();
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    let deg = Math.round((Math.atan2(dx, -dy) * 180) / Math.PI);
    if (deg < 0) deg += 360;
    G.state.angle = deg;
    commitGradEdit(prefix, true);
  };
  dial.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    setFrom(e.clientX, e.clientY);
    const move = (ev) => setFrom(ev.clientX, ev.clientY);
    const up = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
  });
  const ang = ui("#" + prefix + "GradAngle");
  if (ang && ang.dataset.bound !== "1") {
    ang.dataset.bound = "1";
    ang.addEventListener("change", () => {
      const G = gradEditOf();
      if (!G) return;
      const v = ((Math.round(Number(ang.value) || 0) % 360) + 360) % 360;
      G.state.angle = v;
      commitGradEdit(prefix, true);
    });
  }
}

/** Выбранный узел: цвет / Прозрачность / Удалить */
function bindStopControls(prefix) {
  const colorInput = ui("#" + prefix + "StopColor");
  const hexInput = ui("#" + prefix + "StopHex");
  const alphaRange = ui("#" + prefix + "StopAlpha");
  const alphaNum = ui("#" + prefix + "StopAlphaNum");
  const del = ui("#" + prefix + "StopDel");
  const withSel = (fn) => {
    const G = gradEditOf();
    if (!G || !G.sel) return;
    fn(G);
    commitGradEdit(prefix, true);
  };
  if (colorInput && colorInput.dataset.bound !== "1") {
    colorInput.dataset.bound = "1";
    colorInput.addEventListener("input", () => withSel((G) => { G.sel.color = colorInput.value; }));
  }
  if (hexInput && hexInput.dataset.bound !== "1") {
    hexInput.dataset.bound = "1";
    const apply = () => withSel((G) => {
      const raw = String(hexInput.value).trim();
      const m6 = /^#?([0-9a-f]{6})$/i.exec(raw);
      const m3 = /^#?([0-9a-f]{3})$/i.exec(raw);
      if (!m6 && !m3) return;
      let c = "#" + (m6 ? m6[1] : m3[1]);
      if (c.length === 4) c = "#" + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
      G.sel.color = c;
    });
    hexInput.addEventListener("change", apply);
    hexInput.addEventListener("blur", apply);
  }
  if (alphaRange && alphaRange.dataset.bound !== "1") {
    alphaRange.dataset.bound = "1";
    alphaRange.addEventListener("input", () => withSel((G) => { G.sel.alpha = Math.min(1, Math.max(0, Number(alphaRange.value) / 100)); }));
  }
  if (alphaNum && alphaNum.dataset.bound !== "1") {
    alphaNum.dataset.bound = "1";
    alphaNum.addEventListener("change", () => withSel((G) => { G.sel.alpha = Math.min(1, Math.max(0, Number(alphaNum.value) / 100)); }));
  }
  if (del && del.dataset.bound !== "1") {
    del.dataset.bound = "1";
    del.addEventListener("click", () => {
      const G = gradEditOf();
      if (!G || !G.sel) return;
      if (G.state.stops.length <= 2) { toast("Держите как минимум два узла", 1600); return; }
      G.state.stops = G.state.stops.filter((s) => s !== G.sel);
      G.sel = G.state.stops[0];
      commitGradEdit(prefix, true);
    });
  }
}

/** Анализ цвета фона элемента/Текущее значение матового стекла */
function bgParse(el) {
  const out = { r: 35, g: 36, b: 40, a: 1, blur: 0 };
  try {
    const bg = cs(el, "background-color") || "";
    const m = bg.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const p = m[1].split(",").map((x) => parseFloat(x.trim()));
      out.r = p[0] || 0; out.g = p[1] || 0; out.b = p[2] || 0;
      out.a = p.length > 3 ? p[3] : 1;
    }
    const bf = cs(el, "backdrop-filter") || cs(el, "-webkit-backdrop-filter") || "";
    const bm = bf.match(/blur\(([\d.]+)px\)/);
    if (bm) out.blur = Math.round(parseFloat(bm[1]));
  } catch { /* ignore */ }
  return out;
}

function rgbToRgba(r, g, b, a) {
  return "rgba(" + Math.round(r) + "," + Math.round(g) + "," + Math.round(b) + "," + Math.max(0, Math.min(1, a)).toFixed(3) + ")";
}

/** Применить цвет фона/Матовое стекло к выбранному элементу */
function applyBg(el, st) {
  if (!el) return;
  const key = elementKey(el);
  if (!key) return;
  mutate(key, (e) => {
    e.style = { ...(e.style || {}) };
    e.style["background-color"] = rgbToRgba(st.r, st.g, st.b, st.a);
    if (st.blur > 0) {
      e.style["backdrop-filter"] = "blur(" + st.blur + "px)";
      e.style["-webkit-backdrop-filter"] = "blur(" + st.blur + "px)";
    } else {
      delete e.style["backdrop-filter"];
      delete e.style["-webkit-backdrop-filter"];
    }
  });
}

function fillBgUI(el) {
  const box = ui("#iBgBox");
  if (!box) return;
  box.hidden = false;
  const st = bgParse(el);
  const hex = "#" + [st.r, st.g, st.b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
  if (ui("#iBgColor")) ui("#iBgColor").value = hex;
  if (ui("#iBgHex")) ui("#iBgHex").value = hex;
  if (ui("#iBgAlpha")) ui("#iBgAlpha").value = String(Math.round(st.a * 100));
  if (ui("#iBgAlphaNum")) ui("#iBgAlphaNum").value = String(Math.round(st.a * 100));
  const wrap = ui("#iBgBlur");
  if (wrap) wrap.querySelectorAll("button").forEach((b) => { b.dataset.on = Number(b.dataset.blur) === st.blur ? "1" : "0"; });
  box.dataset.bound = box.dataset.bound || "";
  if (box.dataset.bound !== "1") {
    box.dataset.bound = "1";
    const current = () => bgParse(S.selected || document.body);
    const readInputs = () => {
      const base = current();
      let hex = (ui("#iBgHex") && ui("#iBgHex").value) || "";
      if (!/^#?[0-9a-f]{6}$/i.test(hex)) hex = (ui("#iBgColor") && ui("#iBgColor").value) || "#232428";
      if (hex[0] !== "#") hex = "#" + hex;
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      const a = Number(ui("#iBgAlphaNum") ? ui("#iBgAlphaNum").value : 100) / 100;
      return { r, g, b, a, blur: base.blur };
    };
    const push = () => { if (S.selected) applyBg(S.selected, readInputs()); };
    ["#iBgColor", "#iBgHex"].forEach((selStr) => {
      const inp = ui(selStr);
      if (!inp) return;
      inp.addEventListener("input", () => {
        const v = inp.value;
        if (ui("#iBgColor")) ui("#iBgColor").value = v.startsWith("#") ? v : "#" + v;
        if (ui("#iBgHex")) ui("#iBgHex").value = v.startsWith("#") ? v : "#" + v;
        push();
      });
    });
    ["#iBgAlpha", "#iBgAlphaNum"].forEach((selStr) => {
      const inp = ui(selStr);
      if (!inp) return;
      inp.addEventListener("input", () => {
        const v = Number(inp.value) || 0;
        if (ui("#iBgAlpha")) ui("#iBgAlpha").value = String(v);
        if (ui("#iBgAlphaNum")) ui("#iBgAlphaNum").value = String(v);
        push();
      });
    });
    const wrap2 = ui("#iBgBlur");
    if (wrap2) wrap2.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-blur]");
      if (!b || !S.selected) return;
      wrap2.querySelectorAll("button").forEach((x) => { x.dataset.on = x === b ? "1" : "0"; });
      const st = readInputs();
      st.blur = Number(b.dataset.blur) || 0;
      applyBg(S.selected, st);
    });
  }
}

/** Однотонный / Градиент переключатель */
function bindColorMode(prefix) {
  const wrap = ui("#" + prefix + "ColorMode");
  if (!wrap || wrap.dataset.bound === "1") return;
  wrap.dataset.bound = "1";
  wrap.addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest("[data-mode]") : null;
    if (!btn || !S.selected) return;
    const mode = btn.dataset.mode;
    if (prefix === "i" && mode === "bg") {
      setColorMode(prefix, S.selected, "bg");
      wrap.querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.mode === "bg" ? "1" : "0"; });
      const gradBox = ui("#iGradBox"); if (gradBox) gradBox.hidden = true;
      const solidRow = ui("#iColorRow"); if (solidRow) solidRow.hidden = true;
      fillBgUI(S.selected);
      return;
    }
    setColorMode(prefix, S.selected, mode);
  });
}

function solidRowId(prefix) {
  if (prefix === "d") return "#ovDivColorRow"; // Разделительная линия: один цвет — это линия «цвета линии».
  return "#" + prefix + (prefix === "t" ? "SolidRow" : "ColorRow");
}

function setColorMode(prefix, el, mode) {
  const key = gradKeyOf(el);
  if (prefix === "i" && mode !== "bg") { const bgBox = ui("#iBgBox"); if (bgBox) bgBox.hidden = true; }
  if (el && el.dataset && el.dataset.veOverlay) {
    const n = editOverlayNode(el);
    if (!n) return;
    if (mode === "grad") {
      n.params = { ...(n.params || {}), fill: "grad" };
      if (!gradOf(key)) n.params.grad = gradSpec(gradDefaultState(el));
      refreshPresetEl(key, n);
      openGradEdit(prefix, el);
    } else {
      n.params = { ...(n.params || {}), fill: "solid" };
      refreshPresetEl(key, n);
      S.gradEdit = null;
    }
    const gradBox2 = ui("#" + prefix + "GradBox");
    if (gradBox2) gradBox2.hidden = mode !== "grad";
    const solidRow2 = ui(solidRowId(prefix));
    if (solidRow2) solidRow2.hidden = mode === "grad";
    const wrap2 = ui("#" + prefix + "ColorMode");
    if (wrap2) wrap2.querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.mode === mode ? "1" : "0"; });
    fillOverlayPanel(el);
    return;
  }
  const gradBox = ui("#" + prefix + "GradBox");
  const solidRow = ui(solidRowId(prefix));
  const wrap = ui("#" + prefix + "ColorMode");
  if (mode === "grad") {
    openGradEdit(prefix, el);
    if (gradBox) gradBox.hidden = false;
    if (solidRow) solidRow.hidden = true;
  } else {
    removeGrad(key, el);
    S.gradEdit = null;
    if (gradBox) gradBox.hidden = true;
    if (solidRow) solidRow.hidden = false;
  }
  if (wrap) wrap.querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.mode === mode ? "1" : "0"; });
}

/** Засыпка панели:allow=false Весь блок скрыт */
function fillGradUI(prefix, el, allow) {
  const key = gradKeyOf(el);
  const state = allow ? gradOf(key) : null;
  const modeRow = ui("#" + prefix + "ColorModeRow");
  const wrap = ui("#" + prefix + "ColorMode");
  const gradBox = ui("#" + prefix + "GradBox");
  const solidRow = ui(solidRowId(prefix));
  if (modeRow) modeRow.hidden = !allow;
  if (!allow) {
    if (gradBox) gradBox.hidden = true;
    if (solidRow) solidRow.hidden = true;
    if (wrap) wrap.querySelectorAll("button").forEach((b) => { b.dataset.on = "0"; });
    return;
  }
  bindColorMode(prefix);
  bindGradBar(prefix);
  bindGradDial(prefix);
  bindStopControls(prefix);
  const mode = state ? "grad" : "solid";
  if (wrap) wrap.querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.mode === mode ? "1" : "0"; });
  if (mode === "grad") {
    S.gradEdit = { el, key, prefix, state, sel: state.stops[0] || null };
    if (gradBox) gradBox.hidden = false;
    if (solidRow) solidRow.hidden = true;
    renderGradEdit(prefix);
  } else {
    if (S.gradEdit && S.gradEdit.el === el) S.gradEdit = null;
    if (gradBox) gradBox.hidden = true;
    if (solidRow) solidRow.hidden = false;
  }
}

/* ────────────────────────────── Запись на слой для сохранения ────────────────────────────── */

/** Запишите «до изменения» элемента DOM Снимок (используйте его для восстановления состояния при сбросе) */
function ensureSnapshot(el) {
  if (!el || !el.dataset) return;
  const key = el.__veOverlayId ? el.dataset.veOverlay : elementKey(el);
  if (!key) return;
  if (!S.snapshots) S.snapshots = {};
  if (!S.snapshots[key]) {
    try { S.snapshots[key] = el.outerHTML; } catch { /* ignore */ }
  }
}

let historyTimer = 0;

/* ───────── Сохранять общую историю шагов (во всех сохранениях)./Невозможно отменить при перезагрузке) ───────── */
const HIST = { steps: [], ptr: -1 };

/** текущий"Эффективное наложение": pending первый, второй overrides */
function effEntryOf(key) {
  if (Object.prototype.hasOwnProperty.call(S.pending || {}, key)) return S.pending[key];
  if (Object.prototype.hasOwnProperty.call(S.overrides || {}, key)) return S.overrides[key];
  return undefined;
}
function allOverrideKeys() {
  return new Set([...Object.keys(S.pending || {}), ...Object.keys(S.overrides || {})]);
}
/** Соберите весь действительный статус:entries(null = тот key Вернуть в оригинал)+ orig(оригинальный текст/свойства для межсессионного восстановления) */
function effState() {
  const entries = {};
  for (const k of allOverrideKeys()) {
    const v = effEntryOf(k);
    if (v === undefined) continue;
    entries[k] = (v && Object.keys(v).length) ? clone(v) : null;
  }
  return { entries, orig: clone(S.orig || {}) };
}
function stateEquals(a, b) {
  try {
    const ea = (a && a.entries) || {};
    const eb = (b && b.entries) || {};
    return JSON.stringify(ea) === JSON.stringify(eb);
  } catch { return false; }
}
let stepPersistTimer = 0;
/** Сохранять историю отзыва этой страницы на сервере (изолировать страницу с помощью store гарантировано),250ms Анти-тряска */
function persistSteps() {
  try {
    clearTimeout(stepPersistTimer);
    stepPersistTimer = setTimeout(() => {
      try {
        const all = HIST.steps || [];
        const keep = all.slice(-80);
        const offset = Math.max(0, all.length - keep.length);
        const ptr = Math.max(0, Math.min(keep.length - 1, (HIST.ptr || 0) - offset));
        fetch(`${API}/steps-replace`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-ve-token": TOKEN },
          body: JSON.stringify({ steps: keep, ptr }),
        }).catch(() => {});
      } catch { /* ignore */ }
    }, 250);
  } catch { /* ignore */ }
}
/** Запишите один шаг (общее состояние); пропустить, если статус не изменился */
/* ───────── Запись операций (ставлю"Операция"и"Фактические изменения на странице"Запишите это вместе для устранения неполадок) ───────── */
const REC = { on: false, items: [], startedAt: 0 };

function recDomSnap(key) {
  try {
    const el = resolve(key);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      tag: String(el.tagName || "").toLowerCase(),
      rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      text: String(el.textContent || "").trim().slice(0, 40),
      style: {
        w: el.style.width || "", h: el.style.height || "",
        fs: el.style.fontSize || "", color: el.style.color || "",
      },
    };
  } catch { return null; }
}

function recAdd(type, payload) {
  if (!REC.on) return;
  try {
    REC.items.push({ t: Date.now() - REC.startedAt, type, ...payload });
    if (REC.items.length > 800) REC.items = REC.items.slice(-800);
  } catch { /* ignore */ }
}

function recStart() {
  REC.on = true;
  REC.items = [];
  REC.startedAt = Date.now();
  toast("Операция записи началась (нажмите еще раз, чтобы завершить и сообщить об этом)", 2000);
}

function recStop() {
  REC.on = false;
  try {
    const report = {
      startedAt: REC.startedAt,
      endedAt: Date.now(),
      steps: { ptr: HIST.ptr, total: HIST.steps.length, labels: HIST.steps.map((s) => s.label || "") },
      pendingKeys: Object.keys(S.pending || {}),
      overridesKeys: Object.keys(S.overrides || {}),
      items: REC.items,
    };
    const text = JSON.stringify(report);
    try { PARENT.postMessage({ __ve: "evt", type: "record", text: text.slice(0, 60000) }, "*"); } catch { /* ignore */ }
    toast("Запись закончилась и сообщается (всего " + REC.items.length + " Статья)", 2400);
  } catch (e) { console.warn("[ve] Отчет о записи не выполнен", e); }
}

/** Считай дважды entries разница key */
function diffKeys(a, b) {
  const A = a || {};
  const B = b || {};
  const out = [];
  const keys = new Set([...Object.keys(A), ...Object.keys(B)]);
  for (const k of keys) {
    let same = false;
    try { same = JSON.stringify(A[k] || null) === JSON.stringify(B[k] || null); } catch { same = false; }
    if (!same) out.push(k);
  }
  return out;
}

/** установить указатель текущего шага/Общее количество сообщается верхнему уровню (отображение статуса на панели инструментов) */
function postHistoryState() {
  try { postToParent("history-state", { ptr: HIST.ptr, len: HIST.steps.length, autoSave: Boolean(S.autoSave) }); } catch { /* ignore */ }
}

function pushStep(label) {
  try {
    const st = effState();
    const cur = HIST.steps[HIST.ptr];
    if (cur && stateEquals(cur.state, st)) return;
    // Если оно было отменено (указатель не в конце), новые изменения необходимо сначала внести."будущее"Усечь и записать снова;
    // В противном случае старая ветка останется в истории, а последующая отмена вернется к старому состоянию, которое было отменено.
    const atTip = HIST.ptr === HIST.steps.length - 1;
    // Непрерывный ввод (перетаскивание прозрачности/Полоса размера шрифта) в 900ms Объедините их в один шаг, чтобы не перетаскивать десятки шагов за раз.
    // ПРИМЕЧАНИЕ. В конце находится только указатель (нет redo Слияние разрешено только при разветвлении), и первое изменение после отмены должно создавать новый шаг.
    try {
      const now = Date.now();
      const keysNow = Object.keys(st.entries || {}).sort().join(",");
      if (atTip && S.mergeStep && cur && S.mergeStep.keys === keysNow && now - S.mergeStep.at < 900) {
        cur.state = st;
        cur.at = now;
        S.mergeStep.at = now;
        persistSteps(true);
        return;
      }
      S.mergeStep = { keys: keysNow, at: now };
    } catch { /* ignore */ }
    try {
      if (REC.on) {
        const changed = diffKeys(cur && cur.state && cur.state.entries, st.entries);
        recAdd("step", {
          label: String(label || ""),
          changed: changed.slice(0, 20).map((k) => ({
            key: k,
            before: (cur && cur.state && cur.state.entries && cur.state.entries[k]) || null,
            after: st.entries[k] || null,
            dom: recDomSnap(k),
          })),
        });
      }
    } catch { /* ignore */ }
    const truncated = !atTip;
    HIST.steps = HIST.steps.slice(0, HIST.ptr + 1);
    HIST.steps.push({ id: "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), at: Date.now(), label: String(label || ""), state: st });
    try { postHistoryState(); } catch { /* ignore */ }
    if (HIST.steps.length > 200) HIST.steps = HIST.steps.slice(-200);
    HIST.ptr = HIST.steps.length - 1;
    S.mergeStep = null;
    persistSteps(truncated);
  } catch { /* ignore */ }
}
/** Совместимость со старыми сайтами звонков:mutate / Используйте его для записи шага, когда перетаскивание заканчивается. */
function pushHistory(key) {
  pushStep(String(key || ""));
}
/** Откройте страницу: установите приоритет восстановления сохраненной истории отмены этой страницы (вырезать страницу/Вы все равно можете продолжить откат после обновления); если нет, постройте базовый уровень */
async function loadSteps() {
  try {
    let restored = null;
    try {
      const res = await fetch(`${API}/steps`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        const steps = Array.isArray(data && data.steps) ? data.steps.filter((s) => s && s.state && typeof s.state === "object") : [];
        if (steps.length) restored = { steps, ptr: data && data.ptr };
      }
    } catch { /* ignore */ }
    if (restored) {
      const keep = restored.steps.slice(-80).map((s) => ({ id: String(s.id || ""), at: Number(s.at) || 0, label: String(s.label || ""), state: s.state }));
      // Удалите состояние непрерывного повторения (более старые версии могут записывать повторяющиеся шаги, что приводит к отмене шага без видимых изменений).
      const uniq = [];
      for (const s of keep) {
        const prev = uniq[uniq.length - 1];
        if (prev && stateEquals(prev.state, s.state)) continue;
        uniq.push(s);
      }
      HIST.steps = uniq.length ? uniq : keep;
      let p = Number(restored.ptr);
      if (!Number.isFinite(p)) p = HIST.steps.length - 1;
      HIST.ptr = Math.max(0, Math.min(HIST.steps.length - 1, Math.round(p)));
      // Состояние, на которое указывает указатель, должно быть совместимо с"Текущий статус страницы"Правильно: В противном случае найдите похожее состояние; если нет, добавьте текущее состояние
      try {
        const curState = effState();
        if (!stateEquals(HIST.steps[HIST.ptr] && HIST.steps[HIST.ptr].state, curState)) {
          // Найдите ближайшее совпадающее состояние по указателю постоянства с обеих сторон (сначала оглядываясь назад),
          // избегать"Текущее состояние в точности соответствует некоторому более старому, дальнейшему шагу."Когда указатель переходит на ветку.
          let hit = -1;
          const p0 = HIST.ptr;
          for (let d = 0; d < HIST.steps.length && hit < 0; d++) {
            const back = p0 - d;
            if (back >= 0 && stateEquals(HIST.steps[back] && HIST.steps[back].state, curState)) { hit = back; break; }
            const fwd = p0 + d;
            if (fwd < HIST.steps.length && stateEquals(HIST.steps[fwd] && HIST.steps[fwd].state, curState)) { hit = fwd; break; }
          }
          if (hit >= 0) HIST.ptr = hit;
          else {
            HIST.steps.push({ id: "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), at: Date.now(), label: "current", state: curState });
            if (HIST.steps.length > 200) HIST.steps = HIST.steps.slice(-200);
            HIST.ptr = HIST.steps.length - 1;
          }
        }
      } catch { /* ignore */ }
      try { postHistoryState(); } catch { /* ignore */ }
      try { persistSteps(); } catch { /* ignore */ }
      console.info("[ve] История отзыва этой страницы восстановлена:" + HIST.steps.length + " шаг (текущий шаг " + (HIST.ptr + 1) + " шаги)");
      return;
    }
    HIST.steps = [];
    HIST.ptr = -1;
    try { pushStep("baseline"); } catch { /* ignore */ }
    try { postHistoryState(); } catch { /* ignore */ }
    try { persistSteps(); } catch { /* ignore */ }
    console.info("[ve] История инициализирована в соответствии с текущим состоянием страницы (первое редактирование этой страницы)");
  } catch { /* ignore */ }
}

/** Примените копию постоянного состояния:{entries, orig} → Восстановить эффективное наложение всей страницы (включая текст/свойства) */
function applyStateOf(st) {
  try {
    const target = (st && st.entries) || {};
    if (st && st.orig) {
      for (const [k, v] of Object.entries(st.orig)) if (!S.orig[k]) S.orig[k] = clone(v);
    }
    // Эффективный слой до изменения (используется для оценки"Какие поля были удалены и их необходимо восстановить до исходных значений?")
    const oldMap = {};
    for (const k of allOverrideKeys()) {
      const v = effEntryOf(k);
      if (v !== undefined) oldMap[k] = v;
    }
    const keys = new Set([...Object.keys(oldMap), ...Object.keys(target), ...Object.keys(S.overrides || {})]);
    const nextPending = {};
    for (const k of keys) {
      const have = Object.prototype.hasOwnProperty.call(target, k);
      const val = have ? target[k] : null;
      if (val === null || (val && typeof val === "object" && !Object.keys(val).length)) {
        // Целевое состояние не имеет этого переопределения: если overrides (в основном сохраняется автоматически), используйте {} Явное аннулирование
        if (Object.prototype.hasOwnProperty.call(S.overrides || {}, k)) nextPending[k] = {};
      } else {
        nextPending[k] = clone(val);
      }
    }
    S.pending = nextPending;
    refreshStylesheet();
    // DOM Выравнивание
    for (const k of keys) {
      const el = resolve(k);
      if (!el) continue;
      const oldE = oldMap[k] || null;
      const newE = entryOf(k);
      if (newE && Object.keys(newE).length) applyDom(k, newE);
      // Восстановление на уровне поля: для полей, которых нет в целевом объекте, восстановите исходное значение.
      const orig = S.orig[k] || null;
      const hadText = oldE && oldE.text != null;
      const hasText = newE && newE.text != null;
      if (orig && hadText && !hasText && isTextEl(el) && orig.text != null) writeText(el, orig.text);
      const hadBlock = oldE && oldE.blockText != null;
      const hasBlock = newE && newE.blockText != null;
      if (orig && hadBlock && !hasBlock && orig.blockText && String(orig.blockText).trim()) {
        try { writeBlockText(el, orig.blockText); } catch { /* ignore */ }
      }
      if (orig && orig.attrs) {
        for (const [a, v] of Object.entries(orig.attrs)) {
          const newVal = newE && newE.attrs ? newE.attrs[a] : undefined;
          const oldVal = oldE && oldE.attrs ? oldE.attrs[a] : undefined;
          if (oldVal !== undefined && newVal === undefined) {
            try { if (v == null) el.removeAttribute(a); else el.setAttribute(a, v); } catch { /* ignore */ }
          }
        }
      }
    }
    // Флажок/флажок
    try {
      if (S.selected && !S.selected.isConnected) select(null);
      else if (S.selected) paintOutline(S.selected);
      paintHover(null);
      try { paintMulti(); } catch { /* ignore */ }
    } catch { /* ignore */ }
    // Вставить синхронизацию компонентов
    try {
      const wanted = new Set();
      const pend = S.pending || {};
      const ovr = S.overrides || {};
      for (const [k, v] of Object.entries(pend)) if (v && v.__overlay) wanted.add(k);
      for (const [k, v] of Object.entries(ovr)) {
        if (Object.prototype.hasOwnProperty.call(pend, k)) continue;
        if (v && v.__overlay) wanted.add(k);
      }
      for (const node of [...refs.stage.querySelectorAll(".ve-ins")]) {
        const k = node.dataset.veOverlay;
        if (!k || !wanted.has(k)) { try { node.remove(); } catch { /* ignore */ } }
      }
      for (const k of wanted) {
        const entry = entryOf(k);
        if (entry && entry.__overlay) { try { renderOverlay(k, entry.__overlay); } catch { /* ignore */ } }
      }
      try { syncAutoOverlays(); } catch { /* ignore */ }
    } catch { /* ignore */ }
    if (S.selected) {
      try {
        fillPanel(S.selected, elementKey(S.selected));
        S.appliedText = (ui("#tContent") && ui("#tContent").value) || "";
        S.draftDirty = false;
      } catch { /* ignore */ }
    }
    updateDirty();
  } catch (e) {
    console.warn("[ve] Применить статус шага не удалось", e);
    try { toast("Не удалось воспроизвести статус:" + String((e && e.message) || e), 3200); } catch { /* ignore */ }
  }
}

/** Старые полноуровневые приложения (зарезервированы для вызовов совместимости) */
function applyWholeState(next) {
  const prev = S.pending || {};
  const keys = new Set([...Object.keys(prev), ...Object.keys(next || {})]);
  S.pending = clone(next || {});
  refreshStylesheet();
  for (const key of keys) {
    const el = resolve(key);
    if (!el) continue;
    const entry = entryOf(key);
    if (entry) {
      applyDom(key, entry);
    } else {
      const orig = S.orig[key];
      if (!orig) continue;
      if (orig.text != null && isTextEl(el)) writeText(el, orig.text);
      else if (orig.blockText && String(orig.blockText).trim()) { try { writeBlockText(el, orig.blockText); } catch { /* ignore */ } }
      for (const [aa, vv] of Object.entries(orig.attrs || {})) {
        try { el.setAttribute(aa, vv); } catch { /* ignore */ }
      }
    }
  }
  if (S.selected) {
    try {
      fillPanel(S.selected, elementKey(S.selected));
      S.appliedText = (ui("#tContent") && ui("#tContent").value) || "";
      S.draftDirty = false;
    } catch { /* ignore */ }
  }
  updateDirty();
}

/** Запишите исходный текст элемента до его изменения./атрибуты (должны быть записаны в DOM Вызывается раньше, иначе оно будет записано как измененное значение. → При отмене текст будет потерян) */
function ensureOrig(el) {
  if (!el) return;
  const key = el.__veOverlayId ? el.dataset.veOverlay : elementKey(el);
  if (!key) return;
  if (!S.orig[key]) {
    let block = "";
    try { block = String(el.innerText || "").trim(); } catch { block = ""; }
    S.orig[key] = {
      text: isTextEl(el) ? textOf(el) : null,
      attrs: pickAttrs(el),
      blockText: block,
    };
  }
}

function mutate(key, fn, { record = true, batch = true } = {}) {
  // Множественный выбор: одно и то же изменение применяется ко всем выбранным элементам в пакетном режиме (отменяется один раз).
  if (batch && S.multi && S.multi.length > 1) {
    const multiKeys = S.multi.map((m) => elementKey(m)).filter(Boolean);
    if (multiKeys.length > 1 && multiKeys.map(String).indexOf(String(key)) >= 0) {
      let last = null;
      for (const mk of multiKeys) last = mutate(mk, fn, { record: false, batch: false });
      try { pushStep("Множественный выбор · " + multiKeys.length + " элементы"); } catch { /* ignore */ }
      try { toast("Изменено одновременно " + multiKeys.length + " элементы", 1000); } catch { /* ignore */ }
      return last;
    }
  }
  const el = resolve(key);
  const before = clone(S.pending[key] || S.overrides[key] || {});
  // При первом перемещении этого элемента обратите внимание на исходное DOM снимок (текст/Измените изображение напрямую DOM Положитесь на него, чтобы восстановить изменения)
  if (!S.snapshots) S.snapshots = {};
  if (!S.snapshots[key] && el) { try { S.snapshots[key] = el.outerHTML; } catch { /* ignore */ } }
  // При первом перемещении этого элемента запишите его исходный текст./Свойства для использования «сброса»
  if (!S.orig[key] && el) {
    S.orig[key] = { text: isTextEl(el) ? textOf(el) : null, attrs: pickAttrs(el) };
  }
  const entry = ensureEntry(key);
  fn(entry);
  const after = clone(entry);
  if (record && JSON.stringify(before) !== JSON.stringify(after)) {
    pushHistory(key, before, after);
  }
  updateDirty();
  scheduleStyles();
  if (el) applyDom(key, entry);
  return entry;
}

function setStyleProp(key, prop, value, opts) {
  mutate(key, (e) => {
    if (value == null || value === "") delete e.style[prop];
    else e.style[prop] = value;
  }, opts);
}

function cleanClonedNode(root) {
  const kill = root.querySelectorAll ? root.querySelectorAll("script, [data-ve-editor-ui], [data-ve-overlay], .ve-ins") : [];
  kill.forEach((n) => n.remove());
  const visit = (n) => {
    try {
      if (n.nodeType === 1) {
        n.removeAttribute("data-ve-id");
        n.removeAttribute("data-ve-editor-ui");
        n.removeAttribute("contenteditable");
        if (n.id) n.removeAttribute("id");
        for (const c of [...n.children]) visit(c);
      }
    } catch { /* ignore */ }
  };
  visit(root);
  return root;
}

const COPY_INLINE_PROPS = ["display","position","top","right","bottom","left","float","clear","box-sizing","width","height","min-width","min-height","max-width","max-height","margin-top","margin-right","margin-bottom","margin-left","padding-top","padding-right","padding-bottom","padding-left","border-top-width","border-top-style","border-top-color","border-right-width","border-right-style","border-right-color","border-bottom-width","border-bottom-style","border-bottom-color","border-left-width","border-left-style","border-left-color","border-top-left-radius","border-top-right-radius","border-bottom-right-radius","border-bottom-left-radius","background-color","background-image","background-size","background-position","background-repeat","background-clip","color","font-family","font-size","font-weight","font-style","font-variant","font-stretch","line-height","letter-spacing","word-spacing","text-align","text-transform","text-decoration-line","text-decoration-color","text-decoration-style","text-indent","text-shadow","white-space","word-break","vertical-align","overflow","overflow-x","overflow-y","opacity","box-shadow","filter","backdrop-filter","transform","transform-origin","z-index","visibility","flex-direction","flex-wrap","justify-content","align-items","align-content","flex-grow","flex-shrink","flex-basis","gap","row-gap","column-gap","grid-template-columns","grid-template-rows","grid-auto-flow","grid-column","grid-row","object-fit","object-position","list-style-type","cursor","mix-blend-mode","isolation"];

/** Встройте «окончательный рассчитанный стиль» исходного элемента и его дочерних элементов в копию: текст, шрифт, цвет и макет согласованы. */
function inlineComputedStyles(original, clone) {
  const walk = (a, b) => {
    if (!a || !b || a.nodeType !== 1 || b.nodeType !== 1) return;
    let cs = null;
    try { cs = getComputedStyle(a); } catch { cs = null; }
    if (cs) {
      for (const p of COPY_INLINE_PROPS) {
        let v = cs.getPropertyValue(p);
        if (v == null) continue;
        v = String(v).trim();
        if (!v) continue;
        try { b.style.setProperty(p, v); } catch { /* ignore */ }
      }
    }
    const akids = [...a.children];
    const bkids = [...b.children];
    const n = Math.min(akids.length, bkids.length);
    for (let i = 0; i < n; i++) walk(akids[i], bkids[i]);
  };
  walk(original, clone);
  return clone;
}

/** Копирует текущий выбранный элемент в буфер обмена памяти (Ctrl+C) */
function copyElement() {
  const el = S.selected;
  if (!el) { toast("Сначала выберите элемент, а затем скопируйте его", 1200); return; }
  try {
    const clone = cleanClonedNode(el.cloneNode(true));
    try { inlineComputedStyles(el, clone); } catch { /* ignore */ }
    const r = el.getBoundingClientRect();
    clipElement = {
      html: clone.outerHTML,
      width: Math.max(16, Math.round(r.width)),
      height: Math.max(16, Math.round(r.height)),
      x: Math.round(r.left + window.scrollX),
      y: Math.round(r.top + window.scrollY),
    };
    pasteOffset = 0;
    toast("Элемент скопирован:Ctrl+V Вставить копию", 1800);
  } catch (e) { toast("Копирование не удалось:" + String((e && e.message) || e), 2600); }
}

/** Вставьте копию элемента (Ctrl+V) */
function pasteElement() {
  if (!clipElement) { toast("В буфере обмена нет элемента: сначала выберите элемент и нажмите Ctrl+C", 1600); return; }
  try {
    pasteOffset += 1;
    const off = pasteOffset * 24;
    addOverlayNode("div", { html: clipElement.html }, {
      x: clipElement.x + off,
      y: clipElement.y + off,
      width: clipElement.width,
      height: clipElement.height,
    });
    toast("Копирую и вставил(Ctrl+Z отзывной)", 1600);
  } catch (e) { toast("Вставить не удалось:" + String((e && e.message) || e), 2600); }
}

/** Скопируйте внешний вид выделенного элемента (Ctrl+Shift+C) */
function copyStyle() {
  const el = S.selected;
  if (!el) { toast("Сначала выберите элемент, а затем скопируйте стиль", 1200); return; }
  try {
    const cs = getComputedStyle(el);
    const props = {};
    for (const p of STYLE_CLIP_PROPS) {
      const v = cs.getPropertyValue(p);
      if (v && v !== "none" && v !== "normal") props[p] = v;
    }
    clipStyle = props;
    toast("Стиль скопирован (Ctrl+Shift+V вставлен в целевой элемент)", 2000);
  } catch (e) { toast("Не удалось скопировать стиль:" + String((e && e.message) || e), 2600); }
}

/** Убирайтесь заранее"Вставить навигацию по страницам"Оставшийся покровный слой (длинные полоски nav наложение), чтобы избежать дублирования с новой верхней капсулой исходного кода. */
function dropLegacyNavOverlays() {
  const keys = new Set();
  try {
    const isLegacyNav = (entry) => {
      try {
        const h = String((entry && entry.__overlay && entry.__overlay.attrs && entry.__overlay.attrs.html) || "");
        return /<nav[\s>]/i.test(h) && /<a\s+href=/i.test(h);
      } catch { return false; }
    };
    for (const [k, v] of Object.entries(S.pending || {})) if (isLegacyNav(v)) { delete S.pending[k]; keys.add(k); }
    for (const [k, v] of Object.entries(S.overrides || {})) if (isLegacyNav(v)) { S.pending[k] = {}; keys.add(k); }
    for (const k of keys) {
      try {
        [...refs.stage.querySelectorAll(".ve-ins")].filter((n) => n.dataset.veOverlay === k).forEach((n) => n.remove());
      } catch { /* ignore */ }
    }
    if (keys.size) { try { refreshStylesheet(); updateDirty(); } catch { /* ignore */ } }
  } catch { /* ignore */ }
  return keys.size;
}

function cleanupLegacyPageNav() {
  try {
    const n = dropLegacyNavOverlays();
    const dom = dropLegacyNavDom();
    try { select(null); } catch { /* ignore */ }
    if (!n && !dom) toast("Старая версия плавающей навигации не найдена (новая капсула - редактор UI, не занимает страницу и не подлежит редактированию)", 2400);
    else toast("Очищенный " + (n + dom) + " Заменить старую версию навигации (старые капсулы в исходниках можно сохранить и удалить)", 2600);
  } catch (e) { toast("Очистка не удалась:" + String((e && e.message) || e), 2600); }
}

/** Капсула навигации по страницам (редактор) UI, не является элементом страницы: нельзя редактировать, не будет повторяться, не нужно сохранять)
 *  это и левый столбец / Всплывающие панели принадлежат одному слою UI, фиксированный и центрированный в верхней части страницы (без прокрутки содержимого, как на боковой панели).
 *  Постоянный по умолчанию: отображается, пока сайт имеет несколько страниц (или список страниц не прочитан), больше не зависит от кнопок на «панели страниц». */
const PAGE_NAV_OFF = (() => {
  try { return new URLSearchParams(location.search).get("ve_nav") === "0"; } catch { return false; }
})();

function pageNavHiddenPref() {
  try { return localStorage.getItem("ve:pagenavOff") === "1"; } catch { return false; }
}
function setPageNavPref(on) {
  try {
    if (on) localStorage.removeItem("ve:pagenavOff");
    else localStorage.setItem("ve:pagenavOff", "1");
  } catch { /* ignore */ }
}

/** Старая версия «Создать панель навигации» записывает капсулу непосредственно в исходный код страницы./покрытие, встреча UI Призраки капсулы;
 *  Просто поместите эту копию в предварительный просмотр DOM Удалите его (затрагивается только текущая память предварительного просмотра, исходный код проекта не изменяется). */
function dropLegacyNavDom() {
  let n = 0;
  try {
    document.querySelectorAll("[data-ve-pagenav]").forEach((el) => {
      try { el.remove(); n += 1; } catch { /* ignore */ }
    });
  } catch { /* ignore */ }
  return n;
}

function updatePageNavUI() {
  try {
    const box = ui("#vePagenavLinks");
    const root = ui("#vePagenav");
    if (!box || !root) return;
    const known = Array.isArray(S.pages);
    const pages = known ? S.pages.filter((p) => p && p.path) : [];
    const current = String(S.currentPage || "");
    if (known && !pages.length) {
      box.innerHTML = '<span class="ve-pagenav-empty">На этом сайте только одна страница</span>';
    } else {
      box.innerHTML = pages.map((p) => {
        let name = String(p.title || p.path).replace(/^\/+/, "").replace(/\.html?$/i, "");
        if (p.path === "/" || p.path === "/index.html") name = p.title || "Домашняя страница";
        const cur = current && (p.path === current || ("/" + p.path.replace(/^\/+/, "")) === ("/" + current.replace(/^\/+/, "")));
        const safe = String(p.path).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
        const nm = String(name).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        return '<a href="' + safe + '" data-current="' + (cur ? "1" : "0") + '" title="' + safe + '">' + nm + "</a>";
      }).join("");
    }
    const btn = ui("#vePagenavToggle");
    if (btn) {
      btn.disabled = false;
      btn.title = known && pages.length ? "Развернуть / Свернуть навигацию по странице (всего " + pages.length + " страница)" : "Развернуть / Свернуть навигацию по странице";
      btn.setAttribute("aria-expanded", root.getAttribute("data-open") === "1" ? "true" : "false");
    }
  } catch { /* ignore */ }
}

function setPageNavOpen(open) {
  try {
    const root = ui("#vePagenav");
    if (!root) return;
    root.setAttribute("data-open", open ? "1" : "0");
    const btn = ui("#vePagenavToggle");
    if (btn) {
      btn.textContent = open ? "◀" : "▶";
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    }
    updatePageNavUI();
  } catch { /* ignore */ }
}

function showPageNavUI(opts) {
  const silent = Boolean(opts && opts.silent);
  try {
    if (PAGE_NAV_OFF) return;
    try { dropLegacyNavOverlays(); } catch { /* ignore */ }
    try { dropLegacyNavDom(); } catch { /* ignore */ }
    const root = ui("#vePagenav");
    if (!root) {
      if (!silent) toast("Навигационная капсула недоступна: обновите предварительный просмотр.", 2200);
      return;
    }
    updatePageNavUI();
    root.hidden = false;
    setPageNavOpen(false);
    setPageNavPref(true);
    if (!silent) toast("Отображаемая плавающая навигационная капсула: по умолчанию свернута (▶), нажмите, чтобы развернуть все страницы", 2600);
  } catch (e) {
    if (!silent) toast("Отображение навигации не удалось:" + String((e && e.message) || e), 2400);
  }
}

function hidePageNavUI(opts) {
  const silent = Boolean(opts && opts.silent);
  try {
    const root = ui("#vePagenav");
    if (root) { root.hidden = true; setPageNavOpen(false); }
    setPageNavPref(false);
    if (!silent) toast("Плавающая навигационная капсула спрятана: ее можно снова открыть на панели «Страница».", 2000);
  } catch { /* ignore */ }
}

function togglePageNavUI(force) {
  try {
    const root = ui("#vePagenav");
    if (!root) return;
    const open = typeof force === "boolean" ? force : root.getAttribute("data-open") !== "1";
    setPageNavOpen(open);
  } catch { /* ignore */ }
}

/** Поведение по умолчанию при каждом входе в редактор: постоянное отображение (без звука, без всплывающих окон). toast).
 *  1.1.7 Больше нет «Показать/Кнопка «Скрыть капсулу», чтобы вы больше не видели старые скрытые настройки.——
 *  В противном случае пользователи, ранее нажимавшие «Скрыть», никогда не увидят капсулу.
 *  ПРИМЕЧАНИЕ. Автономная программа запуска. / В режиме нового окна хост не отправляет список страниц, и в настоящее время он не отображается, чтобы избежать пустых капсул. */
function applyPageNavDefault() {
  try {
    if (PAGE_NAV_OFF) return;
    const root = ui("#vePagenav");
    if (!root) return;
    if (!Array.isArray(S.pages) || !S.pages.length) { root.hidden = true; return; }
    showPageNavUI({ silent: true });
  } catch { /* ignore */ }
}

function bindPageNavUI() {
  try {
    const btn = ui("#vePagenavToggle");
    if (btn && !btn.__veBound) {
      btn.__veBound = true;
      btn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); togglePageNavUI(); });
    }
    const links = ui("#vePagenavLinks");
    if (links && !links.__veBound) {
      links.__veBound = true;
      links.addEventListener("click", (e) => {
        const a = e.target && e.target.closest ? e.target.closest("a") : null;
        if (!a) return;
        e.preventDefault();
        e.stopPropagation();
        const path = a.getAttribute("href") || "";
        try { postToParent("page-nav", { path }); } catch { /* ignore */ }
        togglePageNavUI(false);
      });
    }
  } catch { /* ignore */ }
}

/** Вставьте скопированный внешний вид в выбранный элемент (применить ко всем, если выбрано несколько элементов). *//** Вставьте скопированный внешний вид в выбранный элемент (применить ко всем, если выбрано несколько элементов). *//** Вставьте скопированный внешний вид в выбранный элемент (применить ко всем, если выбрано несколько элементов). */
function pasteStyle() {
  if (!clipStyle) { toast("В буфере обмена нет стиля: сначала выделите элемент и нажмите Ctrl+Shift+C", 1600); return; }
  const els = multiEls().filter((el) => el && el.isConnected);
  if (!els.length) { toast("Сначала выберите элемент, к которому вы хотите вставить стиль.", 1400); return; }
  let count = 0;
  for (const el of els) {
    const key = elementKey(el);
    if (!key) continue;
    ensureSnapshot(el);
    for (const [p, v] of Object.entries(clipStyle)) setStyleProp(key, p, v, { record: false });
    count += 1;
  }
  scheduleStyles();
  if (S.selected) { try { paintOutline(S.selected); } catch { /* ignore */ } }
  updateDirty();
  try { pushStep("Вставить стиль"); } catch { /* ignore */ }
  toast("Стиль вставлен в " + count + " элементы", 1600);
}

function setTextOp(key, value, el) {
  const orig = el && el.childElementCount === 0 ? el.textContent : "";
  mutate(key, (e) => { e.text = value; });
  return orig;
}

/* ────────────────────────────── Перетащите / Увеличить ────────────────────────────── */

function siblingRects(el) {
  const parent = el.parentElement;
  if (!parent) return [];
  const out = [];
  for (const child of parent.children) {
    if (child === el) continue;
    const r = child.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push({ left: r.left, top: r.top, width: r.width, height: r.height });
    if (out.length >= 40) break;
  }
  return out;
}

function beginDrag(el, e, kind, dir) {
  if (layoutLockedFor(el)) {
    const horizontalResize = kind === "resize" && /[ew]/.test(String(dir || ""));
    // Shift+Перетаскивание является явной операцией: позволяет перемещать заблокированные контейнеры, избегая“Shift Невозможно перетащить после выбора родителя”
    if (kind === "move" && e.shiftKey) { /* allow */ }
    else if (kind === "move" || horizontalResize) {
      toast("Ширина контейнера/Позиция заблокирована; высота по-прежнему регулируется (нажмите «Блокировка контейнера», чтобы разблокировать)", 2200);
      return;
    }
  }
  const key = elementKey(el);
  if (!key) return;
  const r = rectOf(el);
  const z = zoomFactor();
  const base = clone(S.pending[key] || S.overrides[key] || {});
  const origin = { x: base.box?.x || 0, y: base.box?.y || 0 };
  // Возможно, элемент был смещен: адсорбция должна основываться на «исходном положении без смещения». + Суммарное смещение рассчитывается, в противном случае оно будет прибавляться повторно. origin
  const baseRect = {
    left: r.left - origin.x * z,
    top: r.top - origin.y * z,
    width: r.width,
    height: r.height,
  };
  // Запишите исходный элемент inline transform: используется во время перетаскивания. inline(!important) Имейте это все в виду,
  // Не отвлекайтесь на стили страницы/сценарий затвердевания/Другие правила подавляют результат"Поле выбора следует за рукой, но элемент не перемещается."
  const origTf = el.style.getPropertyValue("transform");
  const origTfPrio = el.style.getPropertyPriority("transform");
  const origW = el.style.getPropertyValue("width");
  const origWPrio = el.style.getPropertyPriority("width");
  const origH = el.style.getPropertyValue("height");
  const origHPrio = el.style.getPropertyPriority("height");
  // inline(незаменимый) элемент transform Не эффективен → Перетащите сеанс"Синяя рамка следует за рукой, но элемент не перемещается.". 
  // Автоматически повышается при перетаскивании inline-block(Влияет только на способность смещения элемента и не меняет расположение символов).
  try {
    const cs = getComputedStyle(el);
    if (kind === "move" && cs.display === "inline") {
      el.style.setProperty("display", "inline-block", "important");
      S._inlinePromoted = S._inlinePromoted || new Set();
      S._inlinePromoted.add(el);
    }
  } catch { /* ignore */ }
  S.drag = {
    el, key, kind, dir, origTf, origTfPrio, origW, origWPrio, origH, origHPrio,
    startX: e.clientX, startY: e.clientY,
    rect: baseRect,
    moved: false, base,
    origin,
    zoom: z,
    w: px(el.style.width) ?? (r.width / z),
    h: px(el.style.height) ?? (r.height / z),
    alt: e.altKey,
  };
  // Общее перетаскивание с множественным выбором: запишите начальные точки других элементов в той же группе.
  try {
    if (S.multi && S.multi.length > 1 && S.multi.indexOf(el) >= 0) {
      S.drag.multi = S.multi
        .filter((m) => m && m.isConnected)
        .map((m) => {
          const mk = elementKey(m);
          if (!mk) return null;
          const mbase = clone(S.pending[mk] || S.overrides[mk] || {});
          return { el: m, key: mk, base: mbase, ox: (mbase.box && mbase.box.x) || 0, oy: (mbase.box && mbase.box.y) || 0 };
        })
        .filter(Boolean);
    }
  } catch (err) { /* ignore */ }
}

function onDragMove(e) {  const d = S.drag;
  if (!d) return;
  const dxRaw = e.clientX - d.startX;
  const dyRaw = e.clientY - d.startY;
  if (!d.moved && Math.hypot(dxRaw, dyRaw) < 3) return;
  d.moved = true;

  S.grid.objects = !e.altKey;

  const z = d.zoom || 1;
  if (d.kind === "move") {
    const gt = pageGuideTargets();
    const snapped = snapMove({
      rect: d.rect,
      dx: d.origin.x * z + dxRaw,
      dy: d.origin.y * z + dyRaw,
      grid: S.grid.size * z,
      useGrid: S.grid.on && !e.altKey,
      useObjects: S.grid.objects,
      threshold: 6,
      parent: d.el.parentElement ? rectOf(d.el.parentElement) : null,
      siblings: siblingRects(d.el),
      viewport: { width: window.innerWidth || document.documentElement.clientWidth, height: window.innerHeight || document.documentElement.clientHeight },
      guideX: gt.x.map((v) => v * z),
      guideY: gt.y.map((v) => v * z),
    });
    S.pending[d.key] = S.pending[d.key] || clone(d.base);
    S.pending[d.key].box = { ...(S.pending[d.key].box || {}), x: snapped.dx / z, y: snapped.dy / z };
    // Множественный выбор: другие элементы будут перемещаться с тем же смещением.
    if (d.multi && d.multi.length > 1) {
      const ddx = (snapped.dx - d.origin.x * z) / z;
      const ddy = (snapped.dy - d.origin.y * z) / z;
      for (const m of d.multi) {
        if (!m || m.key === d.key) continue;
        S.pending[m.key] = clone(S.pending[m.key] || m.base || {});
        S.pending[m.key].box = { ...(S.pending[m.key].box || {}), x: m.ox + ddx, y: m.oy + ddy };
      }
    }
    scheduleStyles();
    // Итог:inline !important Убедитесь, что перетаскивание будет следовать за рукой (восстановите его, когда оно будет завершено)/передан в таблицу стилей)
    try { d.el.style.setProperty("transform", "translate(" + (snapped.dx / z) + "px," + (snapped.dy / z) + "px)", "important"); } catch (err) { /* ignore */ }
    paintGuides(snapped.guides);
    paintOutline(d.el);
    try { paintMulti(); } catch (err) { /* ignore */ }
    return;
  }

  // Увеличить
  const dir = d.dir || "";
  const dxCss = dxRaw / z;
  const dyCss = dyRaw / z;
  let w = d.w;
  let h = d.h;
  if (dir.includes("e")) w = Math.max(8, d.w + dxCss);
  if (dir.includes("w")) w = Math.max(8, d.w - dxCss);
  if (dir.includes("s")) h = Math.max(8, d.h + dyCss);
  if (dir.includes("n")) h = Math.max(8, d.h - dyCss);
  if (e.shiftKey || lockAspect) {
    if (dir.includes("e") || dir.includes("w")) {
      const s = aspectSize(w, h, w, h, "w");
      h = s.height;
    } else {
      const s = aspectSize(w, h, w, h, "h");
      w = s.width;
    }
  }
  if (S.grid.on && !e.altKey) {
    w = Math.max(1, Math.round(w / S.grid.size) * S.grid.size);
    h = Math.max(1, Math.round(h / S.grid.size) * S.grid.size);
  }
  S.pending[d.key] = S.pending[d.key] || clone(d.base);
  S.pending[d.key].box = { ...(S.pending[d.key].box || {}), width: round(w, 1), height: round(h, 1) };
  S.pending[d.key].style = { ...(S.pending[d.key].style || {}), width: pxStr(w), height: pxStr(h) };
  scheduleStyles();
  try {
    d.el.style.setProperty("width", pxStr(w), "important");
    d.el.style.setProperty("height", pxStr(h), "important");
  } catch (err) { /* ignore */ }
  paintOutline(d.el);
  if (d.el.tagName === "CANVAS") syncCanvas(d.el, S.pending[d.key] || {});
  paintGuides([]);
}

function endDrag() {
  const d = S.drag;
  S.drag = null;
  paintGuides([]);
  if (!d) return;
  const after = S.pending[d.key];
  if (!d.moved) return;
  // Восстановить положение элемента при начале перетаскивания inline transform(Значение кармана во время перетаскивания не может быть сохранено)
  try {
    if (d.origTf) d.el.style.setProperty("transform", d.origTf, d.origTfPrio || "");
    else d.el.style.removeProperty("transform");
    if (d.origW) d.el.style.setProperty("width", d.origW, d.origWPrio || "");
    else d.el.style.removeProperty("width");
    if (d.origH) d.el.style.setProperty("height", d.origH, d.origHPrio || "");
    else d.el.style.removeProperty("height");
  } catch { /* ignore */ }
  if (JSON.stringify(d.base) !== JSON.stringify(after)) {
    pushHistory(d.key, d.base, S.pending[d.key] || {});
    updateDirty();
    if (d.el.tagName === "CANVAS") syncCanvas(d.el, after || {});
  }
}

function paintGuides(guides) {
  const gx = guides.find((g) => g.axis === "x");
  const gy = guides.find((g) => g.axis === "y");
  refs.guideX.style.display = gx ? "block" : "none";
  refs.guideY.style.display = gy ? "block" : "none";
  if (gx) { refs.guideX.style.left = `${gx.pos}px`; refs.guideX.dataset.kind = gx.kind || ""; }
  if (gy) { refs.guideY.style.top = `${gy.pos}px`; refs.guideY.dataset.kind = gy.kind || ""; }
}

/* ───────────── поля страницы / Руководства по макетам ───────────── */
const PAGE_GUIDE_KEY = "ve:pageGuides:" + (location.pathname || "/");
function loadPageGuides() {
  try {
    const raw = JSON.parse(localStorage.getItem(PAGE_GUIDE_KEY) || "null") || {};
    return {
      top: Math.max(0, Number(raw.top) || 0),
      right: Math.max(0, Number(raw.right) || 0),
      bottom: Math.max(0, Number(raw.bottom) || 0),
      left: Math.max(0, Number(raw.left) || 0),
      centerX: Boolean(raw.centerX),
      centerY: Boolean(raw.centerY),
      on: Boolean(raw.on),
    };
  } catch { return { top: 0, right: 0, bottom: 0, left: 0, centerX: false, centerY: false, on: false }; }
}
function pageGuides() {
  if (!S.pageGuides) S.pageGuides = loadPageGuides();
  return S.pageGuides;
}
function pageGuideTargets() {
  const g = pageGuides();
  const x = [], y = [];
  if (!g.on) return { x, y };
  // Используйте область просмотра макета (без полос прокрутки) вместо innerWidth: В противном случае центральная линия будет находиться примерно на одну ширину полосы прокрутки вправо.
  const vw = document.documentElement.clientWidth || innerWidth;
  const vh = document.documentElement.clientHeight || innerHeight;
  if (g.left > 0) x.push(g.left);
  if (g.right > 0) x.push(vw - g.right);
  if (g.centerX) x.push(vw / 2);
  if (g.top > 0) y.push(g.top);
  if (g.bottom > 0) y.push(vh - g.bottom);
  if (g.centerY) y.push(vh / 2);
  return { x, y };
}
function paintPageGuides() {
  const layer = ui("#pageGuides");
  if (!layer) return;
  const g = pageGuides();
  layer.dataset.on = g.on ? "1" : "0";
  if (!g.on) { layer.innerHTML = ""; return; }
  const vw = document.documentElement.clientWidth || innerWidth;
  const vh = document.documentElement.clientHeight || innerHeight;
  const parts = [];
  const add = (axis, pos, label) => {
    if (!Number.isFinite(pos) || pos < 0) return;
    const style = axis === "x" ? `left:${Math.round(pos)}px` : `top:${Math.round(pos)}px`;
    parts.push(`<i class="${axis}" style="${style}"></i>`);
  };
  if (g.left > 0) add("x", g.left, "L");
  if (g.right > 0) add("x", vw - g.right, "R");
  if (g.centerX) add("x", vw / 2, "C");
  if (g.top > 0) add("y", g.top, "T");
  if (g.bottom > 0) add("y", vh - g.bottom, "B");
  if (g.centerY) add("y", vh / 2, "C");
  layer.innerHTML = parts.join("");
}
function syncPageGuideInputs() {
  const g = pageGuides();
  const map = { gTop: g.top, gRight: g.right, gBottom: g.bottom, gLeft: g.left };
  for (const [id, v] of Object.entries(map)) { const el = ui("#" + id); if (el) el.value = String(v); }
  const cx = ui("#gCenterX"), cy = ui("#gCenterY");
  if (cx) cx.checked = g.centerX;
  if (cy) cy.checked = g.centerY;
}
function setPageGuides(patch) {
  S.pageGuides = { ...pageGuides(), ...patch };
  try { localStorage.setItem(PAGE_GUIDE_KEY, JSON.stringify(S.pageGuides)); } catch { /* ignore */ }
  paintPageGuides();
  syncPageGuideInputs();
}
function bindPageGuideUI() {
  const box = ui("#guideBox");
  if (box && !box.__veBound) {
    box.__veBound = true;
    box.addEventListener("click", (e) => {
      const b = e.target && e.target.closest ? e.target.closest("button[data-gact]") : null;
      if (!b) return;
      if (b.dataset.gact === "close") { box.hidden = true; return; }
      setPageGuides({ on: false });
    });
  }
  const bindNum = (id, key) => {
    const el = ui("#" + id);
    if (!el || el.__veBound) return;
    el.__veBound = true;
    el.addEventListener("input", () => setPageGuides({ [key]: Math.max(0, Number(el.value) || 0), on: true }));
  };
  bindNum("gTop", "top"); bindNum("gRight", "right"); bindNum("gBottom", "bottom"); bindNum("gLeft", "left");
  const cx = ui("#gCenterX"); if (cx && !cx.__veBound) { cx.__veBound = true; cx.addEventListener("change", () => setPageGuides({ centerX: cx.checked, on: true })); }
  const cy = ui("#gCenterY"); if (cy && !cy.__veBound) { cy.__veBound = true; cy.addEventListener("change", () => setPageGuides({ centerY: cy.checked, on: true })); }
  syncPageGuideInputs();
  paintPageGuides();
}
bindPageGuideUI();
/* Камера редактора: приближение/панорама всей страницы без изменения её вёрстки.
   Масштабируется только визуальный слой (body transform), интерфейс редактора остаётся обычного размера. */
var CAM_KEY = "ve:camera:" + (location.pathname || "/");
var cam = (function () {
  try {
    var saved = JSON.parse(localStorage.getItem(CAM_KEY) || "{}");
    var z = Number(saved.zoom);
    if (!(z >= 0.5 && z <= 3)) z = 1;
    return {
      zoom: z,
      x: z === 1 ? 0 : (Number(saved.x) || 0),
      y: z === 1 ? 0 : (Number(saved.y) || 0),
      hand: false,
      panning: false,
    };
  } catch (err) { return { zoom: 1, x: 0, y: 0, hand: false, panning: false }; }
})();
var __veBodyOrig = null;
function zoomFactor() { return cam.zoom || 1; }
function saveCamera() {
  try { localStorage.setItem(CAM_KEY, JSON.stringify({ zoom: cam.zoom, x: cam.x, y: cam.y })); } catch (err) { /* ignore */ }
}
function ensureCamCursorStyle() {
  try {
    if (document.getElementById("__ve_cam_style")) return;
    var st = document.createElement("style");
    st.id = "__ve_cam_style";
    st.textContent =
      ".ve-cam-hand, .ve-cam-hand *{cursor:grab!important}" +
      ".ve-cam-panning, .ve-cam-panning *{cursor:grabbing!important}";
    document.head.appendChild(st);
  } catch (err) { /* ignore */ }
}
function applyCamera(opts) {
  try {
    if (!__veBodyOrig) {
      __veBodyOrig = {
        tf: document.body.style.getPropertyValue("transform"),
        tfPrio: document.body.style.getPropertyPriority("transform"),
        origin: document.body.style.getPropertyValue("transform-origin"),
        originPrio: document.body.style.getPropertyPriority("transform-origin"),
      };
    }
    var idle = cam.zoom === 1 && cam.x === 0 && cam.y === 0;
    if (idle) {
      if (__veBodyOrig.tf) document.body.style.setProperty("transform", __veBodyOrig.tf, __veBodyOrig.tfPrio || "");
      else document.body.style.removeProperty("transform");
      if (__veBodyOrig.origin) document.body.style.setProperty("transform-origin", __veBodyOrig.origin, __veBodyOrig.originPrio || "");
      else document.body.style.removeProperty("transform-origin");
    } else {
      document.body.style.setProperty("transform-origin", "0 0", "important");
      document.body.style.setProperty("transform",
        "translate(" + cam.x + "px," + cam.y + "px) scale(" + cam.zoom + ")", "important");
    }
  } catch (err) { /* ignore */ }
  ensureCamCursorStyle();
  try { document.documentElement.classList.toggle("ve-cam-hand", Boolean(cam.hand)); } catch (err) { /* ignore */ }
  try { document.documentElement.classList.toggle("ve-cam-panning", Boolean(cam.panning)); } catch (err) { /* ignore */ }
  var lbl = ui("#zoomLabel");
  if (lbl) lbl.textContent = Math.round(cam.zoom * 100) + "%";
  var handBtn = ui('[data-act="cam-hand"]');
  if (handBtn) handBtn.dataset.active = cam.hand ? "1" : "0";
  saveCamera();
  try { if (S.selected) { paintOutline(S.selected); placePanelFor(S.selected); } } catch (err) { /* ignore */ }
  try { paintHover(null); } catch (err) { /* ignore */ }
  try { paintGrid(); } catch (err) { /* ignore */ }
  try { paintPageGuides(); } catch (err) { /* ignore */ }
  try { syncPinnedOverlays(); } catch (err) { /* ignore */ }
  if (!opts || !opts.silent) {
    try { toast("Масштаб: " + Math.round(cam.zoom * 100) + "%", 1000); } catch (err) { /* ignore */ }
  }
}
function setCameraZoom(z, cx, cy, opts) {
  z = Number(z);
  if (!isFinite(z)) z = 1;
  z = Math.max(0.5, Math.min(3, Math.round(z * 100) / 100));
  var px = (typeof cx === "number" && isFinite(cx)) ? cx : (window.innerWidth / 2);
  var py = (typeof cy === "number" && isFinite(cy)) ? cy : (window.innerHeight / 2);
  var ratio = z / cam.zoom;
  if (z === 1) {
    cam.x = 0;
    cam.y = 0;
  } else {
    cam.x = px - (px - cam.x) * ratio;
    cam.y = py - (py - cam.y) * ratio;
  }
  cam.zoom = z;
  applyCamera(opts);
}
function stepCameraZoom(delta) { setCameraZoom(cam.zoom + delta); }
function stepCameraZoomAt(delta, cx, cy) { setCameraZoom(cam.zoom + delta, cx, cy); }
function resetCamera() { cam.zoom = 1; cam.x = 0; cam.y = 0; applyCamera(); }
function toggleCameraHand() {
  cam.hand = !cam.hand;
  applyCamera();
  try { toast(cam.hand ? "Режим панорамы: тяните страницу мышью (Esc — выйти)" : "Режим выбора", 1600); } catch (err) { /* ignore */ }
}
function startCameraPan(e) {
  if (cam.panning) return;
  cam.panning = true;
  applyCamera({ silent: true });
  var sx = e.clientX, sy = e.clientY;
  var ox = cam.x, oy = cam.y;
  function move(ev) {
    cam.x = ox + (ev.clientX - sx);
    cam.y = oy + (ev.clientY - sy);
    applyCamera({ silent: true });
  }
  function up() {
    cam.panning = false;
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", up, true);
    applyCamera({ silent: true });
  }
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
}

/* Скрытие плавающих панелей редактора: состояние запоминается в localStorage */
var CHROME_KEY = "ve:chromeHidden";
var chromeHidden = (function () {
  try {
    var saved = JSON.parse(localStorage.getItem(CHROME_KEY) || "{}");
    return { stools: Boolean(saved && saved.stools), tb: Boolean(saved && saved.tb) };
  } catch (err) { return { stools: false, tb: false }; }
})();
function saveChromeState() {
  try { localStorage.setItem(CHROME_KEY, JSON.stringify(chromeHidden)); } catch (err) { /* ignore */ }
}
function syncChromeUI() {
  var stools = ui("#stools");
  if (stools) {
    if (chromeHidden.stools) stools.hidden = true;
    else if (stools.__veCanShow) stools.hidden = false;
  }
  if (refs.tb) refs.tb.hidden = !S.on || chromeHidden.tb;
  var restore = ui("#chromeRestore");
  if (restore) restore.hidden = !(S.on && !S.preview && (chromeHidden.stools || chromeHidden.tb));
}
function setChromeHidden(which, value) {
  if (which === "all") { chromeHidden.stools = Boolean(value); chromeHidden.tb = Boolean(value); }
  else if (which === "stools" || which === "tb") chromeHidden[which] = Boolean(value);
  saveChromeState();
  syncChromeUI();
}
function toggleChrome() {
  if (!S.on || S.preview) return;
  var hide = !(chromeHidden.stools || chromeHidden.tb);
  setChromeHidden("all", hide);
  try { toast(hide ? "Панели редактора скрыты (H — показать)" : "Панели редактора показаны", 1800); } catch (err) { /* ignore */ }
}
function bindStandaloneTools() {
  const bar = ui("#stools");
  if (!bar) return;
  const q = (() => { try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); } })();
  const isStandalone = q.get("ve_win") === "1" || Boolean(window.opener);
  if (!isStandalone) return;
  bar.__veCanShow = true;
  bar.hidden = false;
  syncChromeUI();
  refs.ui.classList.add("is-standalone");
  if (q.get("ve_tb") === "top") refs.ui.classList.add("tb-top");
  try { if (localStorage.getItem("ve:dark") === "1") refs.ui.classList.add("ve-dark"); } catch { /* ignore */ }
  const sendHost = (action) => {
    try {
      if (!window.opener) { toast("Этот инструмент необходимо открыть с «независимой страницы» на боковой панели.", 2200); return; }
      window.opener.postMessage({ source: "ve-standalone", action }, "*");
    } catch { /* ignore */ }
  };
  if (!bar.__veBound) {
    bar.__veBound = true;
    bar.addEventListener("click", (e) => {
      const b = e.target && e.target.closest ? e.target.closest("button[data-sact]") : null;
      if (!b) return;
      const act = b.dataset.sact;
      if (act === "align-left" || act === "align-centerX" || act === "align-right") { alignSelected(act); return; }
      if (act === "theme") {
        const dark = !refs.ui.classList.contains("ve-dark");
        refs.ui.classList.toggle("ve-dark", dark);
        try { localStorage.setItem("ve:dark", dark ? "1" : "0"); } catch { /* ignore */ }
        b.textContent = dark ? "Светлая" : "Тёмная";
        return;
      }
      if (act === "fixate") { sendHost("fixate"); return; }
      if (act === "styles") { sendHost("styles"); return; }
      if (act === "more") { const m = ui("#smenu"); if (m) m.hidden = !m.hidden; return; }
      if (act === "hide-stools") { setChromeHidden("stools", true); return; }
    });
  }
  const autosave = ui("#stAuto"), grid = ui("#stGrid"), objects = ui("#stObjects");
  if (autosave && !autosave.__veBound) {
    autosave.__veBound = true;
    autosave.checked = Boolean(S.autoSave);
    autosave.addEventListener("change", () => { try { setAutoSave(autosave.checked); } catch { S.autoSave = autosave.checked; } });
  }
  if (grid && !grid.__veBound) {
    grid.__veBound = true;
    grid.checked = Boolean(S.grid.on);
    grid.addEventListener("change", () => { S.grid.on = grid.checked; paintGrid(); });
  }
  if (objects && !objects.__veBound) {
    objects.__veBound = true;
    objects.checked = Boolean(S.grid.objects);
    objects.addEventListener("change", () => { S.grid.objects = objects.checked; });
  }
}
bindStandaloneTools();
(function bindChromeRestore() {
  const btn = ui("#chromeRestore");
  if (btn && !btn.__veBound) {
    btn.__veBound = true;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setChromeHidden("all", false);
    });
  }
})();

/* Перетаскивание левой панели компонентов по экрану */
function setDockPos(x, y, noSave) {
  var dock = ui("#leftDock");
  if (!dock) return;
  var r = dock.getBoundingClientRect();
  var w = r.width || 142;
  var h = r.height || 320;
  var maxX = Math.max(4, window.innerWidth - w - 4);
  var maxY = Math.max(4, window.innerHeight - h - 4);
  x = Math.max(4, Math.min(maxX, x));
  y = Math.max(4, Math.min(maxY, y));
  dock.style.left = x + "px";
  dock.style.top = y + "px";
  dock.setAttribute("data-moved", "1");
  if (!noSave) {
    try { localStorage.setItem("ve:dockPos", JSON.stringify({ x: x, y: y })); } catch (err) { /* ignore */ }
  }
}
function bindDockDrag() {
  var dock = ui("#leftDock");
  if (!dock || dock.__veDragBound) return;
  dock.__veDragBound = true;
  try {
    var saved = JSON.parse(localStorage.getItem("ve:dockPos") || "null");
    if (saved && isFinite(saved.x) && isFinite(saved.y)) setDockPos(Number(saved.x), Number(saved.y), true);
  } catch (err) { /* ignore */ }
  dock.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    if (dock.getAttribute("data-closed") === "1") return;
    var t = e.target;
    if (t && t.closest && t.closest("button, input, textarea, select, a, label")) return;
    e.preventDefault();
    e.stopPropagation();
    var r = dock.getBoundingClientRect();
    var sx = e.clientX, sy = e.clientY, ox = r.left, oy = r.top;
    dock.setAttribute("data-dragging", "1");
    function move(ev) {
      setDockPos(ox + ev.clientX - sx, oy + ev.clientY - sy, true);
    }
    function up() {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      dock.removeAttribute("data-dragging");
      var l = parseFloat(dock.style.left) || 0;
      var tp = parseFloat(dock.style.top) || 0;
      try { localStorage.setItem("ve:dockPos", JSON.stringify({ x: l, y: tp })); } catch (err) { /* ignore */ }
    }
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
  });
}
bindDockDrag();
window.addEventListener("resize", function () {
  try {
    var dock = ui("#leftDock");
    if (dock && dock.getAttribute("data-moved") === "1") {
      var l = parseFloat(dock.style.left) || 0;
      var tp = parseFloat(dock.style.top) || 0;
      setDockPos(l, tp, true);
    }
  } catch (err) { /* ignore */ }
});
try {
  const gbtn = ui("#guideBtn");
  if (gbtn && !gbtn.__veBound) {
    gbtn.__veBound = true;
    gbtn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      const box = ui("#guideBox");
      if (!box) return;
      box.hidden = !box.hidden;
      if (!box.hidden) setPageGuides({ on: true });
    });
  }
} catch { /* ignore */ }
window.addEventListener("resize", () => { try { paintPageGuides(); } catch { /* ignore */ } });

/* ────────────────────────────── Редактирование текста на месте ────────────────────────────── */

function startEditing(el) {
  if (!isTextEl(el)) {
    var leaf = primaryTextLeaf(el);
    if (leaf && isTextEl(leaf)) {
      el = leaf;
      try { select(el); } catch (err) { /* ignore */ }
    } else {
      if (el && el.childElementCount > 0) toast("В этом элементе есть подэлементы, дважды щелкните текст внутри.");
      else toast("Этот элемент не является текстом");
      return;
    }
  }
  const key = elementKey(el);
  if (!key) return;
  ensureSnapshot(el);
  ensureOrig(el);
  S.editing = { el, key, orig: textOf(el) };
  el.setAttribute("contenteditable", "plaintext-only");
  el.style.setProperty("outline", "1px dashed #2f5cff", "important");
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  document.addEventListener("keydown", onEditKey, true);
}

function stopEditing(save = true) {
  const ed = S.editing;
  if (!ed) return;
  S.editing = null;
  document.removeEventListener("keydown", onEditKey, true);
  const el = ed.el;
  el.removeAttribute("contenteditable");
  el.style.removeProperty("outline");
  const value = textOf(el);
  if (save && value !== ed.orig) {
    ensureSnapshot(el);
    writeText(el, value);
    mutate(ed.key, (e) => { e.text = value; e.__orig = ed.orig; });
    toast("Текст был изменен, не забудьте сохранить его.");
  } else if (!save) {
    writeText(el, ed.orig);
  } else {
    writeText(el, value);
  }
  refs.panel.hidden = false;
  select(el);
}

function onEditKey(e) {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); stopEditing(false); }
  if (e.key === "Enter" && !e.shiftKey && !e.metaKey) {
    e.preventDefault();
    e.stopPropagation();
    stopEditing(true);
  }
}

/* ────────────────────────────── Сохранить ────────────────────────────── */

function buildOps() {
  const ops = [];
  for (const [key, entry] of Object.entries(S.pending)) {
    const base = S.overrides[key] || {};
    if (!Object.keys(entry).length) { ops.push({ type: "reset", key }); continue; }
    if (entry.__overlay) { ops.push({ type: "overlay", key, node: entry.__overlay }); continue; }
    const style = {};
    const keys = new Set([...Object.keys(base.style || {}), ...Object.keys(entry.style || {})]);
    for (const p of keys) {
      const a = base.style?.[p] ?? null;
      const b = entry.style?.[p] ?? null;
      if (a !== b) style[p] = b;
    }
    if (Object.keys(style).length) ops.push({ type: "style", key, props: style });
    if ((entry.image ?? null) !== (base.image ?? null)) {
      ops.push({ type: "image", key, value: entry.image ?? "", box: entry.imageBox || null });
    }
    if ((entry.blockText ?? null) !== (base.blockText ?? null)) {
      ops.push({ type: "blockText", key, value: entry.blockText ?? "", orig: base.blockText ?? "" });
    }
    if ((entry.text ?? null) !== (base.text ?? null)) {
      ops.push({ type: "text", key, value: entry.text ?? "", orig: entry.__orig ?? base.text ?? "" });
    }
    const attrs = {};
    const akeys = new Set([...Object.keys(base.attrs || {}), ...Object.keys(entry.attrs || {})]);
    for (const a of akeys) {
      if ((base.attrs?.[a] ?? null) !== (entry.attrs?.[a] ?? null)) attrs[a] = entry.attrs?.[a] ?? null;
    }
    if (Object.keys(attrs).length) ops.push({ type: "attrs", key, props: attrs });
    if (JSON.stringify(entry.box || null) !== JSON.stringify(base.box || null)) ops.push({ type: "box", key, box: entry.box || { x: 0, y: 0 } });
    if (Boolean(entry.hidden) !== Boolean(base.hidden)) ops.push({ type: "hide", key, hidden: Boolean(entry.hidden) });
  }
  for (const key of S.removedKeys) ops.push({ type: "reset", key });
  return ops;
}

/** Восстановите страницу в исходное состояние: очистите наложение сервера. + местный призыв + История памяти, затем обновить */
async function resetAll() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("ve:draft:") || k.startsWith("ve:pending:"))) {
        try { localStorage.removeItem(k); } catch { /* ignore */ }
      }
    }
  } catch { /* ignore */ }
  try {
    await fetch(`${API}/replace-overrides`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ve-token": TOKEN },
      body: JSON.stringify({ overrides: {}, label: "reset-all" }),
    });
  } catch { /* Игнорировать, он может остаться после обновления */ }
  try {
    S.pending = {};
    S.overrides = {};
    HIST.steps = [];
    HIST.ptr = -1;
    try { await fetch(`${API}/steps-replace`, { method: "POST", headers: { "Content-Type": "application/json", "x-ve-token": TOKEN }, body: JSON.stringify({ steps: [] }) }); } catch { /* ignore */ }
  } catch { /* ignore */ }
  toast("Все изменения удалены, исходная страница восстанавливается.…", 1500);
  setTimeout(() => { try { location.reload(); } catch { /* ignore */ } }, 400);
}

function cssUnitOf(el, prop) {
  try {
    const classify = (v) => {
      const s = String(v || "");
      if (!s) return "auto";
      if (/var\(|clamp\(|min\(|max\(|calc\(|%|vw|vh|vmin|vmax|rem|em|fr|ch|ex/.test(s)) return "ratio";
      if (/px/.test(s)) return "px";
      return "auto";
    };
    const inline = el.style && el.style.getPropertyValue(prop);
    if (inline) return classify(inline);
    let value = "";
    const walk = (rules) => {
      for (const rule of rules) {
        try {
          if (rule.type === 1 && rule.selectorText && rule.style) {
            if (el.matches(rule.selectorText)) {
              const v = rule.style.getPropertyValue(prop);
              if (v) value = v;
            }
          } else if (rule.cssRules) walk(rule.cssRules);
        } catch { /* ignore */ }
      }
    };
    for (const sheet of document.styleSheets) {
      try { if (sheet.cssRules) walk(sheet.cssRules); } catch { /* ignore */ }
    }
    return classify(value);
  } catch { return "auto"; }
}

async function save(opts = {}) {
  const silent = Boolean(opts === true || (opts && opts.silent));
  if (S.saving) return { ok: false, busy: true };
  const ops = buildOps();
  try {
    const vw = window.innerWidth, vh = window.innerHeight;
    for (const op of ops) {
      if (!op || !op.key) continue;
      const el = resolve(op.key);
      const p = el && el.parentElement;
      op.ref = { vw, vh, pw: p ? p.clientWidth : 0, ph: p ? p.clientHeight : 0 };
      op.ref.units = {
        width: el ? cssUnitOf(el, "width") : "auto",
        height: el ? cssUnitOf(el, "height") : "auto",
        "font-size": el ? cssUnitOf(el, "font-size") : "auto",
      };
    }
  } catch { /* ignore */ }
  if (!ops.length) { if (!silent) toast("Нет изменений для сохранения"); return { ok: true, empty: true }; }
  S.saving = true;
  if (!silent) toast("Сохранение…", 6000);
  try {
    const res = await fetch(`${API}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ve-token": TOKEN },
      body: JSON.stringify({ ops, auto: silent ? 1 : 0 }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Сохранить не удалось");
    S.lastSave = data;
    S.overrides = data.overrides || { ...S.overrides, ...S.pending };
    if (!silent) {
      // Ручное сохранение = Размещение сцены: очистите слои, которые необходимо сохранить, и историю отмены (состояние перед сохранением больше нельзя отменить).
      S.pending = {};
      S.removedKeys.clear();
      // Примечание: неясна история отмены. —— Все еще доступно после сохранения Ctrl+Z Вернитесь в состояние перед сохранением (нажмите «Сохранить» еще раз, чтобы разместить заказ)
      clearDraft();
    }
    updateDirty();
    const n = data.applied?.length || ops.length;
    if (silent) {
      try { S.lastAutoSig = autoSaveSignature(); } catch { /* ignore */ }
      S.lastAutoSaveAt = Date.now();
      const hm = new Date().toTimeString().slice(0, 5);
      toast(`Автоматически сохраняется ${n} Меняйтесь везде · ${hm}`, 1600);
    } else {
      toast(`Сохранено ${n} Меняйтесь везде${data.backupId ? ` · резервное копирование ${data.backupId}` : ""}${data.wroteContent ? " · Файл содержимого записан обратно" : ""}`, 3200);
      if (data.wroteContent) console.info("[ve] Текст был записан обратно " + (BOOT.contentJson || "content.json"));
    }
    return { ok: true, data };
  } catch (err) {
    if (silent) {
      console.warn("[ve] Не удалось выполнить автосохранение (игнорируется, в следующий раз при внесении изменений повторим попытку):", err && err.message);
    } else {
      toast(`Сохранить не удалось:${err.message}`, 4000);
    }
    return { ok: false, error: String(err.message || err) };
  } finally {
    S.saving = false;
  }
}

/* ────────────────────── Автосохранение / Черновой кэш ──────────────────────
 * Цель: Даже если вы что-то измените и забудете нажать «Сохранить», это не потеряется.
 * 1) Автосохранение: Оставьте примерно на после внесения изменений 2 Секунды, все пройдет автоматически save()(написать overrides.json, сервер выполняет ротацию резервных копий как обычно)
 * 2) Кэш черновиков: изменения записываются в реальном времени localStorage(разделенные путем к странице), обновить/Автоматическое восстановление слоя для сохранения после сбоя.
 * 3) Закрыть страницу/При переходе на фон: сначала запишите черновик, а потом используйте его keepalive Пожалуйста, постарайтесь сохранить его один раз.
 */
const AUTO_KEY = "ve:autoSave";
const DRAFT_KEY = "ve:draft:" + location.pathname;
// Номер сборки, прилагаемый к странице (<meta name="ve-build">): Как только страница обновится, старый черновик станет недействителен.
// избегать"Я изменил исходный код, но после его обновления он был перезаписан последним несохраненным черновиком."
const PAGE_BUILD = (() => {
  try {
    const m = document.querySelector('meta[name="ve-build"]');
    return m ? (m.getAttribute("content") || "") : "";
  } catch { return ""; }
})();
const DRAFT_TTL = 7 * 24 * 3600 * 1000;
const AUTO_DELAY = 2200;
let autoTimer = 0;
let draftTimer = 0;

function autoSaveEnabled() {
  return false;
}

function setAutoSave(on) {
  S.autoSave = false;
  try { localStorage.setItem(AUTO_KEY, "0"); } catch { /* ignore */ }
  updateQuickState();
  if (on) toast("Сохранение только вручную: нажмите «Сохранить».", 2400);
}

/** Отпечаток текущего слоя, который необходимо сохранить (используется для определения наличия несохраненных изменений). */
function autoSaveSignature() {
  try { return JSON.stringify(S.pending || {}); } catch { return ""; }
}

function scheduleAutoSave() {
  /* Автосохранение отключено: изменения попадают в проект только по кнопке «Сохранить». */
}

async function autoSaveNow() {
  /* Автосохранение отключено. */
}

function writeDraft() {
  /* Черновой кэш отключён: несохранённые изменения не восстанавливаются автоматически. */
}

function scheduleDraft() {
  clearTimeout(draftTimer);
}

function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
}

function readDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || !d.pending || !Object.keys(d.pending).length) return null;
    // Номер конструкции страницы изменился: этот черновик основан на старой странице и должен быть удален напрямую (в противном случае старый стиль будет использован на обновленной странице).
    if (PAGE_BUILD && String(d.build || "") !== PAGE_BUILD) {
      localStorage.removeItem(DRAFT_KEY);
      return null;
    }
    if (Date.now() - (d.at || 0) > DRAFT_TTL) { localStorage.removeItem(DRAFT_KEY); return null; }
    return d;
  } catch { return null; }
}

/** Обновить / После сбоя восстановить последние несохраненные изменения обратно на сохраняемый слой (количество изменений будет отображаться на панели) */
function restoreDraft() {
  return false;
}

/** Закрыть страницу/Постарайтесь сохраниться один раз при переключении в фоновый режим (keepalive, успех не гарантирован; черновик полный) */
function flushAutoSave() {
  /* Автосохранение отключено: закрытие вкладки ничего не записывает без кнопки «Сохранить». */
}

function bindAutoSaveLifecycle() {
  /* Автосохранение и черновики отключены: только ручное сохранение. */
}

/* ────────────────────────────── Отменить / Повторить ────────────────────────────── */

function undo() {
  const e = S.history.undo();
  if (!e) { toast("Нет отменяемых действий"); return; }
  restoreKey(e.key, e.before);
  S.history.pushRedo?.(e);
}

function restoreKey(key, snapshot) {
  if (snapshot && Object.keys(snapshot).length) S.pending[key] = clone(snapshot);
  else delete S.pending[key];
  refreshStylesheet();
  const el = resolve(key);
  const entry = entryOf(key);
  if (el) {
    if (entry) applyDom(key, entry);
    else {
      // Вернитесь в состояние «без перезаписи»: замените исходный текст/блокировать текст/недвижимость возвращена
      const orig = S.orig[key];
      if (orig) {
        if (orig.text != null && isTextEl(el)) writeText(el, orig.text);
        else if (orig.blockText && orig.blockText.trim()) {
          try { writeBlockText(el, orig.blockText); } catch { /* ignore */ }
        }
        for (const [a, v] of Object.entries(orig.attrs || {})) {
          try { el.setAttribute(a, v); } catch { /* ignore */ }
        }
      }
    }
  }
  if (S.selected && elementKey(S.selected) === key) {
    fillPanel(S.selected, key);
    try { S.appliedText = (ui("#tContent") && ui("#tContent").value) || ""; S.draftDirty = false; } catch { /* ignore */ }
  }
  updateDirty();
}

/** Принудительно установить эффективный слой страницы в целевое состояние (нижняя строка:applyStateOf Результат также гарантированно будет правильным, даже если есть внутреннее исключение) */
function forceApplyState(state) {
  try {
    const want = (state && state.entries) || {};
    const cur = effState().entries;
    let same = false;
    try { same = JSON.stringify(cur) === JSON.stringify(want); } catch { same = false; }
    if (same) return;
    applyStateOf(state);
  } catch (e) { console.warn("[ve] Принудительное воспроизведение не удалось", e); }
}

function doUndo() {
  try {
    if (!HIST.steps.length) { toast("Отменяемых действий пока нет (измените один раз)", 1600); return; }
    if (HIST.ptr <= 0) { toast("Это уже самый первый шаг", 1200); return; }
    const from = HIST.ptr;
    HIST.ptr -= 1;
    // Если в истории есть последовательные одинаковые состояния, продолжайте прыгать вперед."действительно другой"этот шаг
    while (HIST.ptr > 0 && stateEquals(HIST.steps[HIST.ptr].state, HIST.steps[HIST.ptr + 1].state)) HIST.ptr -= 1;
    // Необходимо отключить после отзыва"объединить окна", иначе первое изменение после отмены будет объединено со старым шагом (и старая ветка не будет обрезана)
    S.mergeStep = null;
    try { postHistoryState(); } catch { /* ignore */ }
    recAdd("undo", { from: from + 1, to: HIST.ptr + 1, keys: Object.keys(S.pending || {}) });
    const targetState = HIST.steps[HIST.ptr] && HIST.steps[HIST.ptr].state;
    applyStateOf(targetState);
    forceApplyState(targetState);
    try { persistSteps(); } catch { /* ignore */ }
    recAdd("undo-applied", { ptr: HIST.ptr + 1, pendingKeys: Object.keys(S.pending || {}), dom: Object.keys(S.pending || {}).slice(0, 10).map((k) => ({ key: k, dom: recDomSnap(k) })) });
    toast("Отозван (нет. " + (HIST.ptr + 1) + "/" + HIST.steps.length + " шаги)", 1200);
  } catch (err) {
    console.error("[ve] Отменить не удалось", err);
    toast("Отменить не удалось:" + String((err && err.message) || err), 2600);
  }
}
function doRedo() {
  try {
    if (HIST.ptr >= HIST.steps.length - 1) { toast("Больше никаких действий для повторения", 1200); return; }
    HIST.ptr += 1;
    while (HIST.ptr < HIST.steps.length - 1 && stateEquals(HIST.steps[HIST.ptr].state, HIST.steps[HIST.ptr - 1].state)) HIST.ptr += 1;
    S.mergeStep = null;
    try { postHistoryState(); } catch { /* ignore */ }
    recAdd("redo", { to: HIST.ptr + 1, keys: Object.keys(S.pending || {}) });
    const targetState2 = HIST.steps[HIST.ptr] && HIST.steps[HIST.ptr].state;
    applyStateOf(targetState2);
    forceApplyState(targetState2);
    try { persistSteps(); } catch { /* ignore */ }
    recAdd("redo-applied", { ptr: HIST.ptr + 1, pendingKeys: Object.keys(S.pending || {}), dom: Object.keys(S.pending || {}).slice(0, 10).map((k) => ({ key: k, dom: recDomSnap(k) })) });
    toast("Переделано (Нет. " + (HIST.ptr + 1) + "/" + HIST.steps.length + " шаги)", 1200);
  } catch (err) {
    console.error("[ve] Повторить не удалось", err);
    toast("Повторить не удалось:" + String((err && err.message) || err), 2600);
  }
}
void undo;

/* ────────────────────────────── Изображение / SVG ────────────────────────────── */

function filePicker(accept) {
  return new Promise((resolveP) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.display = "none";
    document.body.appendChild(input);
    input.addEventListener("change", () => {
      const f = input.files?.[0] || null;
      input.remove();
      resolveP(f);
    });
    input.addEventListener("cancel", () => { input.remove(); resolveP(null); });
    input.click();
  });
}

async function upload(file) {
  const res = await fetch(`${API}/upload?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "x-ve-token": TOKEN },
    body: file,
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || "Загрузка не удалась");
  return data.url;
}

async function replaceImage() {
  const el = S.selected;
  if (!el) return;
  ensureSnapshot(el);
  const key = elementKey(el);
  const file = await filePicker("image/*");
  if (!file) return;
  try {
    const url = await upload(file);
    if (el.tagName === "IMG") {
      mutate(key, (e) => { e.attrs = { ...(e.attrs || {}), src: url }; });
    } else {
      // значок / SVG / Любой элемент: замените его изображением и сохраните исходный размер пространства.
      const r = el.getBoundingClientRect();
      mutate(key, (e) => { e.image = url; e.imageBox = { width: Math.round(r.width), height: Math.round(r.height) }; });
      replaceWithImage(el, url, r);
    }
    toast("Заменено картинками, не забудьте сохранить");
  } catch (err) { toast(`Не удалось изменить изображение:${err.message}`, 4000); }
}

/** Замените любой элемент на <img>(Сохранить размер/местоположение) */
function replaceWithImage(el, src, rect) {
  if (!el || !el.parentElement) return;
  const img = document.createElement("img");
  img.setAttribute("src", src);
  img.style.width = Math.round(rect.width) + "px";
  img.style.height = Math.round(rect.height) + "px";
  img.style.objectFit = "contain";
  img.style.display = "inline-block";
  img.dataset.veReplaced = "1";
  el.replaceWith(img);
}

async function insertImage() {
  const file = await filePicker("image/*");
  if (!file) return;
  try {
    const url = await upload(file);
    addOverlayNode("img", { src: url });
  } catch (err) { toast(`Вставка не удалась:${err.message}`, 4000); }
}

/** Создайте новую панель. Нажмите кнопку закрепления слева, чтобы сначала выйти из панели, и заполните 1~2 ключевая информация, сохраните ее перед вставкой */
function openCreate(kind) {
  const titles = { text: "Новый текст", image: "Создать новую картинку", svg: "Новый SVG", three: "Новый Three.js холст", nav: "Создать новую панель навигации", button: "Новая кнопка", card: "Создать новую карту", divider: "Создать новую разделительную линию", pagelink: "Создать ссылку на новую страницу", hero: "Новый Hero блокировать" };
  S.createKind = kind;
  ui("#createTitle").textContent = titles[kind] || "Новый";
  const fields = [];
  const row = (label, id, ph, type) => '<div class="ve-row"><label>' + label + '</label><' + (type === "textarea" ? "textarea" : 'input type="text"') + ' id="' + id + '" placeholder="' + ph + '"></' + (type === "textarea" ? "textarea" : "input") + "></div>";
  if (kind === "text") fields.push(row("Содержимое", "crText", "хочуВставленный текст", "textarea"));
  if (kind === "image") fields.push(row("Адрес изображения", "crSrc", "URL Или оставьте поле пустым и выберите файл"));
  if (kind === "svg") fields.push(row("SVG Исходный код", "crSvg", "<svg …>", "textarea"));
  if (kind === "three") fields.push('<p class="ve-hint">После сохранения вставьте кусок 3D Холст (может получить доступ к сайту three автоматически отображается).</p>');
  if (kind === "nav") fields.push(row("Элементы навигации (через запятую)", "crNav", "Главная,Кейсы,Технологии,Процесс,Контакты"));
  if (kind === "button") fields.push(row("Текст кнопки", "crBtn", "Текст кнопки"));
  if (kind === "card") { fields.push(row("Название", "crCardTitle", "Заголовок карточки")); fields.push(row("Описание", "crCardDesc", "Описание карточки", "textarea")); }
  if (kind === "divider") fields.push('<div class="ve-row"><label>направление</label><select id="crDivDir"><option value="h">Горизонтальная линия</option><option value="v">Вертикальная линия</option></select></div>');
  if (kind === "hero") { fields.push(row("Название", "crHeroTitle", "пусть AI Опубликуйте рукопись и позвольте людям закончить ее")); fields.push(row("субтитры", "crHeroSub", "Объяснение в одно предложение")); fields.push(row("Текст кнопки", "crHeroCta", "Начать")); }
  if (kind === "pagelink") {
    const plPages = Array.isArray(S.pages) ? S.pages.filter((p) => p && p.path) : [];
    const plOpts = plPages.map((p) => '<option value="' + String(p.path).replace(/"/g, "&quot;") + '">' + String(p.title || p.path).replace(/</g, "&lt;") + '(' + String(p.path) + ')</option>').join("");
    fields.push('<div class="ve-row"><label>целевая страница</label><select id="crLinkTarget">' + plOpts + '<option value="__custom__">Свой URL…</option></select></div>');
    fields.push(row("Свой URL(Используется, когда выше выбрано «Пользовательский»)", "crLinkUrl", "/about.html или https://…"));
    fields.push(row("текст ссылки", "crLinkText", "Например: О нас"));
    fields.push('<p class="ve-hint">После сохранения вставьте кнопку ссылки и перетащите позицию; используйте его для перехода между несколькими страницами.</p>');
  }
  fields.push('<p class="ve-hint">После сохранения страница будет немедленно вставлена, и откроется правая панель для продолжения настройки.</p>');
  ui("#createFields").innerHTML = fields.join("");
  ui("#createModal").hidden = false;
  try { const first = ui("#createFields").querySelector("input,textarea"); if (first) first.focus(); } catch { /* ignore */ }
}

function createSave() {
  const kind = S.createKind;
  const val = (id) => { const el = ui("#" + id); return el ? String(el.value || "").trim() : ""; };
  const done = () => { const m = ui("#createModal"); if (m) m.hidden = true; };
  const afterInsert = (el) => { done(); if (el) select(el); };
  try {
    if (kind === "text") {
      const text = val("crText") || "новый текст";
      const key = "overlay:ov" + Math.random().toString(36).slice(2, 8);
      const node = { id: key.slice(8), tag: "text", attrs: { text, color: "#E2DBC8", size: 24 }, x: 60, y: 160, width: 320, height: 60, z: 950 };
      initOverlayPin(node);
      S.pending[key] = { __overlay: node };
      afterInsert(renderOverlay(key, node));
      updateDirty();
    } else if (kind === "image") {
      const src = val("crSrc");
      const insert = (url) => {
        const key = "overlay:ov" + Math.random().toString(36).slice(2, 8);
        const node = { id: key.slice(8), tag: "img", attrs: { src: url }, x: 60, y: 140, width: 320, height: 200, z: 950 };
        initOverlayPin(node);
        S.pending[key] = { __overlay: node };
        afterInsert(renderOverlay(key, node));
        updateDirty();
      };
      if (src) insert(src);
      else filePicker("image/*").then((f) => (f ? upload(f).then(insert).catch((e) => toast("Вставка не удалась:" + e.message, 3000)) : done()));
    } else if (kind === "svg") {
      const html = val("crSvg") || '<svg width="160" height="160" viewBox="0 0 24 24" fill="none" stroke="#E2DBC8" stroke-width="1.5"><circle cx="12" cy="12" r="9"/></svg>';
      const key = "overlay:ov" + Math.random().toString(36).slice(2, 8);
      const node = { id: key.slice(8), tag: "div", attrs: { html }, x: 60, y: 150, width: 200, height: 200, z: 950 };
      initOverlayPin(node);
      S.pending[key] = { __overlay: node };
      afterInsert(renderOverlay(key, node));
      updateDirty();
    } else if (kind === "three") {
      done();
      insertThreeScene();
    } else if (kind === "hero") {
      done();
      insertPreset("hero", { title: val("crHeroTitle") || "пусть AI Опубликуйте рукопись и позвольте людям закончить ее", sub: val("crHeroSub") || "После внесения изменений разместите их прямо на рынке, обновите и готовый продукт готов.", cta: val("crHeroCta") || "Начать" });
    } else if (kind === "pagelink") {
      const selEl = ui("#crLinkTarget");
      let href = selEl ? String(selEl.value || "") : "";
      if (!href || href === "__custom__") href = val("crLinkUrl");
      href = String(href || "").trim();
      if (!href) { toast("Пожалуйста, выберите целевую страницу или заполните ее URL", 1800); return; }
      if (!/^(https?:|\/|#|[\w.-]+\/|\.\/)/i.test(href)) href = "/" + href.replace(/^\/+/, "");
      const text = val("crLinkText") || href;
      const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const inner = '<a href="' + escHtml(href) + '" style="display:inline-block;padding:12px 20px;border:1px solid currentColor;border-radius:999px;text-decoration:none;color:inherit;font:inherit">' + escHtml(text) + "</a>";
      const linkKey = "overlay:ov" + Math.random().toString(36).slice(2, 8);
      const linkNode = { id: linkKey.slice(8), tag: "div", attrs: { html: inner }, x: 60, y: 200, width: 200, height: 52, z: 950 };
      initOverlayPin(linkNode);
      S.pending[linkKey] = { __overlay: linkNode };
      afterInsert(renderOverlay(linkKey, linkNode));
      updateDirty();
      toast("Вставленная ссылка на страницу: перетащите в нужное место.", 2200);
    } else {
      const params = {};
      if (kind === "nav") params.items = (val("crNav") || "Главная,Кейсы,Технологии,Процесс,Контакты").split(/[,, ]/).map((x) => x.trim()).filter(Boolean);
      if (kind === "button") params.text = val("crBtn") || "Текст кнопки";
      if (kind === "card") { params.title = val("crCardTitle") || "Заголовок карточки"; params.desc = val("crCardDesc") || "Описание карточки"; }
      if (kind === "divider") params.dir = val("crDivDir") === "v" ? "v" : "h";
      done();
      insertPreset(kind, params);
    }
  } catch (e) {
    toast("Новое создание не удалось:" + (e.message || e), 3600);
  }
}

/** компонент по умолчанию HTML Генерировать (параметризация: изменить параметры и выполнить повторный рендеринг)
 * Примечание. При сохранении сервер сохраняет только overlay Поле белого списка (id/tag/attrs/x/y/width/height/z),
 * Так что поставь preset/params/style/pin/rotate кодировать в HTML из data-ve-meta внутри,
 * Сохранить вот так → Настройки не потеряются после обновления (читать см. migrateOverlayPreset).
 */
function presetMeta(node, preset) {
  try {
    const meta = {
      preset,
      params: (node && node.params) || {},
      style: (node && node.style) || {},
      pin: (node && node.pin) || "auto",
      rotate: (node && node.rotate) || 0,
      baseScroll: (node && node.baseScroll) || 0,
    };
    return ' data-ve-meta="' + encodeURIComponent(JSON.stringify(meta)) + '"';
  } catch { return ""; }
}

function presetHtml(node) {
  const p = (node && node.params) || {};
  const s = (node && node.style) || {};
  const pad = s.pad != null ? s.pad : 14;
  const radius = s.radius != null ? s.radius : 12;
  const bg = s.bg || "rgba(20,30,24,.72)";
  const color = s.color || "#E2DBC8";
  const gap = p.gap != null ? p.gap : 28;
  const preset = node && node.preset;
  const meta = presetMeta(node, preset);
  if (preset === "nav") {
    const items = Array.isArray(p.items) && p.items.length ? p.items : ["Домашняя страница", "Дело", "Мастерство", "процесс", "Контакт"];
    const links = items.map((x) => '<a style="color:inherit;text-decoration:none;cursor:pointer">' + String(x || "").replace(/</g, "&lt;") + "</a>").join("");
    return "<div" + meta + ' style="display:flex;align-items:center;justify-content:center;gap:' + gap + 'px;height:100%;padding:0 ' + pad + 'px;font:500 13px/1 Inter,system-ui,sans-serif;color:' + color + ";background:" + bg + ";backdrop-filter:blur(10px);border-radius:" + radius + 'px;letter-spacing:.06em;border:1px solid rgba(226,219,200,.22);box-shadow:0 8px 24px rgba(0,0,0,.25)">' + links + "</div>";
  }
  if (preset === "button") {
    const label = p.text || "Текст кнопки";
    return "<div" + meta + ' style="display:flex;align-items:center;justify-content:center;height:100%;padding:0 ' + pad + "px;background:" + bg + ";border-radius:" + radius + "px;color:" + color + ';font:600 13px/1 Inter,system-ui,sans-serif;cursor:pointer">' + String(label).replace(/</g, "&lt;") + "</div>";
  }
  if (preset === "card") {
    const title = p.title || "Заголовок карточки";
    const desc = p.desc || "Вот текст описания карты, который можно изменить напрямую.";
    return "<div" + meta + ' style="height:100%;box-sizing:border-box;padding:' + pad + "px;border-radius:" + radius + "px;background:" + bg + ";border:1px solid rgba(226,219,200,.18);color:" + color + ';font:13px/1.6 Inter,system-ui,sans-serif;backdrop-filter:blur(8px)"><div style="font-size:16px;font-weight:600;margin-bottom:8px">' + String(title).replace(/</g, "&lt;") + '</div><div style="opacity:.78">' + String(desc).replace(/</g, "&lt;") + "</div></div>";
  }
  if (preset === "hero") {
    const title = String(p.title || "пусть AI Опубликуйте рукопись и позвольте людям закончить ее").replace(/</g, "&lt;");
    const sub = String(p.sub || "").replace(/</g, "&lt;");
    const cta = String(p.cta || "Начать").replace(/</g, "&lt;");
    return "<div" + meta + ' style="height:100%;box-sizing:border-box;padding:' + (pad + 18) + "px;border-radius:" + radius + "px;background:linear-gradient(135deg,rgba(12,20,16,.96),rgba(24,40,32,.92));color:" + color + ';display:flex;flex-direction:column;justify-content:center;gap:12px;font-family:Inter,system-ui,sans-serif"><div style="font:800 clamp(22px,3vw,40px)/1.1 Inter,system-ui,sans-serif;letter-spacing:-.03em">' + title + '</div><div style="opacity:.7;font-size:13px;line-height:1.7;max-width:80%">' + sub + '</div><div style="margin-top:6px"><span style="display:inline-block;padding:10px 18px;border-radius:999px;background:' + color + ';color:#0b1220;font-weight:700;font-size:12px">' + cta + "</span></div></div>";
  }
  if (preset === "divider") {
    const thick = Math.max(1, Math.round(Number(p.thick) || 2));
    // Цвет заливки: один цвет (цвет линии)/ Градиент (тот же набор, что и для текста) --ve-grad описание см. core.mjs)
    let bg = color;
    if (p.fill === "grad" && p.grad) {
      const g = parseGradSpec(p.grad);
      if (g) bg = gradCss(g);
    }
    if (p.dir === "v") {
      return "<div" + meta + ' style="width:100%;height:100%;display:flex;justify-content:center"><div style="width:' + thick + 'px;height:100%;background:' + bg + '"></div></div>';
    }
    return "<div" + meta + ' style="width:100%;height:100%;display:flex;align-items:center"><div style="width:100%;height:' + thick + 'px;background:' + bg + '"></div></div>';
  }
  return "";
}

function refreshPresetEl(key, node) {
  try {
    const el = [...refs.stage.querySelectorAll(".ve-ins")].find((n) => n.dataset.veOverlay === key);
    if (!el) return;
    const html = presetHtml(node);
    node.attrs = { ...(node.attrs || {}), html };
    el.innerHTML = html;
    if (node.style && node.style.opacity != null) el.style.opacity = String(node.style.opacity);
    updateDirty();
  } catch { /* ignore */ }
}

/** Общие настройки компонентов: структурированные параметры, детали можно изменять в реальном времени на панели. */
function insertPreset(kind, extraParams) {
  const base = {
    nav: { w: 720, h: 46, x: 24, y: 24, params: { items: ["Домашняя страница", "Дело", "Мастерство", "процесс", "Контакт"], gap: 28 } },
    button: { w: 180, h: 44, x: 40, y: 160, params: { text: "Текст кнопки" } },
    card: { w: 300, h: 160, x: 40, y: 200, params: { title: "Заголовок карточки", desc: "Вот текст описания карты, который можно изменить напрямую." } },
    divider: { w: 360, h: 16, x: 40, y: 240, params: { dir: "h", thick: 2, fill: "solid" } },
    hero: { w: 760, h: 360, x: 40, y: 120, params: { title: "пусть AI Опубликуйте рукопись и позвольте людям закончить ее", sub: "После внесения изменений разместите их прямо на рынке, обновите и готовый продукт готов.", cta: "Начать" } },
  }[kind];
  if (!base) return;
  const vertical = kind === "divider" && extraParams && extraParams.dir === "v";
  // По умолчанию он попадает в текущий выбранный контейнер (визуально в тот же контейнер) и запоминает контейнер как точку привязки.
  let targetEl = S.selected;
  try {
    if (targetEl && targetEl.__veOverlayId) targetEl = null;
    if (targetEl && (isTextEl(targetEl) || targetEl.childElementCount === 0)) targetEl = targetEl.parentElement;
    if (targetEl && targetEl.closest && targetEl.closest("#__ve_host")) targetEl = null;
  } catch { targetEl = null; }
  let px = base.x, py = base.y;
  let pw = base.w, ph = base.h;
  let refKey = "";
  try {
    if (targetEl) {
      const tr = rectOf(targetEl);
      px = Math.round(tr.left + 20);
      py = Math.round(tr.top + 20);
      pw = Math.max(120, Math.min(base.w, Math.round(tr.width - 40)));
      ph = base.h;
      refKey = elementKey(targetEl) || "";
    }
  } catch { /* ignore */ }
  const id = "ov" + Math.random().toString(36).slice(2, 8);
  const key = `overlay:${id}`;
  const node = {
    id, preset: kind, params: { ...base.params, ...(extraParams || {}) },
    style: { pad: kind === "nav" ? 20 : 18, radius: kind === "divider" ? 0 : 12, bg: kind === "card" ? "rgba(12,20,16,.86)" : "rgba(12,20,16,.92)", color: "#E2DBC8", opacity: 1 },
    attrs: { html: "" },
    tag: "div",
    x: px, y: py,
    width: vertical ? 16 : pw,
    height: vertical ? 240 : ph,
    z: 1200,
    pin: "auto",
    refKey,
  };
  if (targetEl) toast("Создано в текущем контейнере:" + layerLabelOf(targetEl), 1600);
  initOverlayPin(node);
  node.attrs.html = presetHtml(node);
  S.pending[key] = { __overlay: node };
  const freshEl = renderOverlay(key, node);
  S.dockOverlayKey = key;
  updateDirty();
  select(freshEl);
  clearNativeSelection();
  const names = { nav: "Навигация", button: "Кнопка", card: "Карточка", divider: vertical ? "вертикальная разделительная линия" : "Разделитель" };
  toast("вставлен" + (names[kind] || "Компонент") + ": Параметры можно настроить прямо на правой панели, и изменения вступят в силу немедленно.", 2800);
}

/** Вставить Three.js 3D Холст (есть на сайте) three Прямой доступ, когда придет время, в противном случае вернитесь 2D Заполнитель) */
async function insertThreeScene() {
  const key = "overlay:three" + Math.random().toString(36).slice(2, 7);
  const id = "three" + Math.random().toString(36).slice(2, 7);
  const node = { id, tag: "div", attrs: { html: '<canvas style="display:block;width:100%;height:100%"></canvas>' }, x: 60, y: 160, width: 420, height: 260, z: 960 };
  initOverlayPin(node);
  S.dockOverlayKey = key;
  S.pending[key] = { __overlay: node };
  const el = renderOverlay(key, node);
  updateDirty();
  select(el);
  const canvas = el.querySelector("canvas");
  if (!canvas) return;
  try {
    const THREE = await import(/* @vite-ignore */ new URL("/node_modules/three/build/three.module.js", location.origin).href);
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 10);
    camera.position.z = 2.6;
    const geo = new THREE.IcosahedronGeometry(0.9, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xE2DBC8, wireframe: true, transparent: true, opacity: 0.9 });
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);
    const fit = () => {
      const w = el.clientWidth || 420;
      const h = el.clientHeight || 260;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    fit();
    try { new ResizeObserver(fit).observe(el); } catch { /* ignore */ }
    const tick = () => {
      if (!el.isConnected) return;
      mesh.rotation.x += 0.006;
      mesh.rotation.y += 0.01;
      renderer.render(scene, camera);
      requestAnimationFrame(tick);
    };
    tick();
    toast("вставлен Three.js Холст (перетаскиваемый)/увеличить)", 2600);
  } catch (e) {
    // Нет прямой загрузки сайта three:Нарисуй 2D Разместите заполнитель, чтобы позже было легче получить код.
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = el.clientWidth * dpr;
      canvas.height = el.clientHeight * dpr;
      ctx.scale(dpr, dpr);
      const g = ctx.createLinearGradient(0, 0, el.clientWidth, el.clientHeight);
      g.addColorStop(0, "#19261d");
      g.addColorStop(1, "#2f4436");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, el.clientWidth, el.clientHeight);
      ctx.strokeStyle = "rgba(226,219,200,.55)";
      ctx.beginPath();
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * Math.PI * 2;
        ctx.lineTo(el.clientWidth / 2 + Math.cos(a) * 60, el.clientHeight / 2 + Math.sin(a) * 60);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = "#E2DBC8";
      ctx.font = "600 12px Inter, system-ui, sans-serif";
      ctx.fillText("Three.js Контейнеры (можно получить доступ к существующим на сайте) three)", 14, 22);
    }
    toast("вставлен 3D Холст заполнителя (сайт не отображается) three Модуль, код можно добавить позже)", 3200);
  }
}

/** Вставка левой док-станции: удалите слой, добавленный док-станцией последним, чтобы убедиться, что существует только один. */
function clearDockOverlay() {
  try {
    const key = S.dockOverlayKey;
    if (!key) return;
    const el = [...refs.stage.querySelectorAll(".ve-ins")].find((n) => n.dataset.veOverlay === key);
    if (el) el.remove();
    if (S.pending[key]) delete S.pending[key];
    if (S.overlays && S.overlays[key]) delete S.overlays[key];
    S.dockOverlayKey = "";
    if (S.ovEl && S.ovEl.dataset && S.ovEl.dataset.veOverlay === key) S.ovEl = null;
  } catch { /* ignore */ }
}

function addOverlayNode(tag, attrs, opts = {}) {
  const id = "ov" + Math.random().toString(36).slice(2, 8);
  const key = `overlay:${id}`;
  const node = {
    id, tag, attrs,
    x: opts.x != null ? opts.x : 40,
    y: opts.y != null ? opts.y : 120,
    width: opts.width != null ? opts.width : 320,
    height: opts.height != null ? opts.height : 200,
    z: opts.z != null ? opts.z : 900,
    refKey: opts.refKey || "",
    pin: "auto",
  };
  if (!opts.refKey) initOverlayPin(node);
  S.pending[key] = { __overlay: node };
  const freshEl = renderOverlay(key, node);
  if ((opts && opts.dock) || S.dockInserting) { S.dockOverlayKey = key; S.dockInserting = false; }
  updateDirty();
  select(freshEl);
  clearNativeSelection();
  if (node.tag === "text") {
    const ovText = ui("#ovText");
    if (ovText) { ovText.focus(); ovText.select(); }
    toast("Текст вставлен: теперь вы можете напрямую изменить содержимое.", 2600);
  } else if (node.tag === "svg") {
    const ovSvg = ui("#ovSvg");
    if (ovSvg) ovSvg.focus();
    toast("SVG Вставлено: исходный код можно изменить напрямую. / Перетащите / Изменить размер", 2600);
  } else {
    toast("Изображение вставлено: перетащите его, чтобы отрегулировать положение; дважды щелкните изображение, чтобы изменить изображение", 3000);
  }
}

/** Очистить родное выделение браузера (при перетаскивании компонентов они будут загрязняться «перетаскиванием выделения», которое визуально выглядит как синяя рамка на всей странице) */
function clearNativeSelection() {
  try { const sel = window.getSelection(); if (sel) sel.removeAllRanges(); } catch { /* ignore */ }
}

function renderOverlay(key, node) {
  // Сохраняется только один из тех же компонентов DOM(Повторный рендеринг оставит «остаточные изображения»)
  [...refs.stage.querySelectorAll(".ve-ins")].filter((n) => n.dataset.veOverlay === key).forEach((n) => n.remove());
  // Совместимость с историческими компонентами: вставленные ранее узлы разделительной линии не preset, нажмите HTML Только после добавления функций можно использовать специальную панель.
  migrateOverlayPreset(node);
  const hasHtml = Boolean(node.attrs && typeof node.attrs.html === "string" && node.attrs.html.trim());
  const tag = node.tag === "text" ? "text" : node.tag === "img" && !hasHtml ? "img" : "div";
  const el = document.createElement(tag);
  el.className = "ve-ins";
  el.dataset.veOverlay = key;
  el.__veOverlayId = node.id;
  if (tag === "img") {
    el.setAttribute("src", node.attrs?.src || "");
    el.style.objectFit = "cover";
  } else if (tag === "text") {
    el.textContent = node.attrs?.text || "новый текст";
    el.style.color = node.attrs?.color || "#111";
    el.style.fontSize = (node.attrs?.size || 24) + "px";
    el.style.fontWeight = "600";
    el.style.whiteSpace = "pre-wrap";
    el.style.lineHeight = "1.3";
  } else {
    el.innerHTML = node.attrs?.html || "";
  }
  el.style.position = "absolute";
  placeOverlayEl(el, node);
  try { syncAutoOverlays(); } catch { /* ignore */ }
  el.style.rotate = node.rotate ? `${Math.round(Number(node.rotate))}deg` : "";
  el.draggable = false;
  // Компонент перетаскивания: запретите поведение по умолчанию, иначе он вызовет в браузере функцию «перетащить и выбрать текст страницы».→ Выбрать все страницы + синее остаточное изображение
  el.addEventListener("dragstart", (e) => e.preventDefault());
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    try { const sel = window.getSelection(); if (sel) sel.removeAllRanges(); } catch { /* ignore */ }
    select(el);
    const start = { x: e.clientX, y: e.clientY, l: parseFloat(el.style.left), t: parseFloat(el.style.top) };
    const dragging = editOverlayNode(el); // Сохраненные компоненты сначала копируются в слой для сохранения, а затем сохраняются после перетаскивания.
    const move = (ev) => {
      let nx = start.l + ev.clientX - start.x;
      let ny = start.t + ev.clientY - start.y;
      if (S.grid.on && !ev.altKey) {
        nx = Math.round(nx / S.grid.size) * S.grid.size;
        ny = Math.round(ny / S.grid.size) * S.grid.size;
      }
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
      if (dragging) {
        dragging.x = nx;
        // page Режим сохраняет координаты документа (Прокручивать со страницей);screen Mode — это координаты области просмотра.
        dragging.y = ny + (overlayPin(dragging) === "page" ? (window.scrollY || 0) : 0);
      }
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      try { const sel = window.getSelection(); if (sel) sel.removeAllRanges(); } catch { /* ignore */ }
      updateDirty();
      try { if (S.ovEl === el) fillOverlayPanel(el); } catch { /* ignore */ }
      // Перетащите флажок/Вставьте поле наведения обратно на новое место, чтобы не оставлять остаточное изображение пунктирной линии на старом месте.
      try { if (S.selected === el) paintOutline(el); } catch { /* ignore */ }
      try { paintHover(null); } catch { /* ignore */ }
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  });
  el.addEventListener("dblclick", (e) => {
    e.preventDefault();
    e.stopPropagation();
    select(el);
    const info = overlayEntry(el);
    if (!info) return;
    if (info.node.tag === "text") {
      const ovText = ui("#ovText");
      if (ovText) { ovText.focus(); ovText.select(); }
    } else if (info.node.tag === "img") {
      overlayReplaceImage();
    } else {
      const ovSvg = ui("#ovSvg");
      if (ovSvg) ovSvg.focus();
    }
  });
  refs.stage.appendChild(el);
  return el;
}

function applyOverlays(overrides) {
  for (const [key, entry] of Object.entries(overrides)) {
    if (entry?.__overlay) renderOverlay(key, entry.__overlay);
  }
}

async function pasteSvg() {
  const el = S.selected;
  if (el) ensureSnapshot(el);
  const key = el && elementKey(el);
  const code = await askText({ title: "Заменить на SVG", placeholder: "Вставить <svg> Исходный код" });
  if (!code || !key) return;
  if (!/^\s*<svg[\s>]/i.test(code)) { toast("Это не похоже на SVG Исходный код"); return; }
  mutate(key, (e) => { e.attrs = { ...(e.attrs || {}), html: code }; });
  if (el.tagName.toLowerCase() === "svg") {
    el.outerHTML = code;
    toast("SVG Заменено (Примечание:outerHTML После замены элементы необходимо выбирать заново)");
  } else {
    addOverlayNode("svg", { html: code });
  }
  updateDirty();
}

/* ────────────────────────────── AI ────────────────────────────── */

function pageContext() {
  const anchors = [];
  const walk = (el, depth) => {
    if (depth > 7 || anchors.length > 80) return;
    const tag = el.tagName.toLowerCase();
    if (SKIP_TAGS.has(el.tagName) || el === host) return;
    const text = el.childElementCount === 0 ? (el.textContent || "").trim() : "";
    const key = elementKey(el);
    if (key && (text || ["img", "canvas", "svg", "video"].includes(tag))) {
      anchors.push(`${key} | ${tag} | ${text.slice(0, 40) || el.getAttribute("src") || ""}`);
    }
    for (const c of el.children) walk(c, depth + 1);
  };
  walk(document.body, 0);
  return anchors.join("\n");
}

function selectionInfo() {
  const el = S.selected;
  if (!el) return null;
  const key = elementKey(el);
  if (!key) return null;
  const entry = entryOf(key) || {};
  return {
    key,
    tag: el.tagName.toLowerCase(),
    text: (el.textContent || "").trim().slice(0, 200),
    rect: rectOf(el),
    styles: {
      fontSize: cs(el, "font-size"), fontWeight: cs(el, "font-weight"),
      color: cs(el, "color"), lineHeight: cs(el, "line-height"),
    },
    override: entry,
  };
}

const AI_COMP_REFS = {
  glass: `<div class="glass-card"><h3>Title</h3><p>Description</p><button>Action</button></div><style>.glass-card{padding:24px;border-radius:20px;background:rgba(255,255,255,.16);backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.28);box-shadow:0 18px 50px rgba(20,40,90,.16)}</style>`,
  hover: `<button class="fx-btn">Get started</button><style>.fx-btn{border:0;border-radius:999px;padding:12px 22px;background:#2563eb;color:#fff;font-weight:700;transition:transform .18s ease,box-shadow .18s ease}.fx-btn:hover{transform:translateY(-2px);box-shadow:0 12px 28px rgba(37,99,235,.35)}</style>`,
  reveal: `<div class="reveal">Content</div><style>.reveal{opacity:0;transform:translateY(16px);transition:opacity .7s ease,transform .7s cubic-bezier(.16,.84,.3,1)}.reveal.in{opacity:1;transform:none}</style>`,
  grad: `<h2 class="grad-text">Gradient title</h2><style>.grad-text{font-size:clamp(28px,4vw,56px);font-weight:800;background:linear-gradient(90deg,#2563eb,#7c3aed);-webkit-background-clip:text;background-clip:text;color:transparent}</style>`,
  card: `<div class="card-grid"><article class="card"><h3>One</h3><p>Description</p></article><article class="card"><h3>Two</h3><p>Description</p></article></div><style>.card-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:16px}.card{padding:20px;border:1px solid #e6ebf4;border-radius:16px;background:#fff}</style>`,
};
function openAiComp() {
  const m = ui("#aiCompModal"); if (!m) return;
  m.hidden = false;
  const hint = ui("#aiCompHint"); if (hint) hint.textContent = "";
  const res = ui("#aiCompResult"); if (res) { res.hidden = true; res.textContent = ""; }
  const act = ui("#aiCompActions"); if (act) act.hidden = true;
}
async function aiCompRun() {
  const prompt = ui("#aiCompPrompt") ? String(ui("#aiCompPrompt").value || "").trim() : "";
  if (!prompt) { ui("#aiCompHint").textContent = "Сначала напишите предложение о том, какой компонент вы хотите создать."; return; }
  const refKey = ui("#aiCompRef") ? ui("#aiCompRef").value : "";
  const reference = AI_COMP_REFS[refKey] || "";
  let context = "";
  try {
    const target = S.selected && !S.selected.__veOverlayId ? (isTextEl(S.selected) ? S.selected.parentElement : S.selected) : null;
    if (target) context = "Текущий контейнер:" + layerLabelOf(target) + "\n" + target.outerHTML.slice(0, 2500);
  } catch { /* ignore */ }
  ui("#aiCompHint").textContent = "Создание…";
  try {
    const res = await fetch(`${API}/ai-html`, { method: "POST", headers: { "Content-Type": "application/json", "x-ve-token": TOKEN }, body: JSON.stringify({ instruction: prompt, reference, context }) });
    const data = await res.json();
    if (!res.ok || !data.ok) { ui("#aiCompHint").textContent = data.error || "Сборка не удалась"; return; }
    const out = ui("#aiCompResult"); out.hidden = false; out.textContent = data.html;
    ui("#aiCompActions").hidden = false;
    ui("#aiCompHint").textContent = "После создания вставьте его в текущий контейнер после подтверждения.";
  } catch (e) { ui("#aiCompHint").textContent = "Что-то пошло не так:" + (e.message || e); }
}
function aiCompInsert() {
  const code = ui("#aiCompResult") ? String(ui("#aiCompResult").textContent || "").trim() : "";
  if (!code) { toast("Пока нет кода для вставки", 1400); return; }
  let target = S.selected && !S.selected.__veOverlayId ? (isTextEl(S.selected) ? S.selected.parentElement : S.selected) : null;
  let x = 40, y = 120, w = 520, h = 320, refKey = "";
  try {
    if (target) {
      const r = rectOf(target);
      x = Math.round(r.left + 16); y = Math.round(r.top + 16);
      w = Math.max(240, Math.round(r.width - 32)); h = 320;
      refKey = elementKey(target) || "";
    }
  } catch { /* ignore */ }
  addOverlayNode("div", { html: code }, { x, y, width: w, height: h, refKey, dock: true });
  const m = ui("#aiCompModal"); if (m) m.hidden = true;
  toast("Компонент вставлен, перетащите его в подходящее место и сохраните.", 2600);
}

async function aiRun() {
  const instruction = ui("#aiInput").value.trim();
  if (!instruction) { refs.aiHint.textContent = "Сначала напишите предложение о том, что вы хотите изменить."; return; }
  refs.aiHint.textContent = "Создание…";
  refs.aiActions.hidden = true;
  try {
    const scope = ui("#aiScope").value;
    const res = await fetch(`${API}/ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ve-token": TOKEN },
      body: JSON.stringify({
        instruction,
        selection: scope === "selection" ? selectionInfo() : null,
        context: scope === "page" ? pageContext() : "",
        history: Object.keys(S.pending),
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      refs.aiHint.textContent = data.error || "Сборка не удалась";
      if (data.needsConfig) refs.aiHint.innerHTML = data.error + ' <a href="#" data-act="ai-settings">Перейти в настройки</a>';
      return;
    }
    S.aiOps = data.ops || [];
    if (!S.aiOps.length) { refs.aiHint.textContent = data.note || "AI Я не думаю, что какие-либо изменения нужны."; return; }
    refs.aiResult.hidden = false;
    refs.aiResult.innerHTML = S.aiOps.map((op) => {
      const k = op.key.replace(/^(id|sel):/, "").slice(0, 42);
      if (op.type === "style") return `<div><span class="t">Стиль</span> ${k} · ${Object.entries(op.props).map(([a, b]) => a + ":" + b).join(" ")}</div>`;
      if (op.type === "text") return `<div><span class="t">Текст</span> ${k} → ${String(op.value).slice(0, 40)}</div>`;
      if (op.type === "attrs") return `<div><span class="t">Свойства</span> ${k} · ${Object.keys(op.props).join(",")}</div>`;
      if (op.type === "box") return `<div><span class="t">Размеры</span> ${k} · ${op.box.width}×${op.box.height}</div>`;
      return `<div><span class="t">${op.type}</span> ${k}</div>`;
    }).join("");
    refs.aiActions.hidden = false;
    refs.aiHint.textContent = data.note || `Сгенерировано ${S.aiOps.length} Операция, применить после подтверждения.`;
  } catch (err) {
    refs.aiHint.textContent = `Ошибка:${err.message}`;
  }
}

function applyOpsLocal(ops) {
  for (const op of ops || []) {
    try { const el = op && op.key ? resolve(op.key) : null; if (el) ensureSnapshot(el); } catch { /* ignore */ }
  }
  let n = 0;
  for (const op of ops || []) {
    const key = op && op.key;
    if (!key) continue;
    if (op.type === "style") mutate(key, (e) => { e.style = { ...(e.style || {}), ...op.props }; });
    else if (op.type === "text") mutate(key, (e) => { e.text = op.value; if (e.__orig === undefined) { const el = resolve(key); e.__orig = el && isTextEl(el) ? textOf(el) : ""; } });
    else if (op.type === "attrs") mutate(key, (e) => { e.attrs = { ...(e.attrs || {}), ...op.props }; });
    else if (op.type === "box") mutate(key, (e) => { e.box = { ...(e.box || {}), ...op.box }; });
    else if (op.type === "hide") mutate(key, (e) => { e.hidden = Boolean(op.hidden); });
    else if (op.type === "overlay" && op.node && typeof op.node === "object") {
      // Добавить новый слой: написать pending слой и немедленно визуализируйте (AI/agent выпущено"Добавить элементы"Иди сюда)
      S.pending[key] = { ...(S.pending[key] || {}), __overlay: op.node };
      try {
        const stale = [...refs.stage.querySelectorAll(".ve-ins")].filter((el) => el.dataset.veOverlay === key);
        for (const el of stale) el.remove();
      } catch { /* ignore */ }
      renderOverlay(key, op.node);
      updateDirty();
    }
    else continue;
    n += 1;
  }
  return n;
}

function aiApply() {
  if (!S.aiOps?.length) return;
  const n = applyOpsLocal(S.aiOps);
  S.aiOps = null;
  refs.aiModal.hidden = true;
  refs.aiResult.hidden = true;
  refs.aiActions.hidden = true;
  refs.aiHint.textContent = "";
  toast(`AI Изменено ${n} , нажмите «Сохранить» после подтверждения.`);
}

/** Синхронизировать внешний вид кнопки быстрого доступа */
function updateQuickState() {
  try { renderLayerTree(); } catch { /* ignore */ }
  try { const lb = ui("#locksBtn"); if (lb) lb.textContent = lockContainers ? "🔒 Блокировка контейнера" : "🔓 Блокировка контейнера"; } catch { /* ignore */ }
  try {
    const tbtn = refs.quick && refs.quick.querySelector('[data-act="text-mode"]');
    if (tbtn) tbtn.dataset.on = S.textMode ? "1" : "0";
  } catch { /* ignore */ }
  if (!refs.quick) return;
  const el = S.selected;
  const btnHide = refs.quick.querySelector('[data-act="quick-hide"]');
  const btnFlash = refs.quick.querySelector('[data-act="quick-flash"]');
  if (btnHide) {
    const entry = el ? entryOf(elementKey(el)) : null;
    btnHide.textContent = entry && entry.hidden ? "👁 Отображение" : "👁 Скрыть";
  }
  if (btnFlash) btnFlash.dataset.on = S.flashOn ? "1" : "0";
  const btnAuto = refs.quick.querySelector('[data-act="toggle-autosave"]');
  if (btnAuto) {
    btnAuto.dataset.on = S.autoSave ? "1" : "0";
    btnAuto.title = S.autoSave
      ? "Автосохранение включено: измените время простоя прибл. 2 Автоматическое сохранение в проект за считанные секунды (нажмите, чтобы закрыть)"
      : "Автосохранение отключено: не забудьте нажать «Сохранить» после внесения изменений (нажмите, чтобы открыть)";
  }
}

/** Срезать на один уровень вверх или вниз в стеке кандидатов */
function cyclePick(dir) {
  if (!S.pickStack.length) {
    const el = S.selected;
    if (!el) return;
    const r = rectOf(el);
    pickStack(r.left + r.width / 2, r.top + Math.min(12, r.height / 2));
  }
  if (!S.pickStack.length) return;
  S.pickIndex = (S.pickIndex + dir + S.pickStack.length) % S.pickStack.length;
  const next = S.pickStack[S.pickIndex];
  if (next) {
    select(next);
    toast("был сокращен до " + (S.pickIndex + 1) + "/" + S.pickStack.length + " Слой:" + next.tagName.toLowerCase(), 1400);
  }
}

/* ─────────────────── Встроено плагином хоста: выбор поля + postMessage Соглашение ─────────────────── */

const PARENT = window.parent !== window ? window.parent : null;

function postToParent(type, payload = {}) {
  if (!PARENT) return;
  try { PARENT.postMessage({ __ve: "evt", type, ...payload }, "*"); } catch { /* Игнорировать при пересечении доменов */ }
}

function normRect(x0, y0, x1, y1) {
  return { left: Math.min(x0, x1), top: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
}

function paintMarquee(r) {
  if (!r || r.width < 1) { refs.marquee.style.display = "none"; return; }
  refs.marquee.style.display = "block";
  refs.marquee.style.left = `${r.left}px`;
  refs.marquee.style.top = `${r.top}px`;
  refs.marquee.style.width = `${r.width}px`;
  refs.marquee.style.height = `${r.height}px`;
}

function intersectsBox(a, b) {
  return a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
}

/** Выбор кадра: соберите самые глубокие элементы области (сначала листья), key с ключевыми стилями */
function collectInRect(marqueeRect) {
  const pool = document.querySelectorAll("[data-ve-id]");
  const nodes = pool.length ? [...pool] : [...document.body.querySelectorAll("*")];
  const hits = [];
  for (const el of nodes) {
    if (!el || el === host || el.closest?.("#__ve_host")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
    if (!intersectsBox(marqueeRect, r)) continue;
    hits.push({ el, rect: r, cs });
  }
  const leaves = hits.filter((h) => !hits.some((o) => o !== h && h.el.contains(o.el)));
  const list = (leaves.length ? leaves : hits).slice(0, 30);
  return list
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)
    .map(({ el, rect, cs }) => {
      const key = elementKey(el);
      if (!key) return null;
      return {
        key,
        tag: el.tagName.toLowerCase(),
        text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
        rect: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
        style: { fontSize: cs.fontSize, fontWeight: cs.fontWeight, color: cs.color, lineHeight: cs.lineHeight },
      };
    })
    .filter(Boolean);
}

/** Скриншот области выбора кадра: сначала сделайте ее читабельной canvas Нарисуй это и постарайся изо всех сил foreignObject растеризация DOM */
async function captureRegion(r) {
  try {
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const out = document.createElement("canvas");
    out.width = Math.round(w * dpr);
    out.height = Math.round(h * dpr);
    const ctx = out.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);

    // ① читаемый canvas(2D/WebGL): Обрезка и рисование непосредственно в соответствии с видимой областью.
    for (const cv of document.querySelectorAll("canvas")) {
      const cr = cv.getBoundingClientRect();
      if (cr.width < 1 || cr.height < 1) continue;
      const x = Math.max(cr.left, r.left);
      const y = Math.max(cr.top, r.top);
      const x2 = Math.min(cr.right, r.left + w);
      const y2 = Math.min(cr.bottom, r.top + h);
      if (x2 <= x || y2 <= y) continue;
      try {
        const sx = (x - cr.left) * (cv.width / cr.width);
        const sy = (y - cr.top) * (cv.height / cr.height);
        const sw = (x2 - x) * (cv.width / cr.width);
        const sh = (y2 - y) * (cv.height / cr.height);
        ctx.drawImage(cv, sx, sy, sw, sh, x - r.left, y - r.top, x2 - x, y2 - y);
      } catch { /* Если не можете прочитать, пропустите. */ }
    }

    // ② DOM Растеризация (лучшая попытка: встраивание в стиле того же источника) foreignObject)
    try {
      const docW = document.documentElement.clientWidth;
      const docH = Math.max(document.documentElement.clientHeight, document.body.scrollHeight);
      const clone = document.body.cloneNode(true);
      clone.querySelectorAll("script,link,iframe,canvas").forEach((n) => n.remove());
      let css = "";
      for (const sheet of document.styleSheets) {
        try { css += [...sheet.cssRules].map((rule) => rule.cssText).join("\n"); } catch { /* Междоменный пропуск */ }
      }
      const holder = document.createElement("div");
      holder.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
      holder.style.cssText = "margin:0;padding:0;width:" + docW + "px;min-height:" + docH + "px;background:#fff";
      const st = document.createElement("style");
      st.textContent = css;
      holder.appendChild(st);
      holder.appendChild(clone);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + docW + '" height="' + docH + '">' +
        '<foreignObject x="0" y="0" width="' + docW + '" height="' + docH + '">' +
        new XMLSerializer().serializeToString(holder) +
        "</foreignObject></svg>";
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      });
      ctx.drawImage(img, Math.round(r.left), Math.round(r.top), w, h, 0, 0, w, h);
    } catch { /* Резерв canvas результаты версии */ }

    return out.toDataURL("image/png");
  } catch { return ""; }
}

function startMarquee() {
  if (S.marquee) return;
  S.marquee = true;
  if (!S.on) setMode();
  document.documentElement.style.cursor = "crosshair";
  toast("Перетащите рамку, чтобы захватить этот фрагмент (Esc Отмена)", 2600);
  const down = (e) => {
    if (insideEditor(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev) => paintMarquee(normRect(x0, y0, ev.clientX, ev.clientY));
    const up = (ev) => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointerdown", down, true);
      refs.marquee.style.display = "none";
      S.marquee = false;
      const r = normRect(x0, y0, ev.clientX, ev.clientY);
      if (r.width < 6 || r.height < 6) { postToParent("marquee", { items: [] }); return; }
      const items = collectInRect(r);
      S.marqueeItems = items;
      document.documentElement.style.cursor = "";
      postToParent("marquee", { items, rect: r });
      captureRegion(r).then((dataUrl) => {
        if (dataUrl) postToParent("shot", { dataUrl, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } });
      });
      toast(`Перехваченная территория (${items.length} элементы)`, 1800);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
  };
  document.addEventListener("pointerdown", down, true);
  const onEsc = (e) => {
    if (e.key !== "Escape") return;
    if (S.group) { exitGroup(); toast("Покинул группу", 1200); }
    S.marquee = false;
    document.documentElement.style.cursor = "";
    refs.marquee.style.display = "none";
    window.removeEventListener("keydown", onEsc, true);
    postToParent("marquee", { items: [], cancelled: true });
  };
  window.addEventListener("keydown", onEsc, true);
}

function onParentMessage(e) {
  const d = e.data;
  if (!d || d.__ve !== "cmd") return;
  const type = d.type;
  if (type === "ping") postToParent("pong", { href: location.href });
  else if (type === "theme-query") reportTheme();
  else if (type === "enter-marquee") startMarquee();
  else if (type === "exit-marquee") { S.marquee = false; refs.marquee.style.display = "none"; }
  else if (type === "apply-ops") {
    const n = applyOpsLocal(d.ops || []);
    postToParent("applied", { count: n, ops: d.ops || [] });
    toast(`AI Изменено ${n} в, подтвердите и сохраните`, 2200);
  } else if (type === "save") {
    save().then((r) => postToParent("saved", { result: r }));
  } else if (type === "select") {
    const el = d.key ? resolve(d.key) : null;
    if (el) select(el);
    postToParent("selected", { key: d.key || null, ok: Boolean(el) });
  } else if (type === "dock-set") {
    try {
      const dock = shadow.querySelector(".ve-left");
      if (dock) {
        const closed = Boolean(d && d.closed);
        dock.setAttribute("data-closed", closed ? "1" : "0");
          try { if (window.__veDockTabSync) window.__veDockTabSync(); } catch { /* ignore */ }
        try { localStorage.setItem("ve:dockClosed", closed ? "1" : "0"); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  } else if (type === "rec-start") { recStart(); }
  else if (type === "rec-stop") { recStop(); }
  else if (type === "layers-list") {
    try {
      S.layerEls = listLayerCandidates();
      postToParent("layers", { items: S.layerEls.map((x, i) => ({ i, label: x.label, w: x.w, h: x.h, x: x.x, y: x.y })) });
    } catch { /* ignore */ }
  } else if (type === "layer-select") {
    try {
      const it = (S.layerEls || [])[Number(d.index)];
      if (it && it.el && it.el.isConnected) { select(it.el, true); toast("Выбрано:" + (it.label || ""), 1400); }
    } catch { /* ignore */ }
  } else if (type === "history-list") {
    try {
      postToParent("history", {
        ptr: HIST.ptr,
        steps: HIST.steps.map((s, i) => ({
          i,
          id: s.id,
          label: s.label || "",
          at: s.at || 0,
          keys: Object.keys((s.state && s.state.entries) || {}).length,
        })),
      });
    } catch { /* ignore */ }
  } else if (type === "history-jump") {
    try {
      const idx = Math.max(0, Math.min(HIST.steps.length - 1, Number(d.index)));
      HIST.ptr = idx;
      S.mergeStep = null;
      applyStateOf(HIST.steps[idx] && HIST.steps[idx].state);
      try { persistSteps(); } catch { /* ignore */ }
      toast("Перешёл на страницу " + (idx + 1) + "/" + HIST.steps.length + " шаг", 1200);
    } catch (e) { toast("Прыжок не удался:" + String((e && e.message) || e), 2200); }
  } else if (type === "reset-all") { resetAll(); }
  else if (type === "pages") {
    S.pages = Array.isArray(d.pages) ? d.pages : [];
    if (typeof d.current === "string") S.currentPage = d.current;
    updatePageNavUI();
    // После завершения списка страниц он будет отображаться в соответствии с политикой по умолчанию (за исключением тех, которые закрыты пользователем вручную; когда рабочая среда встроена). ve_nav=0 не показано)
    applyPageNavDefault();
    // Вырезать страницы/Обновление будет повторно внедрено в ядро: список страниц кэшируется, а капсула остается резидентной после обновления.
    try {
      sessionStorage.setItem("ve:pages", JSON.stringify({
        pages: S.pages,
        current: S.currentPage || "",
        at: Date.now(),
      }));
    } catch { /* ignore */ }
  }
  else if (type === "insert-page-nav") { showPageNavUI(); }
  else if (type === "hide-page-nav") { hidePageNavUI(); }
  else if (type === "cleanup-legacy-nav") { cleanupLegacyPageNav(); }
  else if (type === "copy-element") { copyElement(); }
  else if (type === "paste-element") { pasteElement(); }
  else if (type === "copy-style") { copyStyle(); }
  else if (type === "paste-style") { pasteStyle(); }
  else if (type === "undo") { doUndo(); }
  else if (type === "redo") { doRedo(); }
  else if (type === "autosave") { setAutoSave(Boolean(d.on)); postToParent("autosave", { on: S.autoSave }); }
  else if (type === "align") {
    alignSelected(d.kind);
    postToParent("aligned", { kind: d.kind, count: (S.multi || []).length || (S.selected ? 1 : 0) });
  } else if (type === "grid") {
    if (typeof d.on === "boolean") S.grid.on = d.on;
    if (d.size != null) S.grid.size = Math.max(1, Math.min(200, Number(d.size) || 8));
    if (typeof d.objects === "boolean") S.grid.objects = d.objects;
    paintGrid();
    postToParent("grid", { on: S.grid.on, size: S.grid.size, objects: S.grid.objects });
  }
}
window.addEventListener("message", onParentMessage);

/* ────────────────────────────── привязка событий ────────────────────────────── */

function setMode() {
  S.on = !S.on;
  syncChromeUI();
  refs.off.hidden = S.on;
  if (!S.on) {
    select(null);
    refs.grid.style.display = "none";
    refs.panel.hidden = true;
    try { const r = ui("#vePagenav"); if (r) r.hidden = true; } catch { /* ignore */ }
  } else {
    paintGrid();
    // Возьмите с собой навигационную капсулу при входе в режим редактирования (редактируйте UI часть; страница чистого просмотра не появляется)
    try { applyPageNavDefault(); } catch { /* ignore */ }
  }
}

function paintGrid() {
  if (!S.on || !S.grid.on || S.preview) { refs.grid.style.display = "none"; return; }
  const g = S.grid.size;
  const gz = g * zoomFactor();
  refs.grid.style.display = "block";
  refs.grid.style.backgroundImage =
    `linear-gradient(to right, rgba(47,92,255,.11) 1px, transparent 1px),` +
    `linear-gradient(to bottom, rgba(47,92,255,.11) 1px, transparent 1px)`;
  refs.grid.style.backgroundSize = `${gz}px ${gz}px`;
}

let raf = 0;
function refresh() {
  if (!S.on) return;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    // прокрутка/Элемент, соответствующий старым координатам, мог измениться после масштабирования: сделать недействительным кеш комплектации.
    S.pickStackPos = "";
    if (S.selected && !S.editing) {
      const alive = isConnected(S.selected);
      let visible = alive;
      if (alive) {
        try {
          const key0 = elementKey(S.selected);
          const entry0 = key0 ? entryOf(key0) : null;
          if (entry0 && entry0.hidden) {
            visible = true; // Элементы, которые мы активно скрываем, остаются выделенными, и их можно легко нажать «Показать» или сбросить.
          } else {
            visible = effectiveVisible(S.selected) && S.selected.getBoundingClientRect().width > 0;
          }
        } catch { visible = false; }
      }
      // Элементы слоя анимации прокрутки станут прозрачными./Удалить: автоматическая отмена выбора, чтобы поле выбора не оставалось на последующих страницах.
      if (!alive || !visible) select(null);
      else { paintOutline(S.selected); placePanelFor(S.selected); }
    }
    if (S.hover && S.hover !== S.selected) paintHover(S.hover);
    else paintHover(null);
    if (S.flashOn) stopFlash();
  });
}

/** Режим редактирования: перехват ссылок и отправок форм; нажмите и удерживайте Alt Только тогда их выпускают */
function onGuardClick(e) {
  if (!S.on || S.preview || S.marquee) return;
  const path = e.composedPath ? e.composedPath() : [];
  const ins = path.find((n) => n && n.classList && n.classList.contains("ve-ins"));
  if (insideEditor(e) && !ins) return;
  if (e.altKey) return;
  const link = path.find((n) => n && n.tagName && /^(A|AREA)$/i.test(n.tagName) && n.getAttribute && n.getAttribute("href"))
    || (e.target && e.target.closest ? e.target.closest("a[href], area[href]") : null);
  if (link) {
    e.preventDefault();
    e.stopPropagation();
    toast("В режиме редактирования заблокированы прыжки → " + (link.getAttribute("href") || "").slice(0, 60) + "(нажмите и удерживайте Alt Нажмите, чтобы прыгнуть)", 2600);
    return;
  }
  const form = path.find((n) => n && n.tagName === "FORM")
    || (e.target && e.target.closest ? e.target.closest("form") : null);
  if (form) {
    e.preventDefault();
    e.stopPropagation();
    toast("Режим редактирования заблокировал отправку формы", 2000);
  }
}

/** Компонент/Характеристики контейнера (имя класса, роль, метка) */
const VE_CONTAINER_RE = /(fab|btn|button|card|nav|menu|logo|icon|group|wrap|container|panel|tabs?|list|item|chip|badge|toolbar|header|footer|hero|avatar|switch|toggle|slider|shelf|bg|background|surface|backdrop|glass|sheet|tile|block|inner|outer|frame|body)/i;

function isContainerLike(el) {
  try {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (["button", "a", "li", "figure", "nav", "header", "footer", "section", "article", "aside", "form", "label"].includes(tag)) return true;
    const cls = (el.getAttribute && (el.getAttribute("class") || "")) || "";
    const role = (el.getAttribute && (el.getAttribute("role") || "")) || "";
    if (role) return true;
    if (VE_CONTAINER_RE.test(cls)) return true;
    return false;
  } catch { return false; }
}

/** Сначала контейнер: от самого глубокого элемента вверх найдите первый."как контейнер компонентов"предки */
function componentOf(el) {
  try {
    let n = el;
    let fallback = el;
    for (let i = 0; i < 8 && n && n !== document.body && n !== document.documentElement; i += 1) {
      if (isContainerLike(n)) {
        const r = n.getBoundingClientRect();
        if (r.width >= 16 && r.height >= 16) return n;
      }
      n = n.parentElement;
    }
    return fallback;
  } catch { return el; }
}

/** нашел"на самом деле нарисуй этот фон"Элемент: с цветом фона/Изображение + Углы закруглены, а площадь не будет настолько большой, чтобы занимать всю страницу. */
/** Список на странице"уровень карты"элемент (с фоном + Закругленные углы или названия классов, как у карточек./панель) для выбора списка слоев */
function listLayerCandidates() {
  const out = [];
  try {
    const vp = window.innerWidth * window.innerHeight;
    const all = document.querySelectorAll("section,article,aside,nav,header,footer,main,div,figure,li,a,button,svg,img,canvas,video,picture,use");
    for (const el of all) {
      if (out.length >= 150) break;
      try {
        if (el.closest && el.closest("#__ve_host")) continue;
        const r = el.getBoundingClientRect();
        { /* Минимальный предел размера определяется следующим: minSize Решение */ }
        if (r.width * r.height > vp * 0.92) continue;
        const st = getComputedStyle(el);
        const bg = st.backgroundColor || "";
        const emptyBg = /^rgba\(0,\s*0,\s*0,\s*0\)$/.test(bg) || bg === "transparent";
        const hasBg = Boolean(bg && !emptyBg);
        const hasImg = Boolean(st.backgroundImage && st.backgroundImage !== "none");
        const rad = parseFloat(st.borderRadius) || 0;
        const cls = String(el.getAttribute("class") || "");
        const tag2 = el.tagName.toLowerCase();
        const isGraphic = ["svg", "img", "canvas", "video", "picture", "use"].includes(tag2);
        const looksCard = /(card|panel|tile|sheet|glass|surface|block|wrap|box|modal|drawer|sidebar|icon|logo|graphic|illustration|art|badge|brand)/i.test(cls);
        const minSize = isGraphic ? 8 : 40;
        if (r.width >= minSize && r.height >= minSize && (isGraphic || ((hasBg || hasImg) && (rad >= 4 || looksCard)))) {
          out.push({ el, label: el.tagName.toLowerCase() + (cls ? "." + cls.trim().split(/\s+/).slice(0, 3).join(".") : ""), w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top) });
        }
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return out;
}

function paintOwnerOf(el) {
  try {
    const vp = window.innerWidth * window.innerHeight;
    const baseR = el.getBoundingClientRect();
    const baseArea = Math.max(1, baseR.width * baseR.height);
    let firstBg = null;
    let n = el;
    for (let i = 0; i < 10 && n && n !== document.body && n !== document.documentElement; i += 1) {
      const r = n.getBoundingClientRect();
      const area = Math.max(1, r.width * r.height);
      if (area > vp * 0.45) break; // Слишком большой: весь столбец/полностраничный контейнер, стоп
      let st = null;
      try { st = getComputedStyle(n); } catch { st = null; }
      if (st) {
        const bg = st.backgroundColor || "";
        const emptyBg = /^rgba\(0,\s*0,\s*0,\s*0\)$/.test(bg) || bg === "transparent" || bg === "rgba(0, 0, 0, 0)";
        const hasBg = Boolean(bg && !emptyBg);
        const hasImg = Boolean(st.backgroundImage && st.backgroundImage !== "none");
        const rad = parseFloat(st.borderRadius) || 0;
        if (hasBg || hasImg) {
          if (!firstBg) firstBg = n;
          // Уровень карты: с фоном + Четко закругленные углы + Хотя бы кликните по элементу 3 в два раза больше
          if (rad >= 6 && area >= baseArea * 3) return n;
        }
      }
      n = n.parentElement;
    }
    return firstBg;
  } catch { return null; }
}

/** Выбрать по текущему режиму */
function pickByMode(x, y, allowDeep) {
  const deep = pickEl(x, y);
  if (!deep) return null;
  // Кнопка — единый элемент управления: клик по тексту/иконке внутри <button>
  // выбирает саму кнопку целиком, чтобы её можно было сразу перетащить.
  // Alt+клик (или «◇ Иконка») выбирает вложенную иконку/SVG для поворота.
  if (!S.textMode && !allowDeep) {
    try {
      const btn = deep.closest && deep.closest("button, [role='button']");
      if (btn && btn !== host && !btn.closest("#__ve_host") && effectiveVisible(btn)) return btn;
    } catch { /* ignore */ }
  }
  // Групповой режим: можно выбрать только внутри группы (более детальный)
  if (S.group && S.group.isConnected) {
    if (S.group.contains(deep)) {
      // Ещё доступен в группе Ctrl+Нажмите, чтобы выбрать глубже; по умолчанию"Элемент в группе, ближайший к клику."
      return deep;
    }
    // Нажмите за пределами группы: автоматический выход из группы.
    exitGroup();
    return deep;
  }
  if (S.pickMode === "container") {
    const owner = paintOwnerOf(deep);
    if (owner && owner !== deep) return owner;
    return componentOf(deep);
  }
  return deep;
}

/** Войдите в группу: выделите границу контейнера, а затем щелкните, чтобы установить приоритет элементов в группе. */
function enterGroup(el) {
  try {
    exitGroup();
    if (!el) return;
    S.group = el;
    S.groupOrigOutline = el.style.outline;
    S.groupOrigOffset = el.style.outlineOffset;
    el.style.setProperty("outline", "2px dashed #8b5cf6", "important");
    el.style.setProperty("outline-offset", "2px", "important");
    toast("В группу уже вошли:" + (el.className ? "." + String(el.className).split(" ")[0] : el.tagName.toLowerCase()) + "(Нажмите, чтобы выбрать элементы внутри группы,Esc выход)", 2600);
  } catch { /* ignore */ }
}

function exitGroup() {
  try {
    if (S.group) {
      S.group.style.setProperty("outline", S.groupOrigOutline || "");
      S.group.style.setProperty("outline-offset", S.groupOrigOffset || "");
      if (!S.groupOrigOutline) S.group.style.removeProperty("outline");
      if (!S.groupOrigOffset) S.group.style.removeProperty("outline-offset");
    }
  } catch { /* ignore */ }
  S.group = null;
}

let lastFocusGrabAt = 0;
/** Вернуть фокус клавиатуры при нажатии кнопки предварительного просмотра iframe(В противном случае фокус остается на DSH В окне чата нельзя получить горячую клавишу отмены) */
function grabPreviewFocus() {
  try {
    const now = Date.now();
    if (now - lastFocusGrabAt < 400) return;
    lastFocusGrabAt = now;
    try { window.focus(); } catch { /* ignore */ }
    const ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === "function") { try { ae.blur(); } catch { /* ignore */ } }
    try { postToParent("preview-focus"); } catch { /* ignore */ }
  } catch { /* ignore */ }
}

let lockContainers = true;
try { lockContainers = localStorage.getItem("ve:lockContainers") !== "0"; } catch { /* ignore */ }

function isLayoutContainer(el) {
  try {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || "").toUpperCase();
    // Блокируйте только большие контейнеры уровня страницы с «шириной, близкой ко всему экрану»; внутренний grid/flex/.wrap больше не заблокирован
    if (!["SECTION", "HEADER", "FOOTER", "NAV", "MAIN"].includes(tag)) return false;
    const vw = document.documentElement.clientWidth || window.innerWidth || 0;
    const r = el.getBoundingClientRect();
    return vw > 0 && r.width >= vw * 0.92;
  } catch { return false; }
}

function layoutLockedFor(el) {
  return Boolean(lockContainers && isLayoutContainer(el));
}

function onPointerDown(e) {
  grabPreviewFocus();
  if (!S.on || S.preview || S.marquee) return;
  if (insideEditor(e)) return;
  // Подвешенная навигационная капсула: нажатие отвечает только за раскрытие./Скрыть, не участвовать в выборе/Перетащите (избегайте открытия панели одним щелчком мыши)+избирательная урна)
  try {
    if (e.target && e.target.closest && (e.target.closest("[data-ve-pagenav]") || e.target.closest("[data-ve-pagenav-toggle]"))) return;
  } catch { /* ignore */ }
  // Панорама камеры: режим «Рука», средняя кнопка мыши или пробел + перетаскивание
  if ((e.button === 1) || cam.hand || (S.spaceHeld && e.button === 0)) {
    if (S.editing) stopEditing(true);
    e.preventDefault();
    e.stopPropagation();
    startCameraPan(e);
    return;
  }
  if (S.editing) {
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/⌘+Нажмите: Завершить редактирование на месте и обработать как обычный выбор (появится панель).
      stopEditing(true);
      S.editing = null;
    } else {
      // Щелкните внутри элемента, который вы редактируете./Не выходите из редактирования при перетаскивании и выделении текста, иначе вы не сможете выделить весь абзац.
      if (e.target && S.editing.el && S.editing.el.contains && S.editing.el.contains(e.target)) return;
      stopEditing(true);
      return;
    }
  }
  if (S.textMode) {
    const leaf = textLeafAt(e.clientX, e.clientY);
    if (leaf) {
      e.preventDefault();
      e.stopPropagation();
      select(leaf);
      const ta = ui("#tContent");
      if (ta && !ta.disabled) {
        ta.focus();
        try { ta.setSelectionRange(0, (ta.value || "").length); } catch { /* ignore */ }
        ta.scrollIntoView({ block: "nearest" });
      }
      toast("Полученный текст:" + (leaf.textContent || "").trim().slice(0, 18) + "(Вы можете изменить его напрямую и нажать Enter, чтобы сохранить)", 2200);
      return;
    }
  }
  // Кандидаты перестраиваются при каждом нажатии (элементы, соответствующие одинаковым координатам, будут меняться после скольжения вниз, а кэш съесть невозможно)
  // Ctrl+Shift+Нажмите: Диагностика фактического каскадного элемента в этом положении (устранение неполадок)."Не выбрано")
  if (e.ctrlKey && e.altKey) {
    try {
      const raw = (document.elementsFromPoint ? document.elementsFromPoint(e.clientX, e.clientY) : []).slice(0, 6).map(function (n) {
        var cls = String((n.getAttribute && n.getAttribute("class")) || "");
        return n.tagName.toLowerCase() + (cls ? "." + cls.trim().split(/\s+/)[0] : "");
      });
      var ranked = [];
      try {
        pickStack(e.clientX, e.clientY);
        ranked = (S.pickStack || []).slice(0, 5).map(function (n) {
          var cls = String((n.getAttribute && n.getAttribute("class")) || "");
          var base = rankCandidate(n, e.clientX, e.clientY);
          var eff = base + (S.pickHit === n ? 30 : (S.pickHit && n.contains(S.pickHit) ? -60 : 0));
          return n.tagName.toLowerCase() + (cls ? "." + cls.trim().split(/\s+/)[0] : "") + "(" + eff + (eff !== base ? "=" + base + (eff > base ? "+" : "") + (eff - base) : "") + ")";
        });
      } catch (err) { /* ignore */ }
      const chosen = (S.pickStack || [])[0];
      var chosenInfo = chosen ? (chosen.tagName.toLowerCase() + "." + String((chosen.getAttribute && chosen.getAttribute("class")) || "").trim().split(/\s+/)[0]) : "(Нет)";
      e.preventDefault();
      e.stopPropagation();
      toast("Хиты:" + (raw[0] || "-") + "\nВыбрано:" + chosenInfo + "\nСортировать по:" + ranked.join(" > "), 8000);
      console.info("[ve] pick diag", { raw, ranked, chosen: chosenInfo });
      return;
    } catch (err) { /* ignore */ }
  }
  S.pickStackPos = "";
  let el = pickByMode(e.clientX, e.clientY, Boolean(e.altKey));
  if (el && e.shiftKey && e.ctrlKey) {
    // Ctrl+Shift+Нажмите: Множественный выбор (Добавить/Выйти из набора множественного выбора) для облегчения выравнивания
    e.preventDefault();
    e.stopPropagation();
    toggleMulti(el);
    select(el, true);
    return;
  }
  if (el && e.shiftKey) {
    // Shift+Нажмите: выберите только непосредственного родителя и не продолжайте трассировку до верхнего уровня./Корневой элемент страницы
    const parent = el.parentElement;
    if (parent && parent !== document.body && parent !== document.documentElement && parent.tagName !== "HTML") el = parent;
  }
  if (!el) { select(null); toast("Здесь нет редактируемых элементов (вероятно canvas / видео / пустое место)", 1800); return; }
  e.preventDefault();
  e.stopPropagation();
  const inMulti = Boolean(S.multi && S.multi.length > 1 && S.multi.indexOf(el) >= 0);
  if (e.ctrlKey || e.metaKey) {
    // первый раз Ctrl+Щелчок: перенесите выбранные в данный момент элементы в множественный выбор в соответствии с общепринятыми привычками работы.
    if (!S.multi || !S.multi.length) {
      if (S.selected && S.selected !== el) { S.multi = [S.selected]; toggleMulti(el); }
      else toggleMulti(el);
    } else toggleMulti(el);
  } else if (!inMulti) { S.multi = []; paintMulti(); }
  select(el, Boolean(e.ctrlKey || e.metaKey));
  try { paintMulti(); } catch { /* ignore */ }
  if (e.button !== 0) return;
  if (layoutLockedFor(el) && !e.shiftKey) {
    toast("Ширина контейнера/Позиция заблокирована; высота еще регулируется. Для перемещения нажмите «🔓 Container Lock», чтобы разблокировать, или нажмите и удерживайте Shift Перетащите.", 2600);
    return;
  }
  beginDrag(el, e, "move");
  window.addEventListener("pointermove", onDragMove, true);
  const up = (ev) => {
    window.removeEventListener("pointermove", onDragMove, true);
    window.removeEventListener("pointerup", up, true);
    if (S.drag && !S.drag.moved && S.hover !== ev.target) { /* Нажмите, чтобы выбрать только */ }
    endDrag();
  };
  window.addEventListener("pointerup", up, true);
}

function onPointerMove(e) {
  if (!S.on || S.preview || S.drag || S.editing || cam.panning) return;
  if (insideEditor(e)) { paintHover(null); return; }
  const el = pickEl(e.clientX, e.clientY);
  S.hover = el && el !== S.selected ? el : null;
  paintHover(S.hover);
}

function onDblClick(e) {
  if (!S.on || S.preview || insideEditor(e)) return;
  // Режим группы: дважды щелкните, чтобы войти в группу (затем щелкните, чтобы выбрать только элементы в группе); если вы уже находитесь в группе, дважды щелкните обычно (редактировать текст и т. д.)
  try {
    if (!S.group) {
      const raw = e.target && e.target.nodeType === 1 ? e.target : null;
      const target = raw && !(raw.closest && raw.closest("#__ve_host")) ? raw : pickEl(e.clientX, e.clientY);
      // текстовые листья (например, h1 внутри span.accent) Дважды щелкните, чтобы изменить слово напрямую, не вводите группу компонентов.
      if (target && isTextEl(target)) { /* skip group entry */ }
      else {
      const container = target ? componentOf(target) : null;
      if (container && container !== target) {
        e.preventDefault();
        e.stopPropagation();
        enterGroup(container);
        select(container, true);
        return;
      }
      }
    }
  } catch { /* ignore */ }
  // Используйте цель события, чтобы быть более точным при двойном щелчке (чтобы не быть перехваченным наложением); синтезируйте событие, а затем верните координату для попадания
  const rawTarget = e.target && e.target.nodeType === 1 ? e.target : null;
  const fromTarget = rawTarget && !(rawTarget.closest && rawTarget.closest("#__ve_host")) ? rawTarget : null;
  let el = fromTarget || pickEl(e.clientX, e.clientY);
  // Итог: Цель падает на холст/Изображение/На пустом слое упаковки (например, весь слой pointer-events:none чехол, загрузочная маска),
  // Нажмите на координаты, чтобы снова захватить «текст в этой точке», иначе вы ошибочно подумаете, что не нажимали на текст (это причина, по которой вы не можете изменить текст двойным щелчком мыши)
  const weak = !el
    || ["CANVAS", "IMG", "VIDEO", "BODY", "HTML", "SECTION", "DIV"].includes(el.tagName)
    || !String(el.textContent || "").trim();
  if (weak && !isTextEl(el)) {
    const leaf = textLeafAt(e.clientX, e.clientY);
    if (leaf) el = leaf;
  }
  // Дважды щелкните значок/При размещении на нетекстовом элементе, таком как изображение, разрешен его родительский текстовый узел.
  if (el && !isTextEl(el) && el.parentElement && isTextEl(el.parentElement) && el.childElementCount === 0) el = el.parentElement;
  if (!el) return;
  // Дважды щелкните фон без текста: совет: не позволяйте людям думать, что двойной щелчок не работает
  if (!isTextEl(el) && !String(el.textContent || "").trim()) {
    toast("Это не текст. Дважды щелкните сам текст, чтобы изменить его напрямую.", 2000);
    return;
  }
  // Только «разбивается на отдельные слова/«Фрагменты слова» автоматически преобразуются в целый абзац; обычные абзацы по-прежнему можно редактировать двойным щелчком мыши (весь абзац можно выделить рамкой)
  if (el.childElementCount === 0) {
    let fragment = false;
    try {
      const cs = getComputedStyle(el);
      const p = el.parentElement;
      const siblings = p ? [...p.children].filter((x) => x !== el && x.tagName !== "BR") : [];
      const animParent = Boolean(p) && (
        siblings.length >= 4 ||
        /(split|word|char|letter|reveal|fragment)/i.test(String(p.className || "") + " " + String(el.className || ""))
      );
      fragment = animParent || (cs.display.startsWith("inline") && (el.textContent || "").trim().length <= 2 && siblings.length >= 3);
    } catch { fragment = false; }
    if (fragment) {
      const block = findTextBlock(el);
      if (block && block !== el) {
        e.preventDefault();
        e.stopPropagation();
        S.blockEl = block;
        S.blockKey = elementKey(block);
        S.panelTab = "text";
        select(block);
        ui("#tContent").disabled = false;
        ui("#tContent").focus();
        toast("Это дословно/Пословный анимированный текст для редактирования разрезан на целые абзацы; нажмите «Сохранить» внизу или нажмите Enter после редактирования.", 3000);
        return;
      }
    }
  }
  e.preventDefault();
  e.stopPropagation();
  // Двойной щелчок: войдите в редактирование по месту и перенесите панель на страницу «Текст» (во встроенном режиме панель является основным входом для редактирования.
  // На всякий случай iframe Даже если у вас нет фокуса клавиатуры, вы также можете изменить его непосредственно в поле «Содержимое» панели.)
  select(el, true);
  startEditing(el);
}

/** Ctrl +/- : изменение размера шрифта текстовых элементов, а также изменение ширины и высоты других элементов. */
/* ───────────────── Множественный выбор & Выравнивание ───────────────── */
S.multi = S.multi || [];

/* Копировать/Вставить: копия элемента + Стиль (формат по образцу) */
let clipElement = null;
let clipStyle = null;
let pasteOffset = 0;

const STYLE_CLIP_PROPS = [
  "color", "background-color", "background-image", "background-size", "background-position", "background-repeat",
  "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "word-spacing",
  "text-align", "text-transform", "text-decoration-line", "text-decoration-color",
  "border-top-width", "border-top-style", "border-top-color",
  "border-right-width", "border-right-style", "border-right-color",
  "border-bottom-width", "border-bottom-style", "border-bottom-color",
  "border-left-width", "border-left-style", "border-left-color",
  "border-radius", "box-shadow", "text-shadow", "opacity", "filter", "backdrop-filter",
];

function multiEls() {
  const list = (S.multi || []).filter((el) => el && el.isConnected);
  if (list.length) return list;
  return S.selected ? [S.selected] : [];
}

function paintMulti() {
  try {
    let layer = document.getElementById("__ve_multi");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "__ve_multi";
      layer.setAttribute("data-ve-editor-ui", "1");
      layer.style.cssText = "position:fixed;left:0;top:0;right:0;bottom:0;pointer-events:none;z-index:2147483000";
      document.documentElement.appendChild(layer);
    }
    layer.innerHTML = "";
    const list = multiEls();
    // Только настоящий множественный выбор (≥2) нарисовать рамку; основному контуру дается одиночный выбор, чтобы избежать перекрытия одного"1"№ кадра
    if (list.length < 2) return;
    for (const el of list) {
      if (!el || !el.isConnected) continue;
      const r = el.getBoundingClientRect();
      const isCur = el === S.selected;
      const d = document.createElement("div");
      d.style.cssText =
        "position:fixed;left:" + Math.round(r.left) + "px;top:" + Math.round(r.top) + "px;" +
        "width:" + Math.round(r.width) + "px;height:" + Math.round(r.height) + "px;" +
        "border:" + (isCur ? "1.5px solid #2f5cff" : "1.5px dashed #2f5cff") + ";" +
        "background:" + (isCur ? "rgba(47,92,255,.04)" : "rgba(47,92,255,.10)") + ";" +
        "border-radius:2px;box-sizing:border-box";
      const idx = document.createElement("i");
      idx.textContent = String(list.indexOf(el) + 1);
      idx.style.cssText = "position:absolute;left:-1px;top:-17px;background:#2f5cff;color:#fff;font:10px/1.5 ui-monospace,monospace;font-style:normal;padding:0 4px;border-radius:3px 3px 0 0";
      d.appendChild(idx);
      layer.appendChild(d);
    }
  } catch { /* ignore */ }
}

function toggleMulti(el) {
  if (!S.multi) S.multi = [];
  const i = S.multi.indexOf(el);
  if (i >= 0) S.multi.splice(i, 1);
  else S.multi.push(el);
  paintMulti();
  toast(S.multi.length > 1 ? "Было выбрано несколько вариантов " + S.multi.length + " элементы" : "Множественный выбор отменен", 900);
}

function fillParentRow() {
  const el = S.selected;
  const parent = el && el.parentElement;
  if (!parent) { toast("Сначала выберите элемент", 1400); return; }
  const pk = elementKey(parent);
  if (!pk) { toast("Родительский контейнер не может быть найден", 1400); return; }
  let cs = null;
  let gcs = null;
  try { cs = getComputedStyle(parent); } catch { cs = null; }
  try { gcs = parent.parentElement ? getComputedStyle(parent.parentElement) : null; } catch { gcs = null; }
  ensureSnapshot(parent);
  mutate(pk, (e) => {
    e.style = { ...(e.style || {}) };
    e.style.width = "100%";
    e.style["max-width"] = "none";
    e.style["min-width"] = "0";
    e.style["margin-left"] = "0";
    e.style["margin-right"] = "0";
    e.style["box-sizing"] = "border-box";
    if (cs && /flex/.test(cs.display)) {
      e.style["flex"] = "1 1 100%";
      e.style["justify-content"] = "center";
      e.style["align-items"] = "center";
    }
    if (cs && /grid/.test(cs.display)) {
      e.style["grid-column"] = "1 / -1";
      e.style["justify-items"] = "center";
    }
    // Если сам родительский элемент grid/flex Дочерние элементы также должны охватывать всю строку.
    if (gcs && /grid/.test(gcs.display)) e.style["grid-column"] = "1 / -1";
    if (gcs && /flex/.test(gcs.display)) e.style["flex"] = "1 1 100%";
    e.style["text-align"] = "center";
  }, { record: false, batch: false });
  try { pushStep("Родитель на всю ширину"); } catch { /* ignore */ }
  responsiveCenter();
  toast("Родительский контейнер заполняет всю строку и центрируется.", 1600);
}

function responsiveCenter() {
  const els = multiEls().filter((el) => el && el.isConnected);
  if (!els.length) { toast("Сначала выберите элемент, который вы хотите центрировать.", 1400); return; }
  let n = 0;
  for (const el of els) {
    const key = elementKey(el);
    if (!key) continue;
    ensureSnapshot(el);
    mutate(key, (e) => {
      e.box = { ...(e.box || {}), x: 0 };
      e.style = { ...(e.style || {}) };
      if (!e.style.position || e.style.position === "static") e.style.position = "relative";
      e.style.left = "50%";
      e.style.transform = "translateX(-50%)";
      e.style["max-width"] = "100%";
      // Текстовому блоку недостаточно центрировать поле, текст все равно будет выровнен по левому краю; название/абзац/Кнопки центрируют текст одновременно
      if (/^(H[1-6]|P|SPAN|A|BUTTON|LABEL|LI|STRONG|EM)$/i.test(el.tagName)) e.style["text-align"] = "center";
    }, { record: false, batch: false });
    n += 1;
  }
  try { pushStep("Адаптивное центрирование"); } catch { /* ignore */ }
  try { paintOutline(S.selected); } catch { /* ignore */ }
  toast("ужеАдаптивное центрирование " + n + " элементы (по-прежнему центрируются при смене окон)", 1800);
}

function alignSelected(kind) {
  const els = multiEls().filter((el) => el && el.isConnected);
  if (!els.length) { toast("Сначала выберите элемент (Ctrl+Нажмите, чтобы выбрать несколько)", 1200); return; }
  const boxes = els.map((el) => ({ el, r: el.getBoundingClientRect() }));
  let target = null;
  if (boxes.length >= 2) {
    if (kind === "align-left") target = Math.min(...boxes.map((b) => b.r.left));
    else if (kind === "align-right") target = Math.max(...boxes.map((b) => b.r.right));
    else if (kind === "align-centerX") target = boxes.reduce((s, b) => s + b.r.left + b.r.width / 2, 0) / boxes.length;
    else if (kind === "align-top") target = Math.min(...boxes.map((b) => b.r.top));
    else if (kind === "align-bottom") target = Math.max(...boxes.map((b) => b.r.bottom));
    else if (kind === "align-centerY") target = boxes.reduce((s, b) => s + b.r.top + b.r.height / 2, 0) / boxes.length;
  } else {
    const el = boxes[0].el;
    const parentEl = el.parentElement;
    const pr = parentEl ? parentEl.getBoundingClientRect() : { left: 0, top: 0, right: document.documentElement.clientWidth || innerWidth, bottom: document.documentElement.clientHeight || innerHeight, width: document.documentElement.clientWidth || innerWidth, height: document.documentElement.clientHeight || innerHeight };
    if (kind === "align-left") target = pr.left;
    else if (kind === "align-right") target = pr.right;
    else if (kind === "align-centerX") target = pr.left + pr.width / 2;
    else if (kind === "align-top") target = pr.top;
    else if (kind === "align-bottom") target = pr.bottom;
    else if (kind === "align-centerY") target = pr.top + pr.height / 2;
  }
  for (const item of boxes) {
    const { el, r } = item;
    const key = elementKey(el);
    if (!key) continue;
    let dx = 0;
    let dy = 0;
    if (kind === "align-left") dx = target - r.left;
    else if (kind === "align-right") dx = target - r.right;
    else if (kind === "align-centerX") dx = target - (r.left + r.width / 2);
    else if (kind === "align-top") dy = target - r.top;
    else if (kind === "align-bottom") dy = target - r.bottom;
    else if (kind === "align-centerY") dy = target - (r.top + r.height / 2);
    if (!dx && !dy) continue;
    ensureSnapshot(el);
    S.pending[key] = clone(S.pending[key] || S.overrides[key] || {});
    const box = S.pending[key].box || { x: 0, y: 0 };
    S.pending[key].box = { x: (box.x || 0) + dx, y: (box.y || 0) + dy };
  }
  scheduleStyles();
  if (S.selected) paintOutline(S.selected);
  paintMulti();
  updateDirty();
  try { pushStep("Выравнивание " + kind); } catch { /* ignore */ }
  toast("Выровнено " + els.length + " элементы (могут быть Ctrl+Z отозван)", 1200);
}

function quickResize(dir) {
  const el = S.selected;
  if (!el) return;
  const key = elementKey(el);
  if (!key) return;
  ensureSnapshot(el);
  const leaf = (S.textLeaf && el.contains && el.contains(S.textLeaf)) ? S.textLeaf : (isTextEl(el) ? el : null);
  if (leaf) {
    const cs = getComputedStyle(leaf);
    const cur = parseFloat(cs.fontSize) || 16;
    const next = Math.max(6, Math.round((cur + dir * 2) * 10) / 10);
    setStyleProp(elementKey(leaf) || key, "font-size", next + "px");
    toast("Размер шрифта " + next + "px", 900);
    return;
  }
  const r = rectOf(el);
  const w = Math.max(4, Math.round(r.width + dir * 8));
  const h = Math.max(4, Math.round(r.height + dir * 8));
  setStyleProp(key, "width", w + "px");
  setStyleProp(key, "height", h + "px");
  toast("Размеры " + w + "×" + h, 900);
}

/** Ctrl + ←/→ кернинг;Ctrl + ↑/↓ Интерлиньяж (только текстовые элементы) */
function quickSpacing(k) {
  const el = S.selected;
  if (!el) return;
  const leaf = (S.textLeaf && el.contains && el.contains(S.textLeaf)) ? S.textLeaf : (isTextEl(el) ? el : null);
  if (!leaf) { toast("Доступно после выбора текстового элемента Ctrl+Клавиши со стрелками для регулировки интервала между символами/межстрочный интервал", 1400); return; }
  const key = elementKey(leaf);
  if (!key) return;
  ensureSnapshot(leaf);
  const cs = getComputedStyle(leaf);
  if (k === "ArrowLeft" || k === "ArrowRight") {
    const cur = parseFloat(cs.letterSpacing) || 0;
    const next = Math.round((cur + (k === "ArrowLeft" ? -0.5 : 0.5)) * 100) / 100;
    setStyleProp(key, "letter-spacing", next + "px");
    toast("Межбуквенный интервал " + next + "px", 900);
  } else {
    const cur = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.5;
    const next = Math.max(8, Math.round((cur + (k === "ArrowUp" ? -2 : 2)) * 10) / 10);
    setStyleProp(key, "line-height", next + "px");
    toast("межстрочный интервал " + next + "px", 900);
  }
}

function onKey(e) {
  if (!S.on) return;
  // Элемент глубины фокуса (включая shadow DOM), убедитесь, что в поле ввода сочетания клавиш полностью отданы тексту и страница не затронута.
  const deepActive = () => {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };
  const active = deepActive();
  const t = (e.composedPath && e.composedPath()[0]) || active;
  // Ctrl+Z / Ctrl+Shift+Z Высший приоритет: независимо от того, где находится фокус на странице (поле ввода, редактируемый текст, панель), сначала отмените изменения страницы.
  {
    const metaZA = e.ctrlKey || e.metaKey;
    const isZ = e.code === "KeyZ" || String(e.key).toLowerCase() === "z";
    const isY = e.code === "KeyY" || String(e.key).toLowerCase() === "y";
    if (metaZA && isZ) {
      e.preventDefault();
      try { if (S.editing) { stopEditing(true); S.editing = null; } } catch { /* ignore */ }
      if (e.shiftKey) doRedo(); else doUndo();
      return;
    }
    if (metaZA && isY) {
      e.preventDefault();
      try { if (S.editing) { stopEditing(true); S.editing = null; } } catch { /* ignore */ }
      doRedo();
      return;
    }
  }
  const isTextInput = (n) => n && n.nodeType === 1 && (n.isContentEditable || /^(input|textarea|select)$/i.test(n.tagName));
  // только"на странице"Перехватывается и отменяется только поле ввода; собственное поле ввода панели редактора не перехватывается (иначе обводка меняется после/после ширины Ctrl+Z Просто застрял)
  const inEditorUi = (n) => {
    try {
      if (!n || n.nodeType !== 1) return false;
      if (n.getRootNode && n.getRootNode() === shadow) return true;
      return Boolean(n.closest && n.closest("#__ve_host"));
    } catch { return false; }
  };
  const editorTyping = inEditorUi(t) || inEditorUi(active);
  const typing = !editorTyping && (isTextInput(t) || isTextInput(active));
  if (typing) return;
  const meta = e.ctrlKey || e.metaKey;
  {
    const key = String(e.key || "").toLowerCase();
    const code = e.code || "";
    // Копировать/Вставить стиль:Ctrl+Shift+C / Ctrl+Shift+V
    if (meta && e.shiftKey && (code === "KeyC" || key === "c")) { e.preventDefault(); copyStyle(); return; }
    if (meta && e.shiftKey && (code === "KeyV" || key === "v")) { e.preventDefault(); pasteStyle(); return; }
    // Копировать/Вставить элементы:Ctrl+C / Ctrl+V
    if (meta && (code === "KeyC" || key === "c")) { e.preventDefault(); copyElement(); return; }
    if (meta && (code === "KeyV" || key === "v")) { e.preventDefault(); pasteElement(); return; }
  }
  if (meta && (e.code === "KeyZ" || String(e.key).toLowerCase() === "z")) {
    e.preventDefault();
    if (e.shiftKey) doRedo();
    else doUndo();
    return;
  }
  if (meta && (e.code === "KeyY" || String(e.key).toLowerCase() === "y")) { e.preventDefault(); doRedo(); return; }
  if (meta && e.key.toLowerCase() === "s") { e.preventDefault(); save(); return; }
  if (e.key === "F2" && !meta && !e.altKey && S.on && S.selected && !typing) {
    e.preventDefault();
    startEditing(S.selected);
    return;
  }
  if (meta && e.key === "Enter") { e.preventDefault(); try { postToParent("toggle-ai"); } catch { /* ignore */ } return; }
  if (e.code === "NumpadAdd" || e.code === "NumpadSubtract") {
    e.preventDefault();
    quickResize(e.code === "NumpadSubtract" ? -1 : 1);
    return;
  }
  if (meta && (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    quickSpacing(e.key);
    return;
  }
  if ((e.key === "b" || e.key === "B") && !e.ctrlKey && !e.metaKey && !e.altKey) {
    try {
      const active2 = document.activeElement;
      const typing2 = active2 && active2.nodeType === 1 && (active2.isContentEditable || /^(input|textarea|select)$/i.test(active2.tagName));
      if (!typing2) {
        const dock = shadow.querySelector(".ve-left");
        if (dock) {
          const closing = dock.getAttribute("data-closed") !== "1";
          dock.setAttribute("data-closed", closing ? "1" : "0");
          try { localStorage.setItem("ve:dockClosed", closing ? "1" : "0"); } catch { /* ignore */ }
          try { if (window.__veDockTabSync) window.__veDockTabSync(); } catch { /* ignore */ }
        }
        e.preventDefault();
        return;
      }
    } catch { /* ignore */ }
  }
  if ((e.key === "h" || e.key === "H") && !meta && !e.altKey && !e.shiftKey && e.type === "keydown") {
    if (S.on && !S.preview) {
      toggleChrome();
      e.preventDefault();
      return;
    }
  }
  if (e.key === "Escape") {
    // Окно чистого просмотра: Esc Не выходите и убедитесь, что запись экрана чистая (закройте окно и выйдите)
    if (refs.ui.classList.contains("ve-pure-hard")) return;
    if (cam.hand) { cam.hand = false; applyCamera({ silent: true }); return; }
    S.preview = false; applyPreview(); select(null); refs.aiModal.hidden = true; refs.setModal.hidden = true; return;
  }
  if (e.key.toLowerCase() === "t" && !meta && !e.altKey && !e.shiftKey && e.type === "keydown") {
    if (!S.textMode) {
      S.textMode = true;
      updateQuickState();
      toast("Режим выделения текста: нажмите, где взять текст (отпустите T конец)", 1800);
    }
    return;
  }
  if (e.key.toLowerCase() === "f" && !meta && !e.altKey) {
    e.preventDefault();
    S.flashOn = !S.flashOn;
    if (!S.flashOn) stopFlash();
    else if (S.selected) startFlash(S.selected);
    updateQuickState();
    toast(S.flashOn ? "Мигающий переключатель: включен (выбранный элемент будет мигать 3 секунды)" : "Мигающий переключатель: выключен", 1600);
    return;
  }
  if (e.key === "Delete" && S.selected && !typing) {
    e.preventDefault();
    deleteElement();
    return;
  }
  if (e.key === "Backspace" && S.selected && !typing) {
    e.preventDefault();
    mutate(elementKey(S.selected), (en) => { en.hidden = true; });
    toast("Скрыто, вступит в силу после сохранения");
    return;
  }
  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight") && S.selected) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const key = elementKey(S.selected);
    mutate(key, (en) => {
      en.box = en.box || { x: 0, y: 0 };
      if (e.key === "ArrowUp") en.box.y -= step;
      if (e.key === "ArrowDown") en.box.y += step;
      if (e.key === "ArrowLeft") en.box.x -= step;
      if (e.key === "ArrowRight") en.box.x += step;
    });
    paintOutline(S.selected);
  }
}

function applyPreview() {
  const pure = Boolean(S.preview);
  refs.ui.classList.toggle("ve-preview", pure);
  // Складной маркер левого закрепления компонента вставлен на страницу. DOM (не в тени), его тоже надо собрать вместе во время чистого предварительного просмотра
  try {
    const dockTab = document.getElementById("__ve_docktab");
    if (dockTab) dockTab.style.display = pure ? "none" : "";
  } catch { /* ignore */ }
  syncChromeUI();
  if (pure) {
    refs.panel.hidden = true;
    refs.outline.style.display = "none";
    refs.hover.style.display = "none";
    refs.grid.style.display = "none";
    // Слой компонента (вставленные разделительные линии и т. д.) является частью дизайна страницы и должен быть сохранен в чистом предварительном просмотре, только делая его нереагирующим на мышь.
    refs.stage.style.display = "";
  } else {
    refs.stage.style.display = "";
    paintGrid();
    if (S.selected) select(S.selected);
  }
}

/** Чистый предварительный просмотр: скрыть все интерфейсы редактора + Попробуйте войти в полноэкранный режим (проигнорируется, если браузер не позволяет этого, нажмите F11 (Также) */
function enterPurePreview() {
  S.preview = true;
  applyPreview();
  try { toast("Чистый предварительный просмотр: нажмите Esc Выход;F11 Может быть полноэкранным", 2800); } catch { /* ignore */ }
  try {
    const d = document.documentElement;
    if (!document.fullscreenElement && d.requestFullscreen) {
      const promise = d.requestFullscreen();
      if (promise && promise.catch) promise.catch(() => {});
    }
  } catch { /* ignore */ }
}

function exitPurePreview() {
  S.preview = false;
  applyPreview();
  try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch { /* ignore */ }
}

/* ручка */
refs.outline.querySelectorAll(".ve-handle").forEach((h) => {
  h.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!S.selected) return;
    beginDrag(S.selected, e, "resize", h.dataset.dir);
    window.addEventListener("pointermove", onDragMove, true);
    const up = () => {
      window.removeEventListener("pointermove", onDragMove, true);
      window.removeEventListener("pointerup", up, true);
      endDrag();
    };
    window.addEventListener("pointerup", up, true);
  });
});

/* Панель инструментов */
refs.tb.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === "undo") doUndo();
  else if (act === "redo") doRedo();
  else if (act === "grid") {
    S.grid.on = !S.grid.on;
    btn.dataset.active = S.grid.on ? "1" : "0";
    paintGrid();
  } else if (act === "objects") {
    S.grid.objects = !S.grid.objects;
    btn.dataset.active = S.grid.objects ? "1" : "0";
  } else if (act === "save") save();
  else if (act === "hide-tb") setChromeHidden("tb", true);
  else if (act === "cam-hand") toggleCameraHand();
  else if (act === "zoom-in") stepCameraZoom(0.1);
  else if (act === "zoom-out") stepCameraZoom(-0.1);
  else if (act === "zoom-reset") resetCamera();
  else if (act === "delete-el") deleteElement();
  else if (act === "preview") { S.preview = !S.preview; applyPreview(); }
  else if (act === "newwin") openInNewWindow();
  else if (act === "device-pc") openDeviceWindow("pc");
  else if (act === "device-phone") openDeviceWindow("phone");
  else if (act === "pure") openPureWindow();
  else if (act === "exit-preview") exitPurePreview();
  else if (act === "guides") {
    const g = pageGuides();
    const box = ui("#guideBox");
    if (box) { box.hidden = g.on; }
    if (!g.on) setPageGuides({ on: true });
    else if (box) box.hidden = false;
  }
  else if (act === "ai") { refs.aiModal.hidden = false; }
  else if (act === "select") { /* Режим по умолчанию */ }
  else if (act === "text" && S.selected) startEditing(S.selected);
  if (act !== "pick-mode") e.stopPropagation();
});

refs.gridSize.innerHTML = GRID_PRESETS.map((g) => `<option value="${g}">${g}px</option>`).join("");
refs.gridSize.value = "8";
refs.gridSize.addEventListener("change", () => {
  S.grid.size = Number(refs.gridSize.value) || 8;
  paintGrid();
});

/* Взаимодействие с панелью */
refs.tabs.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]");
  if (!b) return;
  S.panelTab = b.dataset.tab;
  if (S.selected && S.selected.__veOverlayId && S.panelTab !== "ov") S.panelTab = "ov";
  refs.tabs.querySelectorAll("button").forEach((x) => { x.dataset.on = x === b ? "1" : "0"; });
  shadow.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== S.panelTab; });
});

function bindInput(sel, handler, event = "input") {
  const el = ui(sel);
  if (!el) return;
  let timer = 0;
  el.addEventListener(event, () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (S.selected) handler(el.value, S.selected); }, 120);
  });
}

// Измените текст на «Режим черновика». Если ввод не приводит к изменению страницы в реальном времени, нажмите «Сохранить»./Нажмите Enter, чтобы применить. Вы можете выбрать несколько слов и изменить их вместе.
{
  const askInput = ui("#askInput");
  if (askInput) {
    askInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        closeAsk(askInput.value);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeAsk(null);
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        const s0 = askInput.selectionStart;
        askInput.value = askInput.value.slice(0, s0) + "\n" + askInput.value.slice(askInput.selectionEnd);
        askInput.selectionStart = askInput.selectionEnd = s0 + 1;
      }
    });
  }
}
/* Скрытие текстовых полей: заблокируйте наш собственный глобальный мониторинг и позвольте браузеру перетаскивать и выбирать естественным образом./Курсор нормальный */
try {
  const taGuard = ui("#tContent");
  taGuard.__veTaGuard = true;
  for (const evt of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"]) {
    taGuard.addEventListener(evt, (e) => { e.stopPropagation(); }, false);
  }
  taGuard.addEventListener("keydown", (e) => { e.stopPropagation(); }, false);
  taGuard.addEventListener("keyup", (e) => { e.stopPropagation(); }, false);
  taGuard.style.setProperty("user-select", "text", "important");
  taGuard.style.setProperty("-webkit-user-select", "text", "important");
  taGuard.draggable = false;
} catch { /* ignore */ }

{
  const runSel2 = ui("#tRunSelect");
  if (runSel2) {
    runSel2.addEventListener("change", () => {
      const idx = Number(runSel2.value) || 0;
      const runs = S.textRuns || [];
      const run = runs[idx];
      if (!run) return;
      S.textRunIndex = idx;
      S.textLeaf = run.el;
      S.textRun = run;
      S.draftDirty = false;
      const ta2 = ui("#tContent");
      ta2.value = String(run.text || "");
      S.appliedText = ta2.value;
      if (ui("#tTextHint")) {
        ui("#tTextHint").textContent = "Страница редактирования " + (idx + 1) + " Раздел:" + String(run.text).slice(0, 20);
        ui("#tTextHint").hidden = false;
      }
      ta2.focus();
    });
  }
}

ui("#tContent").addEventListener("input", () => {
  S.draftDirty = true;
  const ta = ui("#tContent");
  ta.style.borderColor = "#f59e0b";
});
ui("#tContent").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    commitTextDraft();
    ui("#tContent").style.borderColor = "";
    return;
  }
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    // Ctrl+Войти = Разрыв строки в содержимом
    e.preventDefault();
    const ta = e.target;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    ta.value = ta.value.slice(0, start) + "\n" + ta.value.slice(end);
    ta.selectionStart = ta.selectionEnd = start + 1;
    S.draftDirty = true;
  }
});
bindInput("#tSize", (v, el) => setStyleProp(elementKey(el), "font-size", `${Math.max(1, Number(v) || 16)}px`));

/** Ввод четырех значений (маржа/Внутренний отступ/Закругленные углы): При нажатии на цепь все четыре изменяются вместе. */
function bindQuad(kind, prop, ids, defaultLocked) {
  const inputs = ids.map((id) => ui("#" + id)).filter(Boolean);
  const lockBtn = ui("#b" + kind + "Lock");
  const locked = () => Boolean(S["lock" + kind]);
  const apply = () => {
    if (!S.selected) return;
    const vals = inputs.map((inp) => (inp.value === "" ? "" : Math.round(Number(inp.value))));
    const css = vals.every((v) => v === "") ? "" : vals.map((v) => (v === "" ? "0" : v + "px")).join(" ");
    setStyleProp(elementKey(S.selected), prop, css);
  };
  inputs.forEach((inp) => inp.addEventListener("input", () => {
    if (locked()) inputs.forEach((x) => { x.value = inp.value; });
    apply();
  }));
  if (lockBtn) {
    lockBtn.addEventListener("click", () => {
      S["lock" + kind] = !locked();
      lockBtn.dataset.on = locked() ? "1" : "0";
      if (locked() && inputs[0]) { const v = inputs[0].value; inputs.forEach((x) => { x.value = v; }); apply(); }
    });
    lockBtn.dataset.on = locked() ? "1" : "0";
  }
}
/** Выберите сплошной цвет: очистите градиент (в противном случае «прозрачный цвет текста» в градиенте сделает новый цвет невидимым) */
function setSolidTextColor(hex) {
  if (!S.selected) return;
  const el = S.selected;
  const key = elementKey(el);
  removeGrad(key, el);
  setStyleProp(key, "color", hex || "");
  S.gradEdit = null;
  const wrap = ui("#tColorMode");
  if (wrap) wrap.querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.mode === "solid" ? "1" : "0"; });
  const box = ui("#tGradBox");
  if (box) box.hidden = true;
  const row = ui("#tSolidRow");
  if (row) row.hidden = false;
}

bindInput("#tWeight", (v, el) => setStyleProp(elementKey(el), "font-weight", v), "change");
bindInput("#tLine", (v, el) => setStyleProp(elementKey(el), "line-height", v === "" ? "" : Math.round(Number(v)) + "px"));
bindInput("#tSpacing", (v, el) => setStyleProp(elementKey(el), "letter-spacing", v === "" ? "" : Math.round(Number(v) * 10) / 10 + "px"));
bindInput("#tColorHex", (v) => {
  if (v && /^#[0-9a-f]{3,8}$/i.test(String(v).trim())) ui("#tColor").value = String(v).trim();
  setSolidTextColor(v);
});
bindInput("#tFamily", (v, el) => setStyleProp(elementKey(el), "font-family", v || ""), "change");
bindInput("#tHref", (v) => {
  const link = S.linkEl;
  if (!link) return;
  mutate(elementKey(link), (e) => { e.attrs = { ...(e.attrs || {}), href: v }; });
});
ui("#tColor").addEventListener("input", (e) => {
  if (!S.selected) return;
  ui("#tColorHex").value = e.target.value;
  setSolidTextColor(e.target.value);
});
shadow.querySelectorAll("#tAlign button").forEach((b) => b.addEventListener("click", () => {
  if (!S.selected) return;
  setStyleProp(elementKey(S.selected), "text-align", b.dataset.align);
  shadow.querySelectorAll("#tAlign button").forEach((x) => { x.dataset.on = x === b ? "1" : "0"; });
}));
bindInput("#iSrc", (v, el) => mutate(elementKey(el), (e) => { e.attrs = { ...(e.attrs || {}), src: v }; }));
bindInput("#iColor", (v) => {
  if (!S.selected) return;
  const el = S.selected;
  removeGrad(elementKey(el), el);
  mutate(elementKey(el), (e) => { e.style = { ...(e.style || {}), color: v }; });
  S.gradEdit = null;
  const wrap = ui("#iColorMode");
  if (wrap) wrap.querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.mode === "solid" ? "1" : "0"; });
  const box = ui("#iGradBox");
  if (box) box.hidden = true;
  const row = ui("#iColorRow");
  if (row) row.hidden = false;
});
bindInput("#iAlt", (v, el) => mutate(elementKey(el), (e) => { e.attrs = { ...(e.attrs || {}), alt: v }; }));
shadow.querySelectorAll("#iFit button").forEach((b) => b.addEventListener("click", () => {
  if (!S.selected) return;
  setStyleProp(elementKey(S.selected), "object-fit", b.dataset.fit);
  shadow.querySelectorAll("#iFit button").forEach((x) => { x.dataset.on = x === b ? "1" : "0"; });
}));
/** Если ширина и высота заданы явно, отмените родительский flex сокращение / предел растяжения, иначе ширина была бы flex Макет"Сжатие"вернись */
function unlockFlexSize(el) {
  try {
    const key = elementKey(el);
    if (!key) return;
    // уже не только в flex/grid Разблокировано в родительском: текст <p> общий max-width Ширина также будет застрять
    mutate(key, (e) => {
      e.style = { ...(e.style || {}) };
      e.style["flex"] = "0 0 auto";
      e.style["max-width"] = "none";
      e.style["min-width"] = "0";
      e.style["max-height"] = "none";
      e.style["min-height"] = "0";
      e.style["box-sizing"] = "border-box";
      const cs = getComputedStyle(el);
      if (cs.display === "inline") e.style["display"] = "inline-block";
    }, { record: false });
  } catch { /* ignore */ }
}

bindInput("#sW", (v, el) => {
  if (layoutLockedFor(el)) { toast("Контейнер заблокирован: не используйте фиксированную ширину. Сначала разблокируйте его, чтобы изменить ширину.", 2200); return; }
  const key = elementKey(el);
  const n = Math.max(1, Number(v) || 1);
  const h = lockAspect ? Math.round(n / aspectRatio) : px(el.style.height) ?? rectOf(el).height;
  unlockFlexSize(el);
  mutate(key, (e) => {
    e.box = { ...(e.box || {}), width: n, height: lockAspect ? h : (e.box?.height ?? h) };
    e.style = { ...(e.style || {}), width: pxStr(n) };
    if (lockAspect) e.style.height = pxStr(h);
  });
});
bindInput("#sH", (v, el) => {
  const key = elementKey(el);
  const n = Math.max(1, Number(v) || 1);
  const w = lockAspect ? Math.round(n * aspectRatio) : px(el.style.width) ?? rectOf(el).width;
  unlockFlexSize(el);
  mutate(key, (e) => {
    e.box = { ...(e.box || {}), height: n, width: lockAspect ? w : (e.box?.width ?? w) };
    e.style = { ...(e.style || {}), height: pxStr(n) };
    if (lockAspect) e.style.width = pxStr(w);
  });
});
bindInput("#sX", (v, el) => mutate(elementKey(el), (e) => { e.box = { ...(e.box || {}), x: Number(v) || 0 }; }));
bindInput("#sY", (v, el) => mutate(elementKey(el), (e) => { e.box = { ...(e.box || {}), y: Number(v) || 0 }; }));
bindInput("#sZ", (v, el) => setStyleProp(elementKey(el), "z-index", String(Number(v) || 0)));
bindQuad("Margin", "margin", ["bMarginT", "bMarginR", "bMarginB", "bMarginL"], false);
bindQuad("Padding", "padding", ["bPaddingT", "bPaddingR", "bPaddingB", "bPaddingL"], false);
bindQuad("Radius", "border-radius", ["bRadiusTL", "bRadiusTR", "bRadiusBR", "bRadiusBL"], true);
bindInput("#bOpacity", (v, el) => setStyleProp(elementKey(el), "opacity", v));
/** Вращение: используйте CSS независимый rotate Свойства, используемые для перетаскивания transform:translate Не ссорьтесь друг с другом */
function rotateTargetOf(el) {
  // Щелкая внутри карты, установите вращение на карту с реальным вращением./на контейнере, а не на внутреннем холсте
  try {
    let node = el;
    for (let i = 0; i < 5 && node; i += 1) {
      const cs = getComputedStyle(node);
      const rot = String(cs.rotate || "none");
      let deg = 0;
      if (rot !== "none") deg = parseFloat(rot) || 0;
      else if (cs.transform && cs.transform !== "none") {
        const nums = cs.transform.match(/matrix\(([^)]+)\)/);
        if (nums) {
          const p = nums[1].split(",").map(Number);
          if (p.length >= 2) deg = Math.atan2(p[1], p[0]) * 180 / Math.PI;
        }
      }
      if (Math.abs(deg) > 0.5) return node;
      node = node.parentElement;
    }
  } catch { /* ignore */ }
  return el;
}

function applyRotate(el, deg) {
  const d = Number(deg);
  const norm = Number.isFinite(d) ? Math.round(d) : 0;
  const target = rotateTargetOf(el);
  setStyleProp(elementKey(target), "rotate", norm === 0 ? "" : `${norm}deg`);
  try {
    if (String(target.tagName || "").toLowerCase() === "svg") {
      setStyleProp(elementKey(target), "transform-origin", norm === 0 ? "" : "center");
    }
  } catch { /* ignore */ }
  const inp = ui("#bRotate");
  if (inp) inp.value = norm === 0 ? "" : String(norm);
  const q = ui("#qRotate");
  if (q) q.value = norm === 0 ? "" : String(norm);
}
bindInput("#bRotate", (v, el) => applyRotate(el, v === "" ? 0 : Number(v)));
bindInput("#qRotate", (v, el) => applyRotate(el, v === "" ? 0 : Number(v)));
shadow.querySelectorAll("[data-qrot]").forEach((b) => b.addEventListener("click", () => {
  if (!S.selected) return;
  const step = Number(b.dataset.qrot);
  const cur = Number(ui("#qRotate") && ui("#qRotate").value) || 0;
  applyRotate(S.selected, step === 0 ? 0 : cur + step);
}));
shadow.querySelectorAll("[data-rot-step]").forEach((b) => b.addEventListener("click", () => {
  if (!S.selected) return;
  const step = Number(b.dataset.rotStep);
  const cur = Number(ui("#bRotate").value) || 0;
  applyRotate(S.selected, step === 0 ? 0 : cur + step);
}));
bindInput("#bTransform", (v, el) => setStyleProp(elementKey(el), "transform", v));
/* Общий вид элемента: штрих / Матовое стекло / Тень */
try {
  const isSvgThing = (el) => {
    try {
      if (!el || el.nodeType !== 1) return false;
      if (el.tagName && el.tagName.toLowerCase() === "svg") return true;
      if (el.ownerSVGElement) return true;
      return false;
    } catch { return false; }
  };
  const isTextTarget = (el) => {
    try {
      if (!el || el.nodeType !== 1) return false;
      if (isSvgThing(el)) return false;
      const tag = String(el.tagName || "").toUpperCase();
      if (["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME"].includes(tag)) return false;
      if (isTextEl(el)) return true;
      return el.childElementCount === 0 && String(el.textContent || "").trim().length > 0;
    } catch { return false; }
  };
  const applyBorder = (el) => {
    const on = ui("#aBorderOn") ? ui("#aBorderOn").checked : true;
    const w = Number((ui("#aBorderWidth") || {}).value) || 0;
    const c = (ui("#aBorderColor") || {}).value || "#ffffff";
    const key = elementKey(el);
    if (!key) return;
    // SVG / path: Инсульт = stroke(действует на саму иконку и ее внутренние пути), а не на внешнюю рамку
    if (isSvgThing(el)) {
      setStyleProp(key, "--ve-svg-stroke", on && w > 0 ? c : "");
      setStyleProp(key, "--ve-svg-stroke-w", on && w > 0 ? String(w) : "");
      return;
    }
    if (!on || w <= 0) {
      // Выкл.: явно удалить обводку (включая исходную часть элемента). border / outline) вместо удаления и перезаписи (удаление восстановит исходные светлые края)
      setStyleProp(key, "border", "0 solid transparent");
      setStyleProp(key, "outline", "0 solid transparent");
      return;
    }
    setStyleProp(key, "border", w + "px solid " + c);
    // Исходный штрих, если от outline / inset тень, изменена на border Затем нажмите его outline, избегайте двойных линий
    setStyleProp(key, "outline", "0 solid transparent");
  };
  const applyBlur = (el) => {
    const v = ui("#aBlurOn") && !ui("#aBlurOn").checked ? 0 : (Number((ui("#aBackBlur") || {}).value) || 0);
    const key = elementKey(el);
    if (!key) return;
    setStyleProp(key, "backdrop-filter", v > 0 ? "blur(" + v + "px)" : "");
    setStyleProp(key, "-webkit-backdrop-filter", v > 0 ? "blur(" + v + "px)" : "");
  };
  const applyShadow = (el) => {
    if (ui("#aShadowOn") && !ui("#aShadowOn").checked) { const key0 = elementKey(el); if (key0) setStyleProp(key0, "box-shadow", ""); return; }
    const y = Number((ui("#aShadowY") || {}).value) || 0;
    const b = Number((ui("#aShadowBlur") || {}).value) || 0;
    const a = Number((ui("#aShadowAlpha") || {}).value);
    const alpha = Number.isFinite(a) && a > 0 ? a : 0.25;
    const key = elementKey(el);
    if (!key) return;
    setStyleProp(key, "box-shadow", (y || b) ? "0 " + y + "px " + b + "px rgba(0,0,0," + alpha + ")" : "");
  };
  const applyTextStroke = (el) => {
    const on = ui("#tStrokeOn") ? ui("#tStrokeOn").checked : false;
    const w = Number((ui("#tStrokeWidth") || {}).value) || 0;
    const c = (ui("#tStrokeColor") || {}).value || "#ffffff";
    const key = elementKey(el);
    if (!key) return;
    if (!isTextTarget(el)) { toast("Сначала выберите текстовый элемент, затем обведите его текстом", 1600); return; }
    setStyleProp(key, "-webkit-text-stroke", on && w > 0 ? w + "px " + c : "");
    if (on && w > 0) setStyleProp(key, "paint-order", "stroke fill");
  };
  const applyTextShadow = (el) => {
    const on = ui("#tShadowOn") ? ui("#tShadowOn").checked : false;
    const y = Number((ui("#tShadowY") || {}).value) || 0;
    const b = Number((ui("#tShadowBlur") || {}).value) || 0;
    const a = Number((ui("#tShadowAlpha") || {}).value);
    const key = elementKey(el);
    if (!key) return;
    if (!isTextTarget(el)) { toast("Сначала выберите текстовый элемент, затем используйте проекцию текста", 1600); return; }
    setStyleProp(key, "text-shadow", on && (y || b) ? "0 " + y + "px " + b + "px rgba(0,0,0," + (Number.isFinite(a) && a > 0 ? a : 0.35) + ")" : "");
  };
  const applyTextGlass = (el) => {
    const on = ui("#tGlassOn") ? ui("#tGlassOn").checked : false;
    const v = Number((ui("#tGlassBlur") || {}).value) || 0;
    const key = elementKey(el);
    if (!key) return;
    if (!isTextTarget(el)) { toast("Сначала выберите текстовый элемент, затем используйтеМатовое стекло (текст)", 1600); return; }
    setStyleProp(key, "backdrop-filter", on && v > 0 ? "blur(" + v + "px)" : "");
    setStyleProp(key, "-webkit-backdrop-filter", on && v > 0 ? "blur(" + v + "px)" : "");
    setStyleProp(key, "background-color", on && v > 0 ? "rgba(255,255,255,0.16)" : "");
  };
  const sel = () => S.selected;
  const setEnabled = (on, sels) => {
    for (const s of sels) { const n = ui(s); if (n) n.disabled = !on; }
  };
  const syncDisabled = () => {
    try {
      setEnabled(Boolean(ui("#aBorderOn") && ui("#aBorderOn").checked), ["#aBorderColor", "#aBorderWidth"]);
      setEnabled(Boolean(ui("#aBlurOn") && ui("#aBlurOn").checked), ["#aBackBlur", "#aBackBlurNum"]);
      setEnabled(Boolean(ui("#aShadowOn") && ui("#aShadowOn").checked), ["#aShadowY", "#aShadowBlur", "#aShadowAlpha"]);
    } catch { /* ignore */ }
  };
  ["#aBorderOn", "#aBlurOn", "#aShadowOn"].forEach((s) => {
    const n = ui(s);
    if (n) n.addEventListener("change", () => {
      syncDisabled();
      const el = sel();
      if (!el) return;
      if (s === "#aBorderOn") {
        if (n.checked && ui("#aBorderWidth") && !ui("#aBorderWidth").value) ui("#aBorderWidth").value = 1;
        applyBorder(el);
      } else if (s === "#aBlurOn") {
        if (!n.checked) applyBlur(el); else { if (ui("#aBackBlurNum") && !Number(ui("#aBackBlurNum").value)) { ui("#aBackBlurNum").value = 12; if (ui("#aBackBlur")) ui("#aBackBlur").value = 12; } applyBlur(el); }
      } else {
        if (!n.checked) applyShadow(el); else { if (ui("#aShadowBlur") && !Number(ui("#aShadowBlur").value)) { ui("#aShadowBlur").value = 18; if (ui("#aShadowY") && !Number(ui("#aShadowY").value)) ui("#aShadowY").value = 6; if (ui("#aShadowAlpha") && !ui("#aShadowAlpha").value) ui("#aShadowAlpha").value = 0.25; } applyShadow(el); }
      }
    });
  });
  setTimeout(syncDisabled, 0);
  ["#aBorderColor", "#aBorderWidth"].forEach((s) => {
    const n = ui(s);
    if (n) n.addEventListener("input", () => { const el = sel(); if (el) applyBorder(el); });
  });
  ["#aBackBlur", "#aBackBlurNum"].forEach((s) => {
    const n = ui(s);
    if (n) n.addEventListener("input", () => {
      const el = sel(); if (!el) return;
      const v = Number((ui("#aBackBlur") || {}).value) || 0;
      if (ui("#aBackBlur")) ui("#aBackBlur").value = v;
      if (ui("#aBackBlurNum")) ui("#aBackBlurNum").value = v;
      applyBlur(el);
    });
  });
  ["#aShadowY", "#aShadowBlur", "#aShadowAlpha"].forEach((s) => {
    const n = ui(s);
    if (n) n.addEventListener("input", () => { const el = sel(); if (el) applyShadow(el); });
  });
  ["#tStrokeOn", "#tStrokeColor", "#tStrokeWidth"].forEach((id) => {
    const n = ui(id); if (!n) return;
    n.addEventListener("input", () => { const el = sel(); if (el) applyTextStroke(el); });
    n.addEventListener("change", () => { const el = sel(); if (el) applyTextStroke(el); });
  });
  ["#tShadowOn", "#tShadowY", "#tShadowBlur", "#tShadowAlpha"].forEach((id) => {
    const n = ui(id); if (!n) return;
    n.addEventListener("input", () => { const el = sel(); if (el) applyTextShadow(el); });
    n.addEventListener("change", () => { const el = sel(); if (el) applyTextShadow(el); });
  });
  ["#tGlassOn", "#tGlassBlur", "#tGlassBlurNum"].forEach((id) => {
    const n = ui(id); if (!n) return;
    n.addEventListener("input", () => {
      if (ui("#tGlassBlur") && id !== "#tGlassBlur") ui("#tGlassBlur").value = ui("#tGlassBlurNum").value;
      if (ui("#tGlassBlurNum") && id !== "#tGlassBlurNum") ui("#tGlassBlurNum").value = ui("#tGlassBlur").value;
      const el = sel(); if (el) applyTextGlass(el);
    });
  });
  const applyImageFx = (el) => {
    const key = elementKey(el);
    if (!key) return;
    const num = (id, d) => { const n = ui(id); const v = n ? Number(n.value) : d; return Number.isFinite(v) ? v : d; };
    const b = num("#iBright", 1), c = num("#iContrast", 1), s2 = num("#iSat", 1), bl = num("#iBlur", 0);
    const parts = [];
    if (Math.abs(b - 1) > 0.01) parts.push("brightness(" + b + ")");
    if (Math.abs(c - 1) > 0.01) parts.push("contrast(" + c + ")");
    if (Math.abs(s2 - 1) > 0.01) parts.push("saturate(" + s2 + ")");
    if (bl > 0) parts.push("blur(" + bl + "px)");
    setStyleProp(key, "filter", parts.length ? parts.join(" ") : "");
    const t = num("#iCropT", 0), r = num("#iCropR", 0), bo = num("#iCropB", 0), l = num("#iCropL", 0);
    setStyleProp(key, "clip-path", (t || r || bo || l) ? "inset(" + t + "% " + r + "% " + bo + "% " + l + "%)" : "");
  };
  ["#iBright", "#iBrightNum", "#iContrast", "#iContrastNum", "#iSat", "#iSatNum", "#iBlur", "#iBlurNum", "#iCropT", "#iCropR", "#iCropB", "#iCropL"].forEach((id) => {
    const n = ui(id); if (!n) return;
    n.addEventListener("input", () => {
      // Синхронизировать ползунки и цифры
      const pairs = [["#iBright", "#iBrightNum"], ["#iContrast", "#iContrastNum"], ["#iSat", "#iSatNum"], ["#iBlur", "#iBlurNum"]];
      for (const [a, b] of pairs) {
        if (id === a && ui(b)) ui(b).value = n.value;
        if (id === b && ui(a)) ui(a).value = n.value;
      }
      const el = sel(); if (el) applyImageFx(el);
    });
  });
  const applyOpacity = (el) => {
    const v = Number((ui("#aOpacityNum") || {}).value);
    const key = elementKey(el);
    if (!key) return;
    const op = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
    setStyleProp(key, "opacity", op >= 0.999 ? "" : String(op));
  };
  ["#aOpacity", "#aOpacityNum"].forEach((s) => {
    const n = ui(s);
    if (n) n.addEventListener("input", () => {
      const el = sel();
      if (!el) return;
      if (s === "#aOpacity" && ui("#aOpacityNum")) ui("#aOpacityNum").value = ui("#aOpacity").value;
      if (s === "#aOpacityNum" && ui("#aOpacity")) ui("#aOpacity").value = ui("#aOpacityNum").value;
      applyOpacity(el);
    });
  });
} catch { /* ignore */ }
ui("#bDisplay").addEventListener("change", (e) => { if (S.selected) setStyleProp(elementKey(S.selected), "display", e.target.value); });

shadow.addEventListener("click", (e) => {
  const lr = e.target && e.target.closest ? e.target.closest("[data-layer-key]") : null;
  if (lr) {
    const toggle = e.target.closest("[data-layer-toggle]");
    if (toggle) {
      e.preventDefault(); e.stopPropagation();
      const k = toggle.dataset.layerToggle;
      if (!S.layerCollapsed || typeof S.layerCollapsed !== "object") S.layerCollapsed = {};
      S.layerCollapsed[k] = !S.layerCollapsed[k];
      renderLayerTree();
      return;
    }
    const hide = e.target.closest("[data-layer-hide]");
    if (hide) {
      e.preventDefault(); e.stopPropagation();
      const k = hide.dataset.layerHide;
      const en = S.overrides[k] || S.pending[k] || {};
      mutate(k, (x) => { x.hidden = !en.hidden; });
      renderLayerTree();
      return;
    }
    const el = resolve(lr.dataset.layerKey);
    if (el) { select(el); }
    return;
  }

  const crumbBtn = e.target && e.target.closest ? e.target.closest("[data-crumb-idx]") : null;
  if (crumbBtn) {
    try {
      const node = (S.crumbEls || [])[Number(crumbBtn.dataset.crumbIdx)];
      if (node && node.isConnected) select(node, true);
    } catch { /* ignore */ }
    return;
  }
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === "save") save();
  else if (act === "hide-tb") setChromeHidden("tb", true);
  else if (act === "cam-hand") toggleCameraHand();
  else if (act === "zoom-in") stepCameraZoom(0.1);
  else if (act === "zoom-out") stepCameraZoom(-0.1);
  else if (act === "zoom-reset") resetCamera();
  else if (act === "newwin") openInNewWindow();
  else if (act === "device-pc") openDeviceWindow("pc");
  else if (act === "device-phone") openDeviceWindow("phone");
  else if (act === "pure") openPureWindow();
  else if (act === "exit-preview") exitPurePreview();
  else if (act === "parent-fill") {
    fillParentRow();
    updateQuickState();
  }
  else if (act === "lock-containers") {
    lockContainers = !lockContainers;
    try { localStorage.setItem("ve:lockContainers", lockContainers ? "1" : "0"); } catch { /* ignore */ }
    const lb = ui("#locksBtn");
    if (lb) lb.textContent = lockContainers ? "🔒 Блокировка контейнера" : "🔓 Блокировка контейнера";
    toast(lockContainers ? "Ширина контейнера заблокирована/Положение: высота по-прежнему регулируется" : "Разблокированный контейнер: при перетаскивании записывается размер, используйте с осторожностью.", 2200);
  }
  else if (act === "layer-refresh") { renderLayerTree(); }
  else if (act === "export-code") { exportSelectedCode(); }
  else if (act === "export-close") { const m = ui("#exportModal"); if (m) m.hidden = true; }
  else if (act === "export-copy") { copyExportText(); }
  else if (act === "export-download") { downloadExportText(); }
  else if (act === "resp-center") {
    responsiveCenter();
    updateQuickState();
  }
  else if (act === "quick-hide") {
    if (!S.selected) return;
    const key = elementKey(S.selected);
    const entry = entryOf(key) || {};
    mutate(key, (en) => { en.hidden = !entry.hidden; });
    updateQuickState();
  } else if (act === "quick-flash") {
    S.flashOn = !S.flashOn;
    if (!S.flashOn) stopFlash();
    else if (S.selected) startFlash(S.selected);
    updateQuickState();
    toast(S.flashOn ? "Мигающий переключатель: включен (выбранный элемент будет мигать 3 секунды)" : "Мигающий переключатель: выключен", 1600);
  } else if (act === "toggle-autosave") setAutoSave(!S.autoSave);
  else if (act === "pick-up") cyclePick(-1);
  else if (act === "pick-down") cyclePick(1);
  else if (act === "pick-icon") {
    const sel = S.selected;
    if (!sel) { toast("Сначала выберите кнопку или элемент с иконкой", 1600); return; }
    let svg = null;
    try {
      if (String(sel.tagName || "").toLowerCase() === "svg") svg = sel;
      else svg = sel.querySelector && sel.querySelector("svg");
    } catch { svg = null; }
    if (!svg) { toast("В выбранном элементе нет иконки/SVG", 1600); return; }
    select(svg);
    toast("Иконка выбрана — вращайте кнопками ↺ / ↻ или полем «Поворот»", 2400);
  }
  else if (act === "edit-block") {
    if (!S.selected) return;
    const block = findTextBlock(S.selected);
    if (!block || block === S.selected) { toast("Сам текущий элемент представляет собой целый абзац текста, и его содержимое можно изменить напрямую."); return; }
    S.blockEl = block;
    S.blockKey = elementKey(block);
    S.panelTab = "text";
    select(block);
    ui("#tContent").disabled = false;
    ui("#tContent").focus();
    refs.tabs.querySelectorAll("button").forEach((b) => { b.dataset.on = b.dataset.tab === "text" ? "1" : "0"; });
    shadow.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== "text"; });
    toast("Переключен в режим полного раздела: после внесения изменений нажмите «Сохранить» внизу или нажмите Enter, чтобы применить", 3200);
  }
  else if (act === "deselect") select(null);
  else if (act === "replace-image") replaceImage();
  else if (act === "insert-image") insertImage();
  else if (act === "paste-svg") pasteSvg();
  else if (act === "page-undo") { doUndo(); toast("Изменение страницы было отменено (в поле ввода Ctrl+Z Еще текст отменить)", 2200); }
  else if (act === "page-redo") { doRedo(); toast("Изменение страницы было сделано снова", 1800); }
  else if (act === "draft-save") commitTextDraft();
  else if (act === "draft-cancel") cancelTextDraft();
  else if (act === "delete-el") deleteElement();
  else if (act === "dock-close") {
    try {
      const dock = shadow.querySelector(".ve-left");
      if (dock) { dock.setAttribute("data-closed", "1"); try { localStorage.setItem("ve:dockClosed", "1"); } catch { /* ignore */ } }
    } catch { /* ignore */ }
  }
  else if (act === "pick-mode") {
    S.pickMode = S.pickMode === "container" ? "deepest" : "container";
    const isC = S.pickMode === "container";
    btn.dataset.active = isC ? "1" : "0";
    btn.textContent = isC ? "Контейнеры в первую очередь" : "Элемент";
    toast(isC ? "Переключено: приоритет контейнера (нажмите, чтобы сначала выбрать весь контейнер)" : "Переключено: приоритет элемента (выберите тот, который вы нажмете;Shift+Нажмите, чтобы выбрать родительский контейнер)", 2200);
  }
  else if (act === "align-left" || act === "align-right" || act === "align-centerX" || act === "align-top" || act === "align-bottom" || act === "align-centerY") alignSelected(act);
  else if (act === "insert-text") insertText();
  else if (act === "insert-svg") insertSvg();
  else if (act === "ld-text") openCreate("text");
  else if (act === "ld-image") openCreate("image");
  else if (act === "ld-svg") openCreate("svg");
  else if (act === "ld-three") openCreate("three");
  else if (act === "ld-nav") openCreate("nav");
  else if (act === "ld-button") openCreate("button");
  else if (act === "ld-card") openCreate("card");
  else if (act === "ld-divider") openCreate("divider");
  else if (act === "ld-pagelink") openCreate("pagelink");
  else if (act === "create-save") createSave();
  else if (act === "create-cancel") { const m = ui("#createModal"); if (m) m.hidden = true; }
  else if (act === "text-mode") { S.textMode = !S.textMode; updateQuickState(); toast(S.textMode ? "Режим выбора текста: нажмите, где взять текст (нажмите еще раз, чтобы закрыть)" : "Режим выделения текста отключен", 2000); }
  else if (act === "ov-close") { select(null); }
  else if (act === "del-hide") { ui("#delModal").hidden = true; hideSelectedElement(S.delEl); S.delEl = null; }
  else if (act === "del-real") { ui("#delModal").hidden = true; reallyDeleteElement(S.delEl); S.delEl = null; }
  else if (act === "del-cancel") { ui("#delModal").hidden = true; S.delEl = null; }
  else if (act === "ov-delete") overlayDelete();
  else if (act === "ov-replace-image") overlayReplaceImage();
  else if (act === "ask-ok") closeAsk(ui("#askInput").value);
  else if (act === "ask-cancel") closeAsk(null);
  else if (act === "lock") {
    lockAspect = !lockAspect;
    const lb = ui("#lockBtn");
    if (lb) { lb.dataset.on = lockAspect ? "1" : "0"; lb.textContent = lockAspect ? "🔒" : "🔗"; lb.title = lockAspect ? "Соотношение заблокировано (изменения ширины и высоты будут связаны)" : "Блокировка соотношения: нажмите, чтобы включить"; }
    toast(lockAspect ? "Заблокированное соотношение: изменить ширину/Связь с конференциями высокого уровня" : "Блокировка соотношения отменена", 1200);
  }
  else if (act === "hide-el") {
    const key = elementKey(S.selected);
    const entry = entryOf(key) || {};
    mutate(key, (en) => { en.hidden = !entry.hidden; });
    { const hb = ui("#hideBtn"); if (hb) hb.textContent = !entry.hidden ? "Показать" : "Скрыть этот элемент"; }
  } else if (act === "pick-parent") { if (S.selected?.parentElement) select(S.selected.parentElement); }
  else if (act === "reset-el") resetElement(); else if (act === "ai-run") aiRun();
  else if (act === "ai-apply") aiApply();
  else if (act === "ai-discard") { S.aiOps = null; refs.aiResult.hidden = true; refs.aiActions.hidden = true; refs.aiHint.textContent = ""; }
  else if (act === "ai-comp") { openAiComp(); }
  else if (act === "ai-comp-close") { const m = ui("#aiCompModal"); if (m) m.hidden = true; }
  else if (act === "ai-comp-run") { aiCompRun(); }
  else if (act === "ai-comp-insert") { aiCompInsert(); }
  else if (act === "ai-comp-copy") { const r = ui("#aiCompResult"); if (r) { try { navigator.clipboard.writeText(r.textContent || ""); toast("Скопировано", 1200); } catch { toast("Не удалось скопировать", 1200); } } }
  else if (act === "ai-close") refs.aiModal.hidden = true;
  else if (act === "ai-settings") { refs.setModal.hidden = false; }
  else if (act === "set-close") refs.setModal.hidden = true;
  else if (act === "set-save") {
    fetch(`${API}/ai-config`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ve-token": TOKEN },
      body: JSON.stringify({
        baseURL: ui("#setBase").value.trim(),
        model: ui("#setModel").value.trim(),
        apiKey: ui("#setKey").value.trim(),
      }),
    }).then((r) => r.json()).then((d) => {
      toast(d.ok ? "AI Конфигурация сохранена." : "Сохранить не удалось");
      refs.setModal.hidden = true;
    }).catch(() => toast("Сохранить не удалось"));
  }
});

refs.off.addEventListener("click", () => setMode());

document.addEventListener("click", onGuardClick, true);
document.addEventListener("pointerdown", onPointerDown, true);
document.addEventListener("pointermove", onPointerMove, true);
document.addEventListener("dblclick", onDblClick, true);
document.addEventListener("keydown", onKey, true);

window.addEventListener("wheel", function (e) {
  if (!S.on || S.preview) return;
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  stepCameraZoomAt(e.deltaY < 0 ? 0.1 : -0.1, e.clientX, e.clientY);
}, { passive: false });

function camTypingTarget(e) {
  try {
    const t = e.target;
    if (t && t.nodeType === 1 && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return true;
    const ae = shadow.activeElement;
    if (ae && ae.nodeType === 1 && (ae.isContentEditable || /^(input|textarea|select)$/i.test(ae.tagName))) return true;
  } catch (err) { /* ignore */ }
  return false;
}
document.addEventListener("keydown", function (e) {
  if (e.code !== "Space" || !S.on || S.preview) return;
  if (camTypingTarget(e)) return;
  if (S.editing) return;
  S.spaceHeld = true;
  e.preventDefault();
}, true);
document.addEventListener("keyup", function (e) {
  if (e.code === "Space") S.spaceHeld = false;
}, true);
window.addEventListener("blur", function () { S.spaceHeld = false; });

applyCamera({ silent: true });
// В режиме редактирования нажмите «Вставить слой компонента»./При перетаскивании не позволяйте браузеру самостоятельно перетаскивать и выделять текст:
// В противном случае вся страница текста будет выделена синим цветом (похоже, что выделено все), и после перетаскивания останется синее остаточное изображение.
document.addEventListener("selectstart", (e) => {
  if (!S.on || S.preview) return;
  try {
    const path = e.composedPath ? e.composedPath() : [];
    if (path.includes(refs.stage)) { e.preventDefault(); return; }
    if (path.includes(host)) {
      // Сам интерфейс редактора (панель инструментов/ящик/Панель) не участвует в выборе встроенного сопротивления; разрешены только поля ввода, текстовые поля и редактируемые области.
      const t = path[0];
      const tag = t && t.tagName ? t.tagName : "";
      const editable = tag === "INPUT" || tag === "TEXTAREA" || (t && t.isContentEditable);
      if (!editable) e.preventDefault();
    }
  } catch { /* ignore */ }
}, true);
document.addEventListener("keyup", (e) => {
  if (e.key.toLowerCase() === "t" && S.textMode) { S.textMode = false; updateQuickState(); }
}, true);
window.addEventListener("scroll", () => { syncPinnedOverlays(); refresh(); }, true);
window.addEventListener("resize", refresh);
refs.stage.addEventListener("pointerdown", (e) => {
  const ins = e.target.closest?.(".ve-ins");
  if (ins && ins.__veOverlayId) { /* Обрабатывается самим узлом */ }
});

/* Начало: прочитать слой перезаписи → Внедрить таблицу стилей + Применить текст/Свойства */
/** Оцените общую яркость и темноту страницы (используется для автоматической инверсии светлого текста в плавающих окнах). */
function pageIsDark() {
  try {
    const pick = (el) => {
      let n = el;
      for (let i = 0; i < 8 && n; i += 1) {
        const bg = getComputedStyle(n).backgroundColor || "";
        const m = bg.match(/rgba?\(([^)]+)\)/);
        if (m) {
          const parts = m[1].split(",").map((x) => parseFloat(x.trim()));
          const alpha = parts.length > 3 ? parts[3] : 1;
          if (alpha > 0.35) return parts.slice(0, 3);
        }
        n = n.parentElement;
      }
      return null;
    };
    const c = pick(document.body) || pick(document.documentElement) || [255, 255, 255];
    const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return lum < 128;
  } catch { return false; }
}

function reportTheme() {
  const dark = pageIsDark();
  try { PARENT.postMessage({ __ve: "evt", type: "theme", dark }, "*"); } catch { /* ignore */ }
  try { if (refs && refs.panel) refs.panel.dataset.dark = dark ? "1" : "0"; } catch { /* ignore */ }
}

async function boot() {
  forceSelectImportant();
  try { setTimeout(() => { loadSteps().catch(() => {}); }, 500); } catch { /* ignore */ }
  // Версия ядра отображается в заголовке панели. Нажмите, чтобы обновить предварительный просмотр ядра (DSH Старый ярлык, который открыт, автоматически не поменяет ядро)
  try {
    const vEl = ui("#veVer");
    if (vEl) {
      vEl.textContent = "v" + VE_VERSION;
      vEl.addEventListener("click", () => { try { location.reload(); } catch { /* ignore */ } });
      vEl.addEventListener("pointerdown", (e) => e.stopPropagation());
    }
  } catch { /* ignore */ }
  // auto Компонент режима должен следить за изменением прозрачности соседнего слоя (регулярно синхронизируется, а также синхронизируется при прокрутке)
  try { setInterval(syncAutoOverlays, 250); } catch { /* ignore */ }
  try {
    if (!PURE_BOOT && !document.getElementById("__ve_docktab")) {
      try {
        const DOCK_KEY = "ve:dockClosed";
        // Стиль: ручка и ящик движутся медленно одновременно. / такая же продолжительность (.26s cubic-bezier(.22,1,.36,1))
        if (!document.getElementById("__ve_docktab_style")) {
          const st = document.createElement("style");
          st.id = "__ve_docktab_style";
          st.textContent = [
            "#__ve_docktab{position:fixed;left:0;top:50%;transform:translateY(-50%);z-index:2147483000;width:24px;height:62px;",
            "border:1px solid #dbe1ea;border-left:none;border-radius:0 11px 11px 0;background:linear-gradient(180deg,#ffffff,#f6f8fb);color:#475569;",
            "font:600 17px/1 system-ui,sans-serif;cursor:pointer;box-shadow:6px 8px 20px rgba(15,23,42,.12);display:flex;align-items:center;justify-content:center;",
            "padding:0;user-select:none;-webkit-user-select:none;pointer-events:auto;",
            "transition:left .26s cubic-bezier(.22,1,.36,1),transform .26s cubic-bezier(.22,1,.36,1),box-shadow .2s ease,background .2s ease}",
            "#__ve_docktab:hover{background:linear-gradient(180deg,#ffffff,#eef2ff);box-shadow:6px 10px 26px rgba(15,23,42,.18)}",
            "#__ve_docktab .__ve_glyph{display:block;line-height:1;transition:transform .26s cubic-bezier(.22,1,.36,1)}",
            "#__ve_docktab[data-open=\"1\"] .__ve_glyph{transform:rotate(45deg)}",
            "#__ve_docktab:hover .__ve_glyph{transform:rotate(45deg) scale(1.06)}",
          ].join("");
          document.head.appendChild(st);
        }
        const tab = document.createElement("div");
        tab.id = "__ve_docktab";
        tab.innerHTML = '<span class="__ve_glyph">+</span>';
        tab.title = "Разверните панель компонентов (B / нажмите)";
        tab.setAttribute("contenteditable", "false");
        tab.setAttribute("role", "button");
        tab.setAttribute("data-ve-editor-ui", "1");
        tab.setAttribute("data-open", "0");
        tab.setAttribute("tabindex", "-1");
        document.documentElement.appendChild(tab);

        const getDock = () => shadow && shadow.querySelector(".ve-left");
        const placeTab = () => {
          try {
            const dock = getDock();
            if (!dock) return;
            const closed = dock.getAttribute("data-closed") === "1";
            // Бесшовная посадка: ручка при открывании прилегает к правому краю ящика (-1px наложение штриха) и возврат к левому краю экрана в свернутом виде
            tab.style.left = closed ? "0px" : Math.round(14 + (dock.offsetWidth || 144) - 1) + "px";
            tab.setAttribute("data-open", closed ? "0" : "1");
            tab.title = closed ? "Разверните панель компонентов (B / нажмите)" : "Свернуть панель компонентов (B / нажмите)";
          } catch { /* ignore */ }
        };
        const syncDock = () => {
          const dock = getDock();
          if (!dock) return;
          const closing = dock.getAttribute("data-closed") !== "1";
          dock.setAttribute("data-closed", closing ? "1" : "0");
          try { localStorage.setItem(DOCK_KEY, closing ? "1" : "0"); } catch { /* ignore */ }
          placeTab();
        };
        window.__veDockTabSync = placeTab;
        try {
          const dock0 = getDock();
          const saved = localStorage.getItem(DOCK_KEY);
          if (dock0) dock0.setAttribute("data-closed", saved === null ? "1" : (saved === "1" ? "1" : "0"));
        } catch { /* ignore */ }
        placeTab();
        setTimeout(placeTab, 60);
        setTimeout(placeTab, 320);
        tab.addEventListener("click", () => { syncDock(); });
        window.addEventListener("resize", placeTab);
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }

  try { setTimeout(reportTheme, 300); setInterval(reportTheme, 4000); } catch { /* ignore */ }
  try { setTimeout(() => postToParent("autosave", { on: S.autoSave }), 400); } catch { /* ignore */ }
  // Новый/Параметры вставляемых элементов объединены на странице «Компоненты» правой панели: переместите поля из старого всплывающего слоя в панель.
  try {
    const ovBody = shadow.querySelector("#ovPanel .ve-mb");
    const paneOv = shadow.querySelector('[data-pane="ov"]');
    if (ovBody && paneOv) {
      while (ovBody.firstChild) paneOv.appendChild(ovBody.firstChild);
      const old = shadow.getElementById("ovPanel");
      if (old) old.remove();
    }
  } catch { /* ignore */ }
  // Сайт часто ::selection Установите светлый цвет (например, rgba(255,255,255,.2)), который невидим на панели с белым фоном;
  // здесь на странице head Закройте четкий выбранный цвет, чтобы обеспечить"Выбрано, но не видно выделения"Никогда больше не повторится.
  try {
    if (!document.getElementById("__ve_selection")) {
      const st = document.createElement("style");
      st.id = "__ve_selection";
      st.textContent = "::selection{background:#2f5cff!important;color:#fff!important}";
      document.head.appendChild(st);
    }
  } catch { /* ignore */ }
  // Входной прыжок (meta refresh / location.replace) потеряет параметры: запомните и восстановите их на новой странице
  try {
    if (/[?&]ve=1/.test(location.search)) sessionStorage.setItem("__ve_params", location.search);
    else if (window.parent !== window) {
      const saved = sessionStorage.getItem("__ve_params");
      if (saved && /[?&]ve=1/.test(saved) && !/[?&]ve=/.test(location.search)) {
        location.replace(location.pathname + saved + location.hash);
        return;
      }
    }
  } catch { /* ignore */ }
  try {
    const probeEl = shadow.querySelector(".ve-row label") || shadow.getElementById("panel");
    console.info(
      "[ve][diag2] version=" + VE_VERSION +
      " | userSelect(panel)=" + (probeEl ? getComputedStyle(probeEl).userSelect : "?") +
      " | userSelect(body)=" + getComputedStyle(document.body).userSelect +
      " | host=" + host.style.getPropertyValue("user-select") +
      " | embedded=" + (S.embedded ? "1" : "0") +
      " | on=" + (S.on ? "1" : "0") +
      " | preview=" + (S.preview ? "1" : "0") +
      " | search=" + (location.search || "-") +
      " | ta.disabled=" + (shadow.getElementById("tContent") ? shadow.getElementById("tContent").disabled : "?") +
      " | ta.readOnly=" + (shadow.getElementById("tContent") ? shadow.getElementById("tContent").readOnly : "?") +
      " | ta.userSelect=" + (shadow.getElementById("tContent") ? getComputedStyle(shadow.getElementById("tContent")).userSelect : "?") +
      " | ta.pointerEvents=" + (shadow.getElementById("tContent") ? getComputedStyle(shadow.getElementById("tContent")).pointerEvents : "?") +
      " | iframe=" + (window.parent !== window ? "1" : "0") +
      " | href=" + location.href +
      " | selStyle=" + (document.getElementById("__ve_selection") ? "1" : "0")
    );
  } catch { /* ignore */ }
  try {
    const res = await fetch(`${API}/overrides`, { cache: "no-store" });
    if (res.ok) {
      try {
        if (res.headers.get("x-ve-source-stale") === "1") {
          toast("Исходный файл был изменен внешним образом: старая запись редактирования была скопирована и деактивирована, а последняя версия исходного кода считывается.", 5000);
        }
      } catch { /* ignore */ }
      const raw = await res.json();
      S.overrides = stripEditorUiKeys(normalizeKeyMap(raw));
      // Если произошло слияние, запишите нормализованный результат обратно на сервер, чтобы в следующий раз избежать двух типов слияний. key
      try {
        if (raw && JSON.stringify(Object.keys(raw).sort()) !== JSON.stringify(Object.keys(S.overrides).sort())) {
          // Да key быть нормализованным/Очистка: напишите ответ, чтобы избежать повторения в следующий раз.
          fetch(`${API}/replace-overrides`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-ve-token": TOKEN },
            body: JSON.stringify({ overrides: S.overrides, label: "normalize-keys" }),
          }).catch(() => {});
        }
      } catch { /* ignore */ }
    }
  } catch { S.overrides = {}; }
  refreshStylesheet();
  // ПРИМЕЧАНИЕ. Вставка компонентов (__overlay) может быть определено только следующим образом applyOverlays Рендеринг один раз;
  // Если вы выполните рендеринг здесь еще раз, появятся два перекрывающихся компонента. DOM, перетащив один из них и оставив другой на месте → Это похоже на «остаточное изображение».
  for (const [key, entry] of Object.entries(S.overrides)) {
    if (!entry?.__overlay && keyToSelector(key)) applyDom(key, entry);
  }
  applyOverlays(S.overrides);
  syncPinnedOverlays();
  // Только ручное сохранение: автосохранение и восстановление черновиков отключены.
  S.autoSave = false;
  try { localStorage.setItem(AUTO_KEY, "0"); } catch { /* ignore */ }
  clearDraft();
  bindAutoSaveLifecycle();
  try { S.pending = stripEditorUiKeys(normalizeKeyMap(S.pending)); } catch { /* ignore */ }
  updateQuickState();
  const ai = await fetch(`${API}/config`).then((r) => r.json()).catch(() => null);
  if (ai?.ai) {
    ui("#setModel").value = ai.ai.model || "";
    if (!ai.ai.configured) ui("#aiHint").textContent = "Еще не настроено AI интерфейс.";
  }
  // Независимый лаунчер (окно верхнего уровня, список страниц не отправляется хостом): напрямую спросите локального /ve/plugin/pages, 
  // Пусть плавающая навигационная капсула в редакторе также будет отображать страницы в чисто локальном режиме.
  try {
    if (ai && ai.root && window.parent === window && !PAGE_NAV_OFF) {
      const pr = await fetch("/ve/plugin/pages?dir=" + encodeURIComponent(String(ai.root)), { cache: "no-store" });
      const pd = pr.ok ? await pr.json().catch(() => null) : null;
      if (pd && Array.isArray(pd.pages) && pd.pages.length) {
        S.pages = pd.pages.map((p) => ({ path: p.path, title: p.title || p.name || p.path }));
        try { S.currentPage = decodeURIComponent(location.pathname) || "/"; } catch { S.currentPage = "/"; }
        updatePageNavUI();
      }
    }
  } catch { /* ignore */ }
  // Обновить/Ядро повторно внедряется после вырезания страницы: из sessionStorage Восстановить список страниц (тот же источник предварительного просмотра),
  // Убедитесь, что верхняя навигационная капсула не исчезнет, потому что хост не отправил повторно сообщение.
  try {
    if (!Array.isArray(S.pages) && !PAGE_NAV_OFF) {
      const raw = sessionStorage.getItem("ve:pages");
      const cached = raw ? JSON.parse(raw) : null;
      if (cached && Array.isArray(cached.pages) && cached.pages.length) {
        S.pages = cached.pages;
        try { S.currentPage = decodeURIComponent(location.pathname) || "/"; } catch { S.currentPage = "/"; }
        updatePageNavUI();
        // ?ve=1 позволит setMode() раньше, чем boot() Выполнить (списка страниц на тот момент не было), поэтому после восстановления он снова отобразится.
        if (S.on) applyPageNavDefault();
      }
    }
  } catch { /* ignore */ }
  try { bindPageNavUI(); } catch { /* ignore */ }
  console.info("[ve] Введен визуальный редактор: нажмите на правый нижний угол «✎ Редактировать начало");
}

boot().then(() => {
  // Хостинг (DSH плагин) iframe При встраивании: автоматический переход в режим редактирования, скрытие встроенной панели инструментов и отчет ready
  const q = new URLSearchParams(location.search);
  // Входной прыжок может быть потерян query;Пока существует родительское окно (размещенное на iframe Встроить) обрабатывается в режиме встраивания.
  S.embedded = q.get("ve_embed") === "1" || q.get("ve") === "1" || Boolean(PARENT);
  try { if (q.get("ve_tb") === "top") refs.ui.classList.add("tb-top"); } catch { /* ignore */ }
  // Из «⛶ Откроется новое окно: независимое окно, прямой вход в состояние редактирования (панель инструментов/Доки компонентов все есть)
  if (!S.embedded && q.get("ve_win") === "1" && !S.on) setMode();
  if (S.embedded) {
    refs.ui.classList.add("ve-embed");
    if (!S.on) setMode();
    setTimeout(() => postToParent("ready", { href: location.href, embedded: true }), 60);
  } else if (PARENT) {
    postToParent("ready", { href: location.href, embedded: false });
  }
  // Окно чистого просмотра(URL принести ve_pure=1): После обновления это по-прежнему чистый предварительный просмотр без какого-либо интерфейса редактора, подходящий для записи анимации открытия экрана.
  if (q.get("ve_pure") === "1") {
    try {
      S.preview = true;
      refs.ui.classList.add("ve-pure-hard");
      applyPreview();
    } catch { /* ignore */ }
  }
});

// При открытии из «нового окна» будет подсказано, как перейти в полноэкранный режим.
try {
  if (new URLSearchParams(location.search).get("ve_win") === "1") {
    setTimeout(() => {
      try {
        toast("Независимое окно: изменения вступают в силу в режиме реального времени; нажать F11 Полный экран, если хотите видеть только экран, нажмите «Предварительный просмотр»", 6000);
      } catch { /* ignore */ }
    }, 1200);
  }
} catch { /* ignore */ }

// Облегчает автоматическое тестирование / скриншот / Вторичное развитие
const query = new URLSearchParams(location.search);
if (query.get("ve") === "1") {
  if (!S.on) setMode();
  const target = query.get("sel");
  if (target) {
    setTimeout(() => {
      const el = document.querySelector(target);
      if (el) select(el);
    }, 260);
  }
}
window.__VE__ = { S, save, buildOps, select, mutate, setMode, elementKey, keyToSelector, applyOpsLocal, collectInRect, setAutoSave, isDirty, writeDraft, restoreDraft };
window.__VE_DEBUG__ = { styleToCss, effectiveEntries, refreshStylesheet, scheduleStyles };
