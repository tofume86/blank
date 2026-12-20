# ai-baselines

`visual baseline` / `visual check` keep screenshots and `manifest.json` here
(`tools/ai-baselines/visual/<name>/`), so baselines survive `.aidebug` cleanup
and are tracked by git.

Generate or update a baseline intentionally after reviewing the diff:

```sh
node tools/ai-debug/index.mjs start --app
node tools/ai-debug/index.mjs visual baseline --name home --url /index.html \
  --viewports 360x800,412x915,768x1024,1280x900 --themes light,dark
node tools/ai-debug/index.mjs visual check --name home
node tools/ai-debug/index.mjs stop
```

Reports, diff images and screenshots always go to the ignored `.aidebug/`.
