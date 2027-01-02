# Contributing

Velora is a personal IDE that's shared openly, and it's better for every person
who runs it somewhere its author didn't. You don't need to write code to
contribute here. The most useful thing anyone has done for this project so far
is use it on Windows and say plainly what broke.

Everyone taking part is expected to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Something went wrong

Then you're exactly who this file is for, and
[an issue](https://github.com/syedadilhassan/velora-ide/issues/new) is the right
place. Don't worry about whether it's important enough or whether you've
diagnosed it correctly - "Velora wouldn't close" turned out to be a real bug
with a one-line fix, and nobody would have found it by reading code.

What makes a report fixable, roughly in order of usefulness:

1. **What you did, step by step**, and what happened instead of what you
   expected. "Opened a folder, pressed F5 on a Python file, nothing appeared in
   the terminal" is a report someone can follow.
2. **The exact error, copied rather than paraphrased.** Error codes carry more
   meaning than they look like they do. A CI failure here came down to `10054`,
   which is Windows saying a connection was reset - the paraphrase "the preview
   tests failed" wouldn't have got anyone there.
3. **Your version.** The release tag if you downloaded one, or the commit if
   you're running from a clone (`git rev-parse --short HEAD` will tell you).
4. **Your Windows version**, and whether you're running an installed build or
   `npm run tauri dev`. Those two differ in ways that matter, and a dev build
   also needs its dev server.
5. **A screenshot for anything visual.** Overlap, blur that looks wrong, a card
   in the wrong place, text you can't read - these are hard to describe and
   obvious in a picture.

Windows quirks are especially valuable, and that's not politeness. Much of
Velora is developed away from Windows, so ConPTY, PowerShell quoting, WebView2
rendering and file locking get proven by CI and by people actually running it,
not by the person who wrote the code. If something behaves strangely on your
machine and you can't tell whether it's Velora or Windows, report it anyway and
say so.

One exception: if what you found could expose files or let project content run
code it shouldn't, don't put the details in a public issue.
[SECURITY.md](SECURITY.md) explains the private route and why it exists.

## You have an idea

Welcome, and please describe the problem before the solution. "I keep losing my
place when I switch between the tree and search" leads somewhere better than a
specification for a button, because it leaves room for an answer that fits how
Velora is built.

Two boundaries are worth knowing before you spend time on a proposal:

- **Velora won't become a VS Code clone.** That was the founding decision, not
  an accident of not having got there yet. There's no activity bar, no tab strip
  and no status bar, and features are welcome in the studio-canvas language
  rather than as copies of another editor's furniture. Behaviour is a different
  matter - file creation follows VS Code's rules precisely, because your fingers
  already know them.
- **Extensions and proper C++ configuration are already the planned next
  round**, along with language servers. Ideas about how they should feel are
  genuinely useful; a pull request that starts a second, competing extension
  system probably isn't, so talk to us in an issue first.

## Getting it running

You'll need Node.js 22 or newer, Rust from [rustup.rs](https://rustup.rs) with
the default MSVC toolchain, and the Microsoft C++ Build Tools with the "Desktop
development with C++" workload. WebView2 ships with Windows 11, and git should
be on your PATH if you want the git card to have anything to say.

```powershell
git clone https://github.com/syedadilhassan/velora-ide.git
cd velora-ide
npm install
npm run tauri dev
```

The first run compiles the Rust core and Tauri itself, so give it a few minutes
and let it finish - it isn't stuck. After that it starts in seconds. The README
has the rest, including how to run just the interface in a browser.

## The rules a change has to match

These aren't style preferences. Each one exists because something went wrong, or
would have.

- **Nothing is faked.** If a feature isn't built, the interface says *coming*
  rather than drawing a panel that looks finished. No invented analytics, no
  placeholder data presented as real, no terminal that can't run anything. This
  rule is the reason Velora's first release had no terminal at all.
- **The Rust core guards the project boundary.** React never touches the
  filesystem. Paths get canonicalised and proven to be inside the open project
  before anything acts on them, work stays bounded, and binary or non-UTF-8
  files get refused with a sentence explaining why. Git and the runner pass
  explicit arguments, never a shell string built from input, so a file name or
  branch name can't become a command.
- **Boundaries get validated on both sides.** Rust validates its inputs; the
  interface parses every IPC response and every stored preference with Zod
  before trusting it. TypeScript runs in strict mode with no `any`.
- **Heavy panels load lazily, and speed claims need measurements.** Monaco, the
  terminal, Markdown, the browser and the diff all load when you open them,
  because startup shouldn't pay for what you never touch. If your change is
  meant to be faster, bring before-and-after numbers from the same machine. "A
  12,001-file scan went from 473 ms to 31 ms" is a claim; "much snappier" isn't.
- **The main thread never waits for the disk or a process.** Scanning, searching,
  git and terminals all run where they can't freeze the window, and a slow
  operation should say what it's doing rather than leaving a still screen.
- **New surfaces belong on the canvas.** Floating frosted glass, large radii,
  hairline borders, pills rather than tabs, Fraunces for headings, Inter for the
  interface, JetBrains Mono for code, and both lights - Evening and Morning -
  looking deliberate. A feature that's correct but looks borrowed isn't finished
  here.
- **Tauri permissions are load-bearing.** This one has a story. Velora once
  wouldn't close at all: the close handler flushed recovery copies and then
  called `destroy()`, but `destroy()` needs `core:window:allow-destroy`, which
  `core:default` doesn't include and nobody had granted. Tauri denied the call
  quietly, the handler had already marked itself as closing, and every later
  click on the X did nothing. No test caught it, because no test opens a window.
  So if you call a new window or app API, check its permission in
  `src-tauri/capabilities/default.json`, say in the file why it's there, and
  restart `npm run tauri dev` before you conclude anything - permissions don't
  reload live.
- **Don't copy editor code.** Velora isn't a fork, and studying behaviour is
  different from taking implementation. Velora is MIT and VS Code is MIT, while
  RSCode is Apache-2.0, so copying from there would pull notice and patent
  obligations into files that are currently clean. Read widely, then write it in
  Velora's own stack.

## Proving it

Before you open a pull request, please run what CI will run:

```powershell
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

New core behaviour deserves a test, and the existing ones are worth imitating:
they run against real folders, real git repositories and a real pseudo-terminal
rather than mocks, which is why they catch things. If your change touches the
window, the terminal or anything else a test can't see, say what you checked by
hand instead.

Being honest about what you couldn't verify is welcome here, and it won't count
against a pull request. "The frontend builds, the Rust tests pass, and I can't
prove the Windows side because I'm on Linux" is far more useful than a green
tick nobody earned. CI runs the interface on Ubuntu and the Rust core on Windows,
so it will have an opinion either way.

Keep the change focused, and write commits the way the history already reads:
one commit per completed piece of work, explaining why rather than only what.
Update the README and CHANGELOG in the same pull request when behaviour changes,
including the parts that say what Velora *doesn't* do yet.

## Credit, licence and pace

Add yourself to [CONTRIBUTORS.md](CONTRIBUTORS.md) in the same pull request, in
the table there, with a line about what you did. If you'd rather we added you,
just say so. A good bug report counts, by the way - the page says so, and it
means it.

Contributions come in under the same MIT licence as the rest of Velora, unless
you say otherwise in writing. You keep the copyright in your own work; the
[LICENSE](LICENSE) explains the arrangement in plain language below the licence
itself.

Finally, a note on pace, so nobody reads silence wrongly. Velora has one
maintainer, [Adil](https://github.com/syedadilhassan), and he's an IT undergraduate
who also has classes, other projects and a company he's building. A review that
takes a week isn't a no, and a question in an issue is never an imposition. If
something's been sitting long enough that you're wondering, a friendly bump is
completely fine.

There's no code of conduct file in this repository yet, so we won't pretend to
link one. The expectation is the ordinary one: be decent to people, assume they
meant well, and keep the argument about the code.

---

*Thanks for running Velora at all. It's a personal editor that got shared, and
every report from a machine that isn't its author's makes it a more honest piece
of software.*
