import { useEffect, useMemo, useState } from "react";
import { documentContent, useDocumentVersion } from "../lib/documents";

/**
 * A licence, typeset the way GitHub renders one: a clean readable page
 * instead of a wall of hard-wrapped plain text. The source stays one
 * click away and editing it updates this preview, exactly like the
 * Markdown and SVG previews. Plain React text only - nothing in the
 * file can run, link out, or break the sheet.
 *
 * The licence name is shown only when the text itself proves it with
 * its own distinctive wording. Velora never guesses a licence.
 */

interface Detected {
  name: string;
  spdx: string;
}

const DETECTORS: { name: string; spdx: string; phrases: string[] }[] = [
  {
    name: "MIT License",
    spdx: "MIT",
    phrases: [
      "permission is hereby granted, free of charge",
      'the software is provided "as is"',
    ],
  },
  {
    name: "Apache License 2.0",
    spdx: "Apache-2.0",
    phrases: ["apache license", "version 2.0, january 2004"],
  },
  {
    name: "GNU General Public License v3",
    spdx: "GPL-3.0",
    phrases: ["gnu general public license", "version 3, 29 june 2007"],
  },
  {
    name: "GNU General Public License v2",
    spdx: "GPL-2.0",
    phrases: ["gnu general public license", "version 2, june 1991"],
  },
  {
    name: "GNU Lesser General Public License v3",
    spdx: "LGPL-3.0",
    phrases: ["gnu lesser general public license", "version 3, 29 june 2007"],
  },
  {
    name: "GNU Affero General Public License v3",
    spdx: "AGPL-3.0",
    phrases: ["gnu affero general public license", "version 3, 19 november 2007"],
  },
  {
    name: "BSD 3-Clause License",
    spdx: "BSD-3-Clause",
    phrases: [
      "redistribution and use in source and binary forms",
      "neither the name of the copyright holder nor the names of its contributors",
    ],
  },
  {
    name: "BSD 2-Clause License",
    spdx: "BSD-2-Clause",
    phrases: [
      "redistribution and use in source and binary forms",
      "this software is provided by the copyright holders and contributors",
    ],
  },
  {
    name: "Mozilla Public License 2.0",
    spdx: "MPL-2.0",
    phrases: ["mozilla public license version 2.0"],
  },
  {
    name: "ISC License",
    spdx: "ISC",
    phrases: [
      "permission to use, copy, modify, and/or distribute this software",
    ],
  },
  {
    name: "The Unlicense",
    spdx: "Unlicense",
    phrases: ["this is free and unencumbered software released into the public domain"],
  },
  {
    name: "Boost Software License 1.0",
    spdx: "BSL-1.0",
    phrases: ["boost software license - version 1.0"],
  },
];

export function detectLicense(source: string): Detected | null {
  const text = source.toLowerCase().replace(/\s+/g, " ");
  for (const detector of DETECTORS) {
    if (detector.phrases.every((phrase) => text.includes(phrase))) {
      return { name: detector.name, spdx: detector.spdx };
    }
  }
  return null;
}

type Block =
  | { kind: "heading"; text: string }
  | { kind: "copyright"; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] };

function isHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  // ALL-CAPS lines and numbered section titles, as licences write them.
  if (/^[A-Z][A-Z0-9 ,.'()/-]+$/.test(trimmed) && /[A-Z]{3}/.test(trimmed)) return true;
  if (/^\d+\.\s+[A-Z][A-Za-z ]+$/.test(trimmed)) return true;
  return false;
}

export function licenseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  const paragraphs = source.replace(/\r\n?/g, "\n").split(/\n\s*\n/);
  for (const raw of paragraphs) {
    const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    // A paragraph that is really a heading plus body: split the heading off.
    if (lines.length > 1 && isHeadingLine(lines[0] ?? "")) {
      blocks.push({ kind: "heading", text: (lines[0] ?? "").replace(/^#{1,6}\s+/, "") });
      lines.shift();
      if (!lines.length) continue;
    }
    if (lines.length === 1 && isHeadingLine(lines[0] ?? "")) {
      blocks.push({ kind: "heading", text: (lines[0] ?? "").replace(/^#{1,6}\s+/, "") });
      continue;
    }
    const listItems = lines.filter((line) => /^([-*•]|\d+[.)])\s+/.test(line));
    if (listItems.length >= 2 && listItems.length >= lines.length - 1) {
      blocks.push({
        kind: "list",
        items: lines.map((line) => line.replace(/^([-*•]|\d+[.)])\s+/, "")),
      });
      continue;
    }
    // Hard-wrapped lines join into one flowing paragraph, GitHub-style.
    const text = lines.join(" ").replace(/\s+/g, " ").trim();
    if (/^copyright\b/i.test(text)) blocks.push({ kind: "copyright", text });
    else blocks.push({ kind: "paragraph", text });
  }
  return blocks;
}

export function LicensePreview({ path, name }: { path: string; name: string }) {
  const version = useDocumentVersion(path);
  const [settled, setSettled] = useState(version);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(version), 200);
    return () => window.clearTimeout(timer);
  }, [version]);

  const source = useMemo(() => {
    void settled;
    return documentContent(path);
  }, [path, settled]);

  const detected = useMemo(() => detectLicense(source), [source]);
  const blocks = useMemo(() => licenseBlocks(source), [source]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="soft-scroll min-h-0 flex-1 overflow-auto px-6 py-6">
        <article className="mx-auto w-full max-w-[680px]">
          <header className="mb-5 flex flex-wrap items-center gap-2.5">
            <span className="text-[11px] font-bold tracking-[0.14em] text-ink3 uppercase">
              {name}
            </span>
            {detected && (
              <span
                className="rounded-full px-2.5 py-1 text-[10.5px] font-bold"
                style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                title="Detected from the licence text itself"
              >
                {detected.name} · {detected.spdx}
              </span>
            )}
          </header>
          {blocks.length ? (
            blocks.map((block, index) => {
              if (block.kind === "heading") {
                return (
                  <h2
                    key={index}
                    className="mt-6 mb-2.5 text-[15px] font-[650] text-ink first:mt-0"
                  >
                    {block.text}
                  </h2>
                );
              }
              if (block.kind === "copyright") {
                return (
                  <p key={index} className="mb-4 text-[13px] font-[600] text-ink2">
                    {block.text}
                  </p>
                );
              }
              if (block.kind === "list") {
                return (
                  <ul key={index} className="mb-4 list-disc space-y-1.5 pl-5">
                    {block.items.map((item, itemIndex) => (
                      <li
                        key={itemIndex}
                        className="text-[13px] leading-relaxed break-words text-ink2"
                      >
                        {item}
                      </li>
                    ))}
                  </ul>
                );
              }
              return (
                <p
                  key={index}
                  className="mb-4 text-[13px] leading-[1.75] break-words text-ink2"
                >
                  {block.text}
                </p>
              );
            })
          ) : (
            <p className="text-[12.5px] leading-relaxed text-ink3">
              This licence file is empty. The preview appears as soon as it has text.
            </p>
          )}
        </article>
      </div>
      <p className="flex-none pb-4 text-center text-[11px] text-ink3">
        Licence preview · source stays editable, edits update this page
      </p>
    </div>
  );
}
