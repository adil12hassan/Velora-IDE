# Velora extensions

Velora extensions are declarative: an extension is a folder with a
manifest that declares themes, fonts, snippets, language packs and
file icon packs. No
extension code runs. That is deliberate - it keeps the studio fast,
and it means installing an extension can never slow the editor down
or reach your files.

Code-running extensions come later, in a separate process, with
permissions you approve first. The permission model below is already
in the manifest so that step is honest when it arrives.

## Managing extensions

Click **Extensions** in the dock. The sidebar lists **Installed**
extensions and **Available** ones, with search; each row says what
the extension is about and whether it is installed, disabled or
not installed. Click an extension and its page opens in the editor
sheet, like opening a file, with its own closable pill. Everything
you do to an extension happens on that page.

- **Install**, on the extension page, moves an available official
  extension into Installed and turns its contributions on.
- **Disable** keeps it installed but stops its contributions, at
  once, with no restart. **Enable** turns them back on.
- **Uninstall** removes it from Installed. For a built-in official
  extension nothing is deleted from disk, because its files ship
  with the app; it waits in Available if you want it back. For an
  extension folder you added yourself, uninstalling sends that
  folder to the Recycle Bin.

Official extensions by ARQYON Tech ship built into Velora: **Themes**
(Aurora Dusk, Jade Studio, Champagne Evening, Rose Quartz), **Fonts**
(the ten bundled code fonts), **VS Icons** (file and folder icons),
**Everyday Snippets** and **Language Pack**. Their source lives in
this repository under `extensions/` and doubles as working
examples. Disabling or uninstalling Fonts falls back to the
built-in JetBrains Mono; disabling or uninstalling Themes falls
back to the built-in Evening and Morning light; disabling or
uninstalling VS Icons returns the Explorer to its letter chips.
Fonts and themes can also be chosen in Preferences and from the
command palette (**Change font**, **Change theme**).

There is no online marketplace yet, no download counts and no
ratings. Only ARQYON Tech publishes official Velora extensions. If
you have built one and want it published, request it through a
[GitHub issue](https://github.com/syedadilhassan/velora-ide/issues/new)
and it will be reviewed before anything ships. There is no
self-serve publishing.

## Adding your own, locally

1. Open Velora and click **Extensions** in the dock.
2. Click **Open extensions folder**.
3. Drop your extension folder in there.
4. Click **Refresh** in the Extensions sidebar.

It then works on your machine and is published nowhere. Installing
from a zip is not built yet.

## The manifest

Every extension folder contains `velora-extension.json`:

```json
{
  "id": "yourname.my-theme",
  "name": "My Theme",
  "publisher": "Your Name",
  "version": "1.0.0",
  "description": "A calm theme for late evenings.",
  "permissions": [],
  "contributes": {
    "themes": [{ "id": "my-theme", "label": "My Theme", "path": "theme.json" }],
    "snippets": [{ "language": "typescript", "path": "snippets.json" }],
    "languages": [{ "id": "rust", "extensions": ["zig"] }],
    "fonts": [{ "id": "my-font", "label": "My Font", "family": "My Font", "note": "Calm and clean.", "ligatures": true }],
    "fileIcons": [{ "id": "my-icons", "label": "My Icons", "note": "Icons for every file." }]
  }
}
```

Rules Velora enforces, in the Rust core, before anything loads:

- `id` looks like `publisher.name`, lowercase letters, digits, dots
  and hyphens.
- `version` is three numbers, like `1.0.0`.
- Unknown fields are rejected, so a typo fails loudly instead of
  silently doing nothing.
- Contribution paths stay inside the extension folder. A path that
  tries to escape (`../`) is refused.
- Manifests and contribution files have size caps.
- An extension that fails validation still appears in the panel,
  with the plain reason it did not load.

## Contributions

### Themes

A theme file declares the studio colours and, optionally, editor
token colours:

```json
{
  "accent": "#b18cff",
  "background": "#120e24",
  "text": "#f2eefc",
  "surface": "#241b45",
  "editor": {
    "keyword": "c4a6ff",
    "string": "a8dcb8",
    "comment": "7d74a8",
    "number": "f0c98a",
    "function": "a8c8ff",
    "type": "8fd4d9"
  }
}
```

Colours are hex. On the Themes extension page, **Select theme**
applies the theme to the whole studio and the editor immediately.
The command palette's **Change theme** commands do the same.

### Snippets

A snippets file is a list. `body` uses Monaco snippet syntax, so
`$1`, `$0` and `${1:name}` are tab stops:

```json
[
  {
    "prefix": "clg",
    "label": "console.log",
    "body": "console.log($1);",
    "description": "Log a value"
  }
]
```

Snippets appear in completion for the language named in the
manifest. Enabling or disabling the extension takes effect without
a restart.

### Language packs

A language contribution maps file extensions to a language Velora
already highlights:

```json
{ "id": "rust", "extensions": ["zig", "gleam"] }
```

Now `.zig` and `.gleam` files open with Rust highlighting. Open
documents re-detect their language as soon as the pack is enabled
or disabled.

### Fonts

A font contribution declares a code font choice: `id`, `label`, the
CSS `family` name, a short `note`, and whether it supports
`ligatures`. The official Fonts extension declares the ten fonts
bundled with Velora, and choosing one with **Select font** on the
Fonts extension page, in Preferences, or from the command palette
applies it to the editor and
terminal at once. A manifest only declares the choice; it cannot
point Velora at arbitrary font files on disk. To use a font installed
on your computer, type its name in Preferences under *Your own font*.

### File icons

A file icon contribution declares an icon pack: `id`, `label` and a
short `note`. The official VS Icons extension declares the pack
bundled with Velora - a curated subset of the vscode-icons artwork,
credited in [icon-licences.md](icon-licences.md) - and it is
installed and enabled by default, so the Explorer, document pills
and the file palette show file and folder icons from the first
launch. A manifest only declares the pack; it cannot point Velora
at arbitrary icon files on disk, the same rule fonts follow.
Disabling or uninstalling VS Icons brings back Velora's letter
chips and dots at once, with no restart.

## Permissions

The manifest carries a `permissions` list from day one. Known
permissions are `filesystem.read`, `filesystem.write`, `network`,
`terminal` and `git`. Declarative extensions need none of them:
anything declared today is shown in the panel and granted nothing.
When code extensions arrive, they will run in a separate process
and every permission will need your approval before the extension
can use it.

## A tiny custom theme, start to finish

1. Make a folder called `my-first-theme`.
2. Inside it, create `velora-extension.json`:

```json
{
  "id": "me.my-first-theme",
  "name": "My First Theme",
  "publisher": "Me",
  "version": "0.1.0",
  "description": "Teal on deep green.",
  "permissions": [],
  "contributes": {
    "themes": [{ "id": "my-first-theme", "label": "My First Theme", "path": "theme.json" }]
  }
}
```

3. Beside it, create `theme.json`:

```json
{
  "accent": "#2dd4bf",
  "background": "#06231c",
  "text": "#ecfdf5",
  "surface": "#0b352b",
  "editor": { "keyword": "5eead4", "string": "a7f3d0", "comment": "5f8a7d" }
}
```

4. Drop the folder into the extensions folder, click **Refresh** in
   the Extensions sidebar, click your extension to open its page,
   then **Select theme** next to My First Theme. The studio changes
   colour at once.
