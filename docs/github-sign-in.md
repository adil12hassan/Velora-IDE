# GitHub sign-in in Velora

Velora signs in to GitHub the way VS Code does, using GitHub's OAuth
**device flow**: Velora shows a short code, you enter it at
[github.com/login/device](https://github.com/login/device) and
approve, and GitHub hands Velora a token. Your password never touches
Velora, and there is no client secret in the app.

Sign-in is required only for network actions: push, pull, fetch,
force-push, and GitHub features. Local Git - committing, branching,
merging, rebasing, stashing, discarding, managing remotes, viewing
status, diffs and history - works signed out and offline. Editing,
the terminal and previews are never gated.

The token lives in the operating system's credential store (Windows
Credential Manager, macOS Keychain, Linux Secret Service). It is
never written to a file, `.git/config`, a remote URL or a log, and
signing out deletes it. Reopening Velora keeps the sign-in: the
saved token is removed only if GitHub itself rejects it, never
because the network was not ready or GitHub was briefly unreachable.
The public profile is cached beside the token, so an offline reopen
still shows who is signed in, with a plain note that GitHub could
not confirm it just now. Push/pull/fetch still travel through the
system git's own credentials - Velora does not hand its token to git,
where it could leak into a config or a log.

If the GitHub CLI is installed and signed in (`gh auth login`),
Velora recognises that sign-in too and never reads gh's token.

## One-time setup (Adil)

Device flow needs a GitHub OAuth App, which only the account owner
can create:

1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth
   App**.
2. Application name: `Velora`
3. Homepage URL: `https://velora-website-rho-three.vercel.app`
4. Authorization callback URL: anything - device flow doesn't use
   it. The homepage URL again is fine.
5. Register the application, then open its settings and enable
   **Device flow** ("Enable Device Flow" checkbox). This step is
   required; without it GitHub refuses the sign-in code.
6. Copy the **Client ID**. It is public and safe to ship in the app -
   it is not a secret, and no client secret is needed.
7. Paste it into `GITHUB_CLIENT_ID` at the top of
   `src-tauri/src/auth.rs`, where the comment says "ADIL: paste the
   OAuth App client ID here".
8. Commit and push. From that build on, the Git panel's sign-in
   button works for everyone.

Velora asks GitHub for two scopes only: `repo` (private repositories
and pushes) and `read:user` (showing who is signed in).

## What comes next on this foundation

Pull requests and issues in the panel, built on the same token.
