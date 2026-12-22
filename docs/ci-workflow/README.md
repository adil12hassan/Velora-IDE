# Branch CI for release branches

## Why this file exists

Each Velora release is developed on its own `release/*` branch, for
example `release/0.3.3`. The installed CI workflow only ran on pushes
to `main` and on pull requests, so pushes to a release branch were
never checked. That meant Rust changes could sit on the branch without
ever compiling in CI, and the first real check would happen at merge
time.

`ci.yml` in this folder is the same CI workflow with one change: the
triggers. It now runs on:

- pushes to `main`
- pushes to any `release/*` branch
- pull requests into `main` or any `release/*` branch
- manual runs from the Actions tab (`workflow_dispatch`)

The jobs are unchanged: the TypeScript interface type-checks and
builds on Linux, and the Rust core is format-checked, compiled,
linted with clippy, and tested on Windows.

## Why it lives in docs

Muse's GitHub connection cannot push files under
`.github/workflows/`, so this updated workflow is committed here and
copied into place once, by hand. After that one copy, every future
`release/*` branch gets CI automatically, because the trigger matches
the branch name pattern, not one specific branch.

## The one copy step

From the repository root, on the `release/0.3.3` branch:

```powershell
git switch release/0.3.3
git pull
Copy-Item docs\ci-workflow\ci.yml .github\workflows\ci.yml -Force
git add .github\workflows\ci.yml
git commit -m "ci: run CI on release branches too"
git push
```

That push itself triggers the first branch CI run, because the new
trigger is part of the workflow being pushed. Watch it in the
repository's Actions tab. If you want a run before copying, opening a
pull request from `release/0.3.3` into `main` already triggers the
existing CI today.

## Merge safety

CI only checks code; it publishes nothing. The release workflow,
`.github/workflows/release.yml`, runs only when a version tag like
`v0.3.3` is pushed. Merging a release branch into `main` therefore
triggers CI on `main` and nothing else: no release is created and no
installer is built until a tag is pushed on purpose.
