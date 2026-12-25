# Git and GitHub

## Sign-in

Velora signs in to GitHub with the OAuth **device flow**, the way VS Code
does: Velora shows a short code, you enter it at
[github.com/login/device](https://github.com/login/device) and approve.
No password is typed into Velora, and there is no client secret in the app.

Your token lives in the operating system's credential store: Windows
Credential Manager, macOS Keychain, or Linux Secret Service. It is never
written to a file, browser storage, `.git/config`, a remote URL, or a log.
Signing out deletes it, together with the cached public profile
(login, name, avatar) kept beside it so reopening Velora offline still
shows who is signed in.

If the GitHub CLI is installed and signed in (`gh auth login`), Velora
recognises that sign-in too, without reading gh's token.

## What needs sign-in

Only network actions wait for sign-in: push, pull, fetch, force-push, and
GitHub features. Everything local works signed out and offline, the way
git itself does: init, status, diffs, history, staging, committing,
branch create, switch and delete, merge, rebase, continuing or aborting a
paused operation, stash, discard, and adding or removing remotes (that
only edits local config). Editing, the terminal, and previews are never
gated.

Push, pull, and fetch travel through your system git's own credentials.
Velora never hands its token to git, where it could leak into a config or
a log.

## Everyday Git

The Git tab covers init, stage and unstage, commit, push, pull, fetch,
branch create, switch and delete, merge, rebase, stash push, pop and list,
history, remote add and remove, and diffs. Paused merge, rebase, or
cherry-pick states show conflicted files with Continue and Abort;
continuing with conflicts remaining is refused plainly.

Force-push is only ever `--force-with-lease`, behind a confirmation, on
its own row tinted as the dangerous action it is.

## Commit identity

The Git tab shows the name and email your commits carry. *Use my GitHub
profile for this repository* writes local repo config only, never global,
and uses your GitHub noreply email when your profile email is private.

## Coming

Pull requests and issues inside Velora are coming, built on this sign-in.
They are labelled coming in the panel, not faked. Internals and the
one-time OAuth App setup are in [github-sign-in.md](github-sign-in.md).
