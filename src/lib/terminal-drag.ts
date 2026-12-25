/**
 * Pointer-based drag for moving the terminal between the bottom
 * panel and the editor area, the way VS Code lets you drag its
 * Terminal tab upstairs.
 *
 * Why not HTML5 drag-and-drop: Tauri's native drag-drop handling
 * (on by default) intercepts it in WebView2, so dragstart/drop
 * never fire on Windows. Pointer events always fire, give a live
 * drop highlight, and feel the same on every platform.
 */

export type TerminalHome = "panel" | "editor";

interface DropZone {
  target: TerminalHome;
  onDrop: () => void;
}

const zones = new Map<HTMLElement, DropZone>();

/** Register an element as a place the terminal can be dropped. */
export function registerTerminalDropZone(
  element: HTMLElement,
  target: TerminalHome,
  onDrop: () => void,
): () => void {
  zones.set(element, { target, onDrop });
  return () => {
    zones.delete(element);
  };
}

const THRESHOLD = 6;

function zoneAt(x: number, y: number, source: TerminalHome) {
  for (const [element, zone] of zones) {
    if (zone.target === source) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
      return { element, zone };
    }
  }
  return null;
}

/**
 * Begin a possible terminal drag from a pointerdown on a tab, pill
 * or stack row. A plain click stays a click: the drag only starts
 * after the pointer moves past a small threshold, and the click
 * that follows a real drag is swallowed so it cannot also switch
 * tabs or sessions.
 */
export function beginTerminalDrag(
  event: React.PointerEvent,
  source: TerminalHome,
  label = "Terminal",
) {
  if (event.button !== 0) return;
  // Close crosses and other small buttons keep their own click.
  if ((event.target as HTMLElement).closest("[data-no-terminal-drag]")) return;

  const startX = event.clientX;
  const startY = event.clientY;
  let dragging = false;
  let ghost: HTMLDivElement | null = null;
  let strip: HTMLDivElement | null = null;
  let highlighted: HTMLElement | null = null;

  const setHighlight = (element: HTMLElement | null) => {
    if (highlighted === element) return;
    highlighted?.classList.remove("terminal-drop-active");
    highlighted = element;
    highlighted?.classList.add("terminal-drop-active");
  };

  const start = (x: number, y: number) => {
    dragging = true;
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";
    ghost = document.createElement("div");
    ghost.textContent = label;
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, {
      position: "fixed",
      zIndex: "9999",
      pointerEvents: "none",
      padding: "6px 14px",
      borderRadius: "999px",
      fontSize: "12.5px",
      fontWeight: "620",
      color: "var(--ink)",
      background: "var(--accent-soft)",
      boxShadow: "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)",
      transform: "translate(-50%, -130%)",
      left: `${x}px`,
      top: `${y}px`,
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(ghost);

    // Dragging back down while the panel is hidden: offer a clear
    // strip along the bottom edge as the drop target.
    if (source === "editor") {
      const panelVisible = [...zones].some(
        ([element, zone]) =>
          zone.target === "panel" && element.getBoundingClientRect().height > 0,
      );
      if (!panelVisible) {
        strip = document.createElement("div");
        strip.textContent = "Drop to move the terminal to the bottom panel";
        Object.assign(strip.style, {
          position: "fixed",
          left: "12px",
          right: "12px",
          bottom: "12px",
          height: "64px",
          zIndex: "9998",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: "20px",
          fontSize: "12.5px",
          fontWeight: "580",
          color: "var(--ink-2)",
          background: "var(--glass-soft)",
          boxShadow: "inset 0 0 0 1px var(--line-strong)",
          pointerEvents: "none",
        } satisfies Partial<CSSStyleDeclaration>);
        document.body.appendChild(strip);
      }
    }
  };

  const overStrip = (y: number) =>
    strip !== null && y >= window.innerHeight - 88;

  const move = (pointer: PointerEvent) => {
    if (!dragging) {
      if (Math.hypot(pointer.clientX - startX, pointer.clientY - startY) < THRESHOLD) {
        return;
      }
      start(pointer.clientX, pointer.clientY);
    }
    if (ghost) {
      ghost.style.left = `${pointer.clientX}px`;
      ghost.style.top = `${pointer.clientY}px`;
    }
    if (overStrip(pointer.clientY)) {
      setHighlight(strip);
      return;
    }
    setHighlight(zoneAt(pointer.clientX, pointer.clientY, source)?.element ?? null);
  };

  const finish = (pointer: PointerEvent, commit: boolean) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    if (!dragging) return;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    ghost?.remove();
    const droppedOnStrip = commit && overStrip(pointer.clientY);
    const hit = commit
      ? zoneAt(pointer.clientX, pointer.clientY, source)
      : null;
    setHighlight(null);
    strip?.remove();
    // Swallow the click that trails a real drag.
    const swallow = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(
      () => window.removeEventListener("click", swallow, { capture: true }),
      350,
    );
    if (droppedOnStrip) {
      for (const zone of zones.values()) {
        if (zone.target === "panel") {
          zone.onDrop();
          break;
        }
      }
    } else {
      hit?.zone.onDrop();
    }
  };

  const up = (pointer: PointerEvent) => finish(pointer, true);
  const cancel = (pointer: PointerEvent) => finish(pointer, false);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
}
