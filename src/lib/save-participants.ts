import type { Settings } from "./types";

export interface SaveParticipant {
  id: string;
  run: (content: string, settings: Settings) => string;
}

/** Ordered, synchronous text hooks for save-time edits. */
export const saveParticipants: readonly SaveParticipant[] = [
  {
    id: "trim-trailing-whitespace",
    run: (content, settings) => settings.trimTrailingWhitespace
      ? content.replace(/[\t ]+(?=\r?$)/gm, "")
      : content,
  },
  {
    id: "trim-final-newlines",
    run: (content, settings) => settings.trimFinalNewlines
      ? content.replace(/[\r\n]+$/, "")
      : content,
  },
  {
    id: "insert-final-newline",
    run: (content, settings) => settings.insertFinalNewline && content.length > 0
      ? `${content.replace(/[\r\n]+$/, "")}\n`
      : content,
  },
];

export function runSaveParticipants(content: string, settings: Settings): string {
  return saveParticipants.reduce((current, participant) => participant.run(current, settings), content);
}
