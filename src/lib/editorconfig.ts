/**
 * The project's root `.editorconfig`, respected for indentation.
 *
 * Velora reads the file through the Rust core (bounded, checked) and
 * parses it here, small and honestly: sections in order, later
 * matching sections win, the keys that decide indentation -
 * `indent_style`, `indent_size`, `tab_width` - plus `end_of_line`
 * read but not yet applied to saves. Globs cover what real projects
 * write: `*`, `**`, `?`, `{a,b,c}` alternatives and `{n..m}` ranges.
 * Anything fancier simply does not match, and the person's own tab
 * size setting stands instead.
 */

export interface Indent {
  tabSize: number;
  insertSpaces: boolean;
}

interface Section {
  glob: string;
  values: Record<string, string>;
}

const MAX_SECTIONS = 200;

export function parseEditorConfig(text: string): Section[] {
  const sections: Section[] = [];
  let current: Section | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      if (sections.length >= MAX_SECTIONS) break;
      current = { glob: line.slice(1, -1).trim(), values: {} };
      sections.push(current);
      continue;
    }
    if (!current) continue; // preamble keys (root = true) decide nothing here
    const eq = line.indexOf("=");
    const colon = line.indexOf(":");
    const split =
      eq === -1 ? colon : colon === -1 ? eq : Math.min(eq, colon);
    if (split === -1) continue;
    const key = line.slice(0, split).trim().toLowerCase();
    // Inline comments after a value are part of the format.
    const value = line
      .slice(split + 1)
      .split(/\s[;#]/)[0]
      .trim()
      .toLowerCase();
    if (key) current.values[key] = value;
  }
  return sections;
}

/** Translate one EditorConfig glob into a RegExp, or null if it uses
 *  syntax this small matcher does not claim to understand. */
function globToRegExp(glob: string): RegExp | null {
  const pattern = translateGlob(glob);
  if (pattern === null) return null;
  // A glob with no slash matches the file name at any depth; one
  // with a slash is anchored at the project root.
  const anchored = glob.includes("/");
  const body = anchored ? pattern.replace(/^\//, "") : `(?:.*/)?${pattern}`;
  try {
    return new RegExp(`^${body}$`);
  } catch {
    return null;
  }
}

function translateGlob(glob: string): string | null {
  let pattern = "";
  let i = 0;
  while (i < glob.length) {
    const char = glob[i];
    if (char === "*") {
      if (glob[i + 1] === "*") {
        pattern += ".*";
        i += 2;
        // `**/` also matches no directory at all.
        if (glob[i] === "/") {
          pattern += "?";
          i += 1;
        }
      } else {
        pattern += "[^/]*";
        i += 1;
      }
    } else if (char === "?") {
      pattern += "[^/]";
      i += 1;
    } else if (char === "{") {
      const close = glob.indexOf("}", i);
      if (close === -1) return null;
      const inner = glob.slice(i + 1, close);
      const range = /^(-?\d+)\.\.(-?\d+)$/.exec(inner);
      if (range) {
        const from = Number(range[1]);
        const to = Number(range[2]);
        if (Math.abs(to - from) > 100) return null;
        const numbers: string[] = [];
        const step = from <= to ? 1 : -1;
        for (let n = from; step > 0 ? n <= to : n >= to; n += step) {
          numbers.push(String(n));
        }
        pattern += `(?:${numbers.join("|")})`;
      } else {
        const alternatives = inner
          .split(",")
          .map((part) => translateGlob(part));
        if (alternatives.some((part) => part === null)) return null;
        pattern += `(?:${alternatives.join("|")})`;
      }
      i = close + 1;
    } else if (char === "[") {
      // Character classes pass through, with `!` negation spelled
      // the way RegExp expects.
      const close = glob.indexOf("]", i + 1);
      if (close === -1) return null;
      let inner = glob.slice(i + 1, close);
      if (inner.startsWith("!")) inner = `^${inner.slice(1)}`;
      pattern += `[${inner.replace(/\\/g, "\\\\")}]`;
      i = close + 1;
    } else if (char === "\\" && i + 1 < glob.length) {
      pattern += escapeRegExp(glob[i + 1]);
      i += 2;
    } else {
      pattern += escapeRegExp(char);
      i += 1;
    }
  }
  return pattern;
}

function escapeRegExp(char: string): string {
  return /[.*+?^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
}

function positiveInt(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 16
    ? parsed
    : null;
}

/**
 * Indentation for one file: the person's tab size setting, overruled
 * by any matching `.editorconfig` section, in file order. A file
 * outside the project (no relative path) gets the setting alone.
 */
export function resolveIndent(
  editorConfigText: string | null,
  relativePath: string | null,
  fallbackTabSize: number,
): Indent {
  const indent: Indent = { tabSize: fallbackTabSize, insertSpaces: true };
  if (!editorConfigText || !relativePath) return indent;
  const path = relativePath.replace(/\\/g, "/").replace(/^\//, "");
  for (const section of parseEditorConfig(editorConfigText)) {
    const matcher = globToRegExp(section.glob);
    if (!matcher || !matcher.test(path)) continue;
    const { values } = section;
    if (values.indent_style === "tab") indent.insertSpaces = false;
    else if (values.indent_style === "space") indent.insertSpaces = true;
    // indent_size = tab means "one tab wide", so tab_width decides.
    const size =
      values.indent_size === "tab"
        ? positiveInt(values.tab_width)
        : (positiveInt(values.indent_size) ??
          positiveInt(values.tab_width));
    if (size) indent.tabSize = size;
    if (values.indent_style === "unset") indent.insertSpaces = true;
    if (values.indent_size === "unset") indent.tabSize = fallbackTabSize;
  }
  return indent;
}
