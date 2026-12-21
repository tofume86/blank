#!/usr/bin/env node
/**
 * Запуск web-visual-editor (standalone) для страницы «Черчение».
 *
 * По умолчанию открывает стартовую страницу с выбором:
 *   - Версия для ПК (обычное окно)
 *   - Версия для телефона (узкое окно 430×900, мобильная вёрстка)
 *   - Открыть обе версии сразу
 *
 * Запуск:
 *   node tools/visual-editor/start-cherchenie.mjs
 *   node tools/visual-editor/start-cherchenie.mjs --device pc
 *   node tools/visual-editor/start-cherchenie.mjs --device phone
 *   node tools/visual-editor/start-cherchenie.mjs --no-open
 *   node tools/visual-editor/start-cherchenie.mjs --port 5271
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn, exec, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

function arg(name, fallback = "") {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
}

const port = String(arg("port", process.env.VE_PORT || "5270"));
const device = String(arg("device", "")).toLowerCase();
const noOpen = process.argv.includes("--no-open");
const baseUrl = `http://127.0.0.1:${port}`;
const editUrl = `${baseUrl}/cherchenie/index.html?ve_win=1`;
const startUrl = `${baseUrl}/tools/visual-editor/start.html`;

function openBrowser(url) {
  if (process.platform === "win32") exec(`start "" "${url}"`);
  else if (process.platform === "darwin") exec(`open "${url}"`);
  else exec(`xdg-open "${url}"`);
}

function findBrowserExe() {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ];
  return candidates.find((p) => fs.existsSync(p)) || "";
}

function screenWorkArea() {
  try {
    const out = execFileSync("powershell", [
      "-NoProfile", "-Command",
      "Add-Type -AssemblyName System.Windows.Forms; $w=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; Write-Output \"$($w.Width) $($w.Height) $($w.X) $($w.Y)\"",
    ], { encoding: "utf8", timeout: 5000 }).trim();
    const parts = out.split(/\s+/).map(Number);
    if (parts.length >= 2 && parts[0] > 0 && parts[1] > 0) {
      return { w: parts[0], h: parts[1], x: parts[2] || 0, y: parts[3] || 0 };
    }
  } catch { /* ignore */ }
  return null;
}

function openPhoneWindow(url, width, height) {
  const exe = findBrowserExe();
  if (exe) {
    const area = screenWorkArea();
    const args = [
      `--app=${url}`,
      `--window-size=${width},${height}`,
      "--new-window",
      "--no-first-run",
      "--no-default-browser-check",
    ];
    if (area) {
      const left = Math.round(area.x + Math.max(0, (area.w - width) / 2));
      const top = Math.round(area.y + Math.max(0, (area.h - height) / 2));
      args.push(`--window-position=${left},${top}`);
    }
    const child = spawn(exe, args, { detached: true, stdio: "ignore" });
    child.unref();
    return;
  }
  openBrowser(url);
}

function openTarget() {
  if (device === "phone") {
    openPhoneWindow(editUrl, 430, 900);
  } else if (device === "pc") {
    openBrowser(editUrl);
  } else {
    openBrowser(startUrl);
  }
}

function serverAlreadyRunning() {
  return new Promise((resolve) => {
    const req = http.get(`${baseUrl}/__ve/config`, (res) => {
      res.resume();
      resolve(Boolean(res.statusCode && res.statusCode < 500));
    });
    req.on("error", () => resolve(false));
    req.setTimeout(900, () => { req.destroy(); resolve(false); });
  });
}

async function main() {
  if (await serverAlreadyRunning()) {
    if (!noOpen) openTarget();
    else console.log(`Сервер уже запущен: ${startUrl}`);
    return;
  }

  const args = [
    path.join(HERE, "server.mjs"),
    "--root", ROOT,
    "--port", port,
    "--data", ".ve-data",
    "--css-out", "cherchenie/editor-overrides.css",
    "--no-open",
  ];

  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: "inherit" });

  child.on("exit", (code) => {
    process.exit(typeof code === "number" ? code : 0);
  });

  if (noOpen) return;

  let tries = 0;
  const probe = () => {
    tries += 1;
    const req = http.get(`${baseUrl}/__ve/config`, (res) => {
      res.resume();
      if (res.statusCode && res.statusCode < 500) {
        openTarget();
      } else if (tries < 40) {
        setTimeout(probe, 250);
      }
    });
    req.on("error", () => {
      if (tries < 40) setTimeout(probe, 250);
    });
    req.setTimeout(1000, () => req.destroy());
  };
  setTimeout(probe, 150);
}

main();
