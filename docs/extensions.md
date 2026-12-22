# Velora extensions

Velora extensions are declarative: an extension is a folder with a
manifest that declares themes, snippets and language packs. No
extension code runs. That is deliberate - it keeps the studio fast,
and it means installing an extension can never slow the editor down
or reach your files.

Code-running extensions come later, in a separate process, with
permissions you approve first. The permission model below is already
in the manifest so that step is honest when it arrives.

## Adding an extension

1. Open Velora and click **Extensions** in the dock.
2. Click **Open extensions folder**.
3. Drop your extension folder in there.
4. Click **Refresh** in the Extensions panel.

Installing from a zip or a marketplace is not built yet. Official
extensions by ARQYON Tech ship built into Velora; their source lives
in this repository under `extensions/` and doubles as working
examples.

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
    "languages": [{ "id": "rust", "extensions": ["zig"] }]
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

Colours are hex. In the Extensions panel, **Use** applies the theme
to the whole studio and the editor immediately.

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

4. Drop the folder into the extensions folder, click **Refresh**,
   then **Use My First Theme**. The studio changes colour at once.
