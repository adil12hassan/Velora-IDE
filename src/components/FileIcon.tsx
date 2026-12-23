import { fileIconUrl, folderIconUrl } from "../lib/file-icons";

/**
 * One bundled VS Icons picture for a file or folder name. Renders
 * nothing when the asset is missing, so callers can keep their
 * letter chip or dot as the fallback. The extension being disabled
 * is the caller's decision - this component only draws.
 */
export function FileIcon({
  name,
  kind = "file",
  opened = false,
  size = 17,
  className = "",
}: {
  name: string;
  kind?: "file" | "directory";
  opened?: boolean;
  size?: number;
  className?: string;
}) {
  const url =
    kind === "directory" ? folderIconUrl(name, opened) : fileIconUrl(name);
  if (!url) return null;
  return (
    <img
      src={url}
      alt=""
      aria-hidden
      draggable={false}
      width={size}
      height={size}
      className={`flex-none select-none ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
