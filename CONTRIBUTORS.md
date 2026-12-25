# Contributors

Velora is a personal, premium desktop IDE by **ARQYON Tech**, designed from
scratch rather than borrowed from another editor. Every person who shapes it —
with code, design, testing, documentation, or a good bug report — belongs on
this page.

## The people

| | Contributor | Role | Contributions |
| --- | --- | --- | --- |
| <img src="https://github.com/adil12hassan.png?size=80" width="48" alt="Syed Adil Hassan" /> | **[Syed Adil Hassan](https://github.com/adil12hassan)** | Founder, ARQYON Tech · Creator and maintainer | The idea, the direction, and every product decision: an original design that refuses to copy VS Code, a Rust core for speed, VS Code-style file creation, the terminal, run-current-file, working Git, previews, and the rule that nothing in Velora is faked. Repository owner, release publisher, and the person who tests it on Windows. |
| <img src="https://github.com/hasheramin5-cyber.png?size=80" width="48" alt="Hasher Amin" /> | **[Hasher Amin](https://github.com/hasheramin5-cyber)** | Early tester; author of TermTint | Early testing and feedback on Velora and its website while the IDE was still taking shape. Author of [TermTint](https://github.com/hasheramin5-cyber/TermTint), the Python library for coloured and styled terminal output whose core Velora ported to Rust for its own terminal lines, with credit under TermTint's MIT licence. See [docs/termtint.md](docs/termtint.md). |

## AI assistance

Velora is built openly with AI help, and we'd rather say so plainly than leave
anyone guessing.

| Assistant | What it did |
| --- | --- |
| **Hassan Bro (Muse, by Meta)** | Designed and implemented v0.0.1 and v0.2.0 under Adil's direction: the studio-canvas interface, the Rust core, terminal, Git, previews, performance work, tests, and documentation. |

AI doesn't hold copyright here and doesn't make product decisions. Adil reviews,
tests, and owns everything that ships.

## Built with

Tauri 2, Rust, React, TypeScript, Tailwind CSS v4, Zod, Monaco, xterm.js,
portable-pty, marked, and DOMPurify. Fraunces, Inter, and JetBrains Mono carry
the type. File and folder icons come from the
[vscode-icons](https://github.com/vscode-icons/vscode-icons) project under
CC BY-SA 4.0, with branded icons remaining their owners' copyright; see
[docs/icon-licences.md](docs/icon-licences.md). Each library keeps its own
licence; see `package.json` and `src-tauri/Cargo.toml` for the full list.

## How to get on this page

Contributions are welcome, and they don't have to be code.

1. **Report something real.** A bug with steps to reproduce, a Windows quirk we
   couldn't test, a design detail that feels off — open an issue.
2. **Fix or build something.** Fork the repo, keep the change focused, and open a
   pull request. Match what's already there: Rust validates its inputs, Zod
   validates everything crossing into the interface, heavy panels load lazily,
   and anything not implemented is labelled "coming" instead of faked.
3. **Prove it.** `npm run build`, `cargo check`, clippy with `-D warnings`, and
   `cargo test` should pass, and new core behaviour deserves a test.
4. **Add yourself here** in the same pull request, in the table above, with a
   line about what you did. If you'd rather we add you, just say so.

Commits stay clean and meaningful — one commit per completed piece of work,
written so the next person understands why, not just what.

## A note on credit

If you've contributed and your name isn't here, that's an oversight, not a
decision. Open an issue or a pull request and we'll fix it.

---

*Velora is licensed under the Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).*
