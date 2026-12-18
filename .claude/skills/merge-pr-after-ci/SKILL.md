---
name: merge-pr-after-ci
description: Use when the user asks to watch a pull request's CI and merge it when it goes green, then clean up branches, update local main and watch the production deploy for this project (march-madness-game on GitHub + Vercel + Supabase).
---

# Merge a PR after CI

The user invoking this skill (or asking for this flow) is the go-ahead to merge **this one PR once every required check is green**. It is not a go-ahead to merge on red, to push fixes, to rerun jobs or to touch the hosted database.

## 1. Find the PR

- `gh pr view --json number,url,state,isDraft,headRefName,mergeable` on the current branch.
- On `main`, or no PR for the branch: `gh pr list --state open`. Exactly one open PR → use it; more than one → ask which.
- Stop and report if it is a draft, closed, or `mergeable` is `CONFLICTING`.
- `git status` must be clean and the branch pushed (`git status -sb` shows no `ahead`). If the user pushed review changes, `git fetch` and note the new head commit.

## 2. Watch the PR's CI

Run in the background (`run_in_background: true`) and wait for the notification; do not poll:

```bash
gh pr checks <n> --watch --interval 30 >/dev/null 2>&1; gh pr checks <n>
```

`gh pr checks` exits 8 while checks are pending; that is not a failure.

| Check | Required | Notes |
|---|---|---|
| Lint, type-check, test | yes | ~2 min |
| End-to-end tests | yes | ~6-7 min |
| Database tests | yes | ~1 min |
| Vercel | yes | preview deploy |
| Vercel Preview Comments | yes | |
| Supabase Preview | no | `skipping` is normal |

## 3. If any check fails: report, don't merge

For each failed job, find out why before reporting:

```bash
gh run view <run-id> --log-failed | tail -80     # run id is in the check's URL
```

Report per failed check: the job, the failing step or test, the error lines, and your diagnosis (code bug vs. flake vs. infra). Known non-code failures:

- **Database tests: port 54322 already in use** on the runner → infra flake.
- **End-to-end: a layout/overlap or timing check** that passed on the PR's other runs → likely flake; say which test and attach the evidence.

The `gh` token in this repo **cannot rerun workflow runs**. Ask the user to rerun the failed job from the Actions page, then watch again. Never merge with a failed or pending required check, and do not push a fix without asking.

## 4. Merge, clean up branches and update local main

Cleanup is part of the job, not optional: the user expects to come back to a repo with only `main`, matching `origin/main`.

```bash
gh pr merge <n> --merge --delete-branch        # merge commit, never squash/rebase
git checkout main
git pull --ff-only
git fetch --prune                              # drops origin/<branch> and other deleted remotes
```

Then remove the working branches:

1. **Remote PR branch.** `git ls-remote --heads origin <branch>` must print nothing. If it is still there (`--delete-branch` can skip it), run `git push origin --delete <branch>`.
2. **Local PR branch.** `git branch -d <branch>`. Use `-D` only when `-d` refuses and you have confirmed the PR shows `MERGED` (`gh pr view <n> --json state`).
3. **Worktrees.** For each `git worktree list` entry on a merged branch: `git worktree remove <path>`.
4. **Other merged branches.** `git branch --merged main` lists local branches already in main; delete each one except `main` with `git branch -d`. Leave unmerged branches alone, but name them in the report.

Verify:

```bash
git branch -a                                  # expect main, origin/main, origin/HEAD (+ any unmerged branches you reported)
git status -sb                                 # expect "## main...origin/main" with no ahead/behind
git log --oneline -1                           # the merge commit
```

## 5. Watch main's CI and the production deploy

```bash
gh run list --branch main --limit 1            # the run for the merge commit
gh run watch <run-id> --exit-status --interval 30 >/dev/null 2>&1; gh run view <run-id> --json jobs --jq '.jobs[] | "\(.name) \(.conclusion)"'
gh api repos/NLeebs/march-madness-game/commits/<merge-sha>/status --jq '.statuses[] | "\(.context) \(.state) \(.description)"'
```

Run the watch in the background. Vercel must reach `success` ("Deployment has completed"). A main-CI failure after merge is reported exactly like step 3.

**Migrations:** if the PR touched `supabase/migrations/**`, the `Deploy migrations` workflow also runs on main. Watch it, and check its log says `Applying migration ...` and not `Remote database is up to date` (the latter means the Supabase GitHub integration applied it instead).

## 6. Smoke-test production

The production site is `https://www.madnessgame.app` (the apex domain answers 307 to `www`; use `curl -sL`).

```bash
for p in / /dashboard /api/years; do curl -sL -o /dev/null -w "$p %{http_code}\n" "https://www.madnessgame.app$p"; done
curl -sL https://www.madnessgame.app/api/years | head -c 150        # JSON list of years
curl -s -w " %{http_code}\n" -X POST -H "content-type: application/x-sentry-envelope" \
  https://www.madnessgame.app/monitoring --data-binary $'{"dsn":"https://abc@o1.ingest.sentry.io/1"}\n{"type":"event"}\n{}'
```

Expected: 200, 200, 200; years JSON; `DSN not allowed 403` from the Sentry tunnel. A plain POST to `/monitoring` without the envelope content type answers **404 by design** (the rewrite matches on that header); that is not a broken tunnel.

You cannot read Vercel build logs. If the PR changed build, Sentry or Next config, ask the user to check the build log (for example, `Successfully uploaded source maps to Sentry`) and to report any warnings.

## 7. Report

One message, in this order:
1. Merged as `<sha>` (PR link), or not merged and why.
2. Each failed check with its cause (or "all checks green").
3. Branch cleanup: remote and local branches deleted (by name), worktrees removed, any unmerged branches left, and local `main` at `<sha>` matching `origin/main`.
4. Main CI, deploy and migration results, and the smoke-test results.
5. Anything the user must do (rerun a job, check the build log).

Then update the project memory for the work the PR belonged to (merged date, merge sha, deploy result).

## Common mistakes

| Mistake | Instead |
|---|---|
| Treating exit 8 from `gh pr checks` as a failure | It means pending; wait for the watch to finish |
| Polling with `sleep` loops | One background `--watch`, wait for the notification |
| Calling a red check "flaky" without the log | Read `--log-failed` and quote the error |
| Trying `gh run rerun` | The token can't; ask the user |
| Curling `madnessgame.app` and reading 307 as a failure | Use `www.` or `curl -L` |
| Plain POST to `/monitoring` → 404 → "tunnel broken" | Send the envelope content type; expect 403 for a foreign DSN |
| Squash-merging | `--merge` (the repo uses merge commits) |
| Trusting `--delete-branch` and moving on | Check the remote with `git ls-remote`, delete the local branch, prune, and confirm `main...origin/main` |
| Deleting an unmerged branch to "tidy up" | Only `git branch -d` branches in `--merged main`; report the others |
