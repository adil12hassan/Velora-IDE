/**
 * A lightweight outline, read straight from the text in front of you.
 *
 * This is honest about what it is: pattern matching over the open document,
 * not a language server. It is fast, it works offline, and it covers the
 * declarations people actually jump to. Real symbol services arrive later.
 */

export interface OutlineItem {
  name: string;
  kind: "function" | "type" | "class" | "constant" | "heading" | "section";
  line: number;
  depth: number;
}

interface Rule {
  pattern: RegExp;
  kind: OutlineItem["kind"];
  group?: number;
}

const CODE_RULES: Rule[] = [
  // export default function App( / async fn main / func handle
  { pattern: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, kind: "function" },
  { pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/, kind: "function" },
  { pattern: /^\s*func\s+(?:\([^)]*\)\s+)?([A-Za-z_]\w*)/, kind: "function" },
  { pattern: /^\s*def\s+([A-Za-z_]\w*)/, kind: "function" },
  { pattern: /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: "class" },
  { pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union)\s+([A-Za-z_]\w*)/, kind: "type" },
  { pattern: /^\s*impl(?:<[^>]*>)?\s+([A-Za-z_][\w:<>, ]*?)\s*\{?\s*$/, kind: "class" },
  { pattern: /^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*(?:=|\{|extends\b|$)/, kind: "type" },
  // const save = useCallback(async () => …) — the name worth jumping to
  { pattern: /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:useCallback|useMemo|memo|forwardRef)\b/, kind: "function" },
  // const App = () => / const handler = async () =>
  { pattern: /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/, kind: "function" },
  { pattern: /^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]{2,})\s*(?::|=)/, kind: "constant" },
  { pattern: /^\s*(?:pub\s+)?(?:const|static)\s+([A-Z][A-Z0-9_]*)\s*:/, kind: "constant" },
  // Methods:  handleClick() {   (kept conservative to avoid call sites)
  { pattern: /^ {2,6}(?:public\s+|private\s+|protected\s+|static\s+|async\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$/, kind: "function" },
];

const CSS_RULE: Rule = {
  pattern: /^([.#:][\w\-.:#[\]="'>+~* ,()]+?)\s*\{\s*$/,
  kind: "section",
};

const RESERVED = new Set([
  "if", "for", "while", "switch", "catch", "return", "else", "do",
  "match", "loop", "with", "new", "await", "typeof", "case", "async",
  "function", "get", "set", "static", "public", "private",
]);

export function outlineFor(content: string, language: string): OutlineItem[] {
  const lines = content.split("\n");
  const items: OutlineItem[] = [];
  if (lines.length > 20000) return items;

  if (language === "markdown") {
    let fenced = false;
    lines.forEach((line, index) => {
      if (/^\s*```/.test(line)) fenced = !fenced;
      if (fenced) return;
      const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (match?.[1] && match[2]) {
        items.push({
          name: match[2].replace(/[*_`]/g, ""),
          kind: "heading",
          line: index + 1,
          depth: match[1].length - 1,
        });
      }
    });
    return items.slice(0, 300);
  }

  if (language === "toml" || language === "ini") {
    lines.forEach((line, index) => {
      const match = /^\s*\[{1,2}([^\]]+)\]{1,2}\s*$/.exec(line);
      if (match?.[1]) {
        items.push({ name: match[1].trim(), kind: "section", line: index + 1, depth: 0 });
      }
    });
    return items.slice(0, 300);
  }

  const rules =
    language === "css" || language === "scss" || language === "less"
      ? [CSS_RULE]
      : CODE_RULES;

  lines.forEach((line, index) => {
    if (items.length >= 300) return;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("#[")) {
      return;
    }
    for (const rule of rules) {
      const match = rule.pattern.exec(line);
      const name = match?.[rule.group ?? 1]?.trim();
      if (!name || RESERVED.has(name)) continue;
      const indent = line.length - line.trimStart().length;
      items.push({
        name: name.length > 48 ? `${name.slice(0, 47)}…` : name,
        kind: rule.kind,
        line: index + 1,
        depth: indent >= 2 ? 1 : 0,
      });
      break;
    }
  });

  return items;
}
