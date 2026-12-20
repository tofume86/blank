# ai-baselines

`visual baseline` / `visual check` keep screenshots and `manifest.json` here
(`tools/ai-baselines/visual/<name>/`), so baselines survive `.aidebug` cleanup
and are tracked by git.

Generate or update a baseline intentionally after reviewing the diff.
Since the app has no auto theme (theme is stored in `localStorage` under
`blank:theme`), dark baselines use `--steps` to set it and reload:

```sh
node tools/ai-debug/index.mjs start
node tools/ai-debug/index.mjs visual baseline --name home --url /index.html \
  --viewports 360x800,412x915,768x1024,1280x900 --steps "wait 800"
node tools/ai-debug/index.mjs visual baseline --name home-dark --url /index.html \
  --viewports 360x800,412x915,768x1024,1280x900 \
  --steps "eval \"localStorage.setItem('blank:theme','dark')\"; reload; wait 800"
node tools/ai-debug/index.mjs visual check --name home
node tools/ai-debug/index.mjs stop
```

Current sets: `home`, `catalog`, `subject`, `test`, `result` (4 viewports),
`sheet`, `modal` (360x800, 412x915) and their `-dark` twins.
`result` opens the result screen via `eval` clicks on `#submitBtnBottom` and
`#modalConfirm`; `sheet`/`modal` open the sheet/modal the same way.

Reports, diff images and screenshots always go to the ignored `.aidebug/`.
