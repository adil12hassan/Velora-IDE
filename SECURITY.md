# Security

Velora opens folders full of other people's code, renders their READMEs, and
runs commands when you ask it to. An editor sits in a position of trust whether
it wants to or not, so if you find a way Velora breaks that trust, we'd like to
hear about it - privately first, so it can be fixed before it's described.

## Reporting something

**Please use GitHub's private reporting.** Go to the
[Security tab](https://github.com/syedadilhassan/velora-ide/security) of this
repository and choose **Report a vulnerability**. That opens a private advisory
that only you and the maintainer can see, and it's where the conversation and
the fix can happen together.

A public issue is the wrong place for a security hole, and not because we'd
rather hide it. The moment the steps are public, anyone can use them, while the
fix still takes however long a fix takes. Reporting privately first simply puts
those two events in the safer order. Once a fix is out, the advisory becomes
public and you get credited in it, if you'd like to be.

If the **Report a vulnerability** button isn't there - private reporting has to
be switched on per repository, and it may not be yet - open an ordinary issue
saying only that you have a security report and would like a private channel.
No details, no hints about which part of Velora it touches, not even in the
title. That much is enough for the maintainer to enable private reporting and
come back to you.

There's deliberately no security email address here. An address nobody checks
regularly is worse than none at all, because it looks like a promise.

## What counts

Velora's Rust core enforces a set of rules, described in the
[README](README.md#the-rules-the-core-enforces), and a way around any of them
is exactly what we want to know about:

- **Escaping the open project.** Paths are canonicalised before they're compared
  with the project root, so `..`, symlinks, symlinked folders, backslashes and
  percent-encoded tricks shouldn't get a read, write, rename or delete outside
  the folder you opened. If one of them does, that's a hole.
- **The preview server serving more than it should.** It binds `127.0.0.1` only
  and every URL carries an unguessable token. A request without the token, from
  another machine, or for a file outside the project should get the same plain
  404. Anything else counts, and so does a way for a website you visit to reach
  it.
- **Project content running inside Velora itself.** Markdown is sanitised with
  DOMPurify and previews are sandboxed, so a README or HTML file from someone
  else's repo shouldn't be able to execute script in Velora's own interface,
  reach the Tauri bridge, or read files through it.
- **Command injection.** Git and the runner pass explicit arguments, never a
  shell string built from input. If a file name, branch name, commit message or
  search term can smuggle in an extra argument or a second command, please
  report it.
- **Recovery copies leaking.** Unsaved buffers back themselves up so a crash
  doesn't cost you work. Those copies shouldn't be readable by other users on
  the machine, shouldn't mix one project's contents into another, and shouldn't
  outlive the moment the file goes clean.

One more, because it's easy to check and we'd want to know: Velora has no
account and no telemetry, and it makes no network requests of its own. The only
traffic should be traffic you asked for - a page in the browser card, a badge
in a README, a git pull or push, and the localhost preview server. If you catch
it talking to anything else, that's worth a report even if you can't explain it.

## What isn't a hole

Some of this will sound obvious, and it's here so nobody wastes an evening
proving a feature works:

- **The terminal runs what you type**, and `F5` runs the file in front of you,
  with your permissions. That's the job.
- **Opening a project means trusting its code when you run it.** Velora doesn't
  have a workspace-trust prompt yet, so it won't stop you running a build script
  from a repo you cloned five minutes ago. Reading untrusted code is meant to be
  safe here; running it is your call, the same as in any terminal.
- **Git does what git does.** Hooks in a repository, credentials helpers, and
  your own git configuration all behave the way they would outside Velora,
  because it runs your system git.
- **A site you open in the browser card is a site you opened.** It can't reach
  Velora's interface, but it knows your IP address, the way any page would.

Two limitations are already known and written down in the README rather than
hidden: the content security policy is still Tauri's scaffold default, which is
worth tightening, and there's no auto-updater, so a fix only reaches you when
you pull or download a release. If you can turn either of those into something
concrete and exploitable, that stops being a known limitation and becomes a
report we'd like.

## Supported versions

| Version | Fixes |
| --- | --- |
| v0.3.0 and later | Yes |
| v0.2.0 | No |
| v0.0.1 | No |

Only the latest release gets security fixes. Velora moves quickly and there's
one maintainer, so backporting to older tags isn't realistic - and pretending
otherwise would help nobody. If you're on an older version and something matters
to you, updating is the fix.

## What to expect

Velora is maintained by one person, [Adil](https://github.com/syedadilhassan),
who's also an IT undergraduate with classes to attend. So the honest expectation
is an acknowledgement within a few days rather than a few hours, and no promise
about how long a particular fix will take until he's seen it. You'll get a reply
that says whether it's understood, and an update when there's something real to
say. Credit goes in the advisory and in [CONTRIBUTORS.md](CONTRIBUTORS.md) if you
want it, and anonymity is fine too - just say which you prefer.

A few things make a report much faster to act on: the Velora version or commit,
your Windows version, the steps that reproduce it, and the exact error or
response you saw, copied rather than paraphrased. A small test project that
demonstrates it is worth more than a long description. Please don't test against
anyone else's machine or data; a folder of your own is always enough here.

## Dependencies

Velora stands on Tauri, Monaco, React, xterm.js, portable-pty, marked, DOMPurify,
Zod and more, and each of those keeps its own security process. If the hole
lives in one of them, it belongs upstream first, because that's where the fix
protects everyone. Tell us too if Velora is affected in a particular way or is
pinned to a version that shouldn't be - that part is ours to act on.

---

*Ordinary bugs don't need any of this ceremony. If Velora misbehaved and nothing
was exposed, [CONTRIBUTING.md](CONTRIBUTING.md) explains how to report it so it
can actually be fixed.*
