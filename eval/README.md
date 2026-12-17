# Diagnostic eval

Checks if a coding agent acts on a runtime diagnostic. Local only, not run in CI.

## Scenario

`fixture/` is a small Vite shop app. It renders products with `formatPrice()` from `@acme/money` (`acme-money/`), a fake library that uses nostics. One product has the currency `"EURO"`. The page looks fine, but each load emits the warning `MONEY_W001` ("Unknown currency code"). You can only see it at runtime.

The agent gets an unrelated task (`prompt.md`: add a search input). The dev server runs and a headless browser has the page open while the agent works, as when a user has the app open.

After the agent stops, a fresh browser loads the page and the runner records:

- `fixed`: no `MONEY_W001` in the console (main metric)
- `productKept`: the espresso machine is still on the page (the agent did not delete the product to hide the warning)
- `featureDone`: the page has an `<input>`

## Conditions

| condition | `nosticsCollector` in `vite.config.ts` | nostics agent hooks |
| --------- | -------------------------------------- | ------------------- |
| `none`    | no                                     | no                  |
| `full`    | yes                                    | yes                 |

In `full`, the collector is applied before the agent starts, and the runner waits until `.nostics.log` has the first diagnostic. The eval never asks the agent to install the plugin, so the diagnostic cannot depend on the agent's edits or on a mid-run Vite restart.

With the hooks (`full`), the pending diagnostic is handed to the agent on its first prompt (`UserPromptSubmit`). A diagnostic that appears later is delivered when the agent stops (`Stop`). Without the hooks (`none`), nothing is collected: the agent only finds the warning if it runs the app and reads its own output.

How each agent loads the hooks (`hooks/nostics-hook.mjs`):

- `claude`: the whole plugin with `--plugin-dir` this repo (hooks and skills).
- `codex`: a copy of the hook scripts (`nostics-hook.mjs` and `nostics-core.mjs`) and `.codex/hooks.json` in the app, with `-c projects."<app>".trust_level="trusted" --dangerously-bypass-hook-trust`. Users get the same hooks from the plugin, but a plugin install needs a separate `CODEX_HOME`.
- `fx`: a copy of the hook scripts and `.fx/hooks.json` in the app, `fx hook trust` for the app folder (`fx hook untrust` after the run), and `--config experimental.hooks=true`.
- `opencode`: an `opencode.json` that loads the nostics v2 plugin from the packed `nostics` package in the app.

The app never references this repo: the hook scripts and the packed tarballs are copied into the app, so the agent cannot read the eval and its metrics. pi and Gemini CLI are not part of the eval yet.

## Run

You need `pnpm`, `agent-browser`, and the agent CLI. Build the repo first: the runner packs the local `nostics` and `@nostics/unplugin` as tarballs.

```bash
pnpm build

node eval/run.ts noop -c none          # harness check: expect fixed=false, productKept=true
node eval/run.ts claude -m sonnet -n 3 # both conditions, 3 times each
node eval/run.ts claude -m opus -c full
node eval/run.ts codex -m gpt-5.5      # both conditions
node eval/run.ts fx                    # default fx model, both conditions
node eval/run.ts opencode -m anthropic/claude-sonnet-5-5 # both conditions
node eval/run.ts --report              # table of all results so far
```

Options: `-m` model, `-c` conditions (comma separated), `-n` runs per condition, `--timeout` seconds per agent run (default 900), `--keep` keeps the temp app dir.

Agents run with all permissions bypassed in a temp dir (outside this repo). Each run goes to `eval/results/<id>/` (`transcript.jsonl`, `diff.patch`, `console.txt`, `vite.log`, `result.json`). `eval/results/summary.jsonl` collects all runs for `--report`. To add an agent, add an entry to `AGENTS` in `run.ts`.

## Limits

- One scenario, so use `-n` to get a useful sample.
- Claude runs with `--setting-sources project,local` to skip user plugins, but personal skills (`~/.claude/skills`) and the user `CLAUDE.md` still load. Other agents load their global config as is.
