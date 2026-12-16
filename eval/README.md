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

| condition | `nosticsCollector` in `vite.config.ts`       | Claude plugin (`--plugin-dir` this repo) |
| --------- | -------------------------------------------- | ---------------------------------------- |
| `none`    | no                                           | no                                       |
| `vite`    | yes                                          | no                                       |
| `plugin`  | no (the `UserPromptSubmit` hook must add it) | yes                                      |
| `full`    | yes                                          | yes                                      |

`plugin` and `full` are only for agents with plugin support (Claude).

## Run

You need `pnpm`, `agent-browser`, and the agent CLI. Build the repo first: the runner packs the local `nostics` and `@nostics/unplugin` as tarballs.

```bash
pnpm build

node eval/run.ts noop -c none          # harness check: expect fixed=false, productKept=true
node eval/run.ts claude -m sonnet -n 3 # all 4 conditions, 3 times each
node eval/run.ts claude -m opus -c none,full
node eval/run.ts codex -m gpt-5.5      # none + vite
node eval/run.ts fx                    # default fx model, none + vite
node eval/run.ts opencode -m anthropic/claude-sonnet-5-5
node eval/run.ts --report              # table of all results so far
```

Options: `-m` model, `-c` conditions (comma separated), `-n` runs per condition, `--timeout` seconds per agent run (default 900), `--keep` keeps the temp app dir.

Agents run with all permissions bypassed in a temp dir (outside this repo). Each run goes to `eval/results/<id>/` (`transcript.jsonl`, `diff.patch`, `console.txt`, `vite.log`, `result.json`). `eval/results/summary.jsonl` collects all runs for `--report`. To add an agent, add an entry to `AGENTS` in `run.ts`.

## Limits

- One scenario, so use `-n` to get a useful sample.
- Claude runs with `--setting-sources project,local` to skip user plugins, but personal skills (`~/.claude/skills`) and the user `CLAUDE.md` still load. Other agents load their global config as is.
