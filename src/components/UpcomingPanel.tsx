import {
  Braces,
  Columns2,
  Download,
  GitPullRequest,
  MonitorSmartphone,
  Puzzle,
  ShieldCheck,
} from "lucide-react";

/**
 * What is coming, said plainly. Nothing here is built yet, nothing
 * here has a date, and nothing here is labelled as working anywhere
 * in Velora until it works. Mirrors docs/roadmap.md.
 */
const UPCOMING = [
  {
    icon: Puzzle,
    title: "Code extensions",
    body: "Extensions that run code, in a separate process behind a small versioned API, with permissions you approve first. A plugin crash must never take the studio down. Declarative extensions - themes, fonts, snippets, language packs, file icons - work today.",
  },
  {
    icon: Braces,
    title: "Language servers",
    body: "Real diagnostics and go-to-definition, starting with TypeScript and Rust. Until then the outline reads the text directly and says so.",
  },
  {
    icon: GitPullRequest,
    title: "Pull requests and issues",
    body: "GitHub pull requests and issues inside Velora, built on the sign-in that already works.",
  },
  {
    icon: Columns2,
    title: "Split editing",
    body: "Two documents side by side on the sheet, without giving up the studio canvas.",
  },
  {
    icon: Braces,
    title: "C++ support",
    body: "An official extension that configures the C++ toolchain for you, after a stable release. Not a half-working run button before then.",
  },
  {
    icon: Download,
    title: "In-app updates",
    body: "An update button like the editors you know, reading the same GitHub release the website reads. Signed, and never a forced restart with unsaved work open.",
  },
  {
    icon: MonitorSmartphone,
    title: "Linux, then macOS",
    body: "Windows is the supported platform today. Linux comes next, macOS when it can be done properly, including signing. No fake download buttons before then.",
  },
  {
    icon: ShieldCheck,
    title: "Code signing",
    body: "A signed Windows installer, so SmartScreen stops warning on a real Velora download.",
  },
];

export function UpcomingPanel() {
  return (
    <div className="soft-scroll h-full overflow-y-auto px-4 pb-5">
      <p className="text-[12px] leading-relaxed text-ink2">
        What Velora is working toward. None of this is built yet, none of
        it has a promised date, and none of it is pretended at anywhere
        else in the app.
      </p>
      <ul className="mt-4 space-y-2">
        {UPCOMING.map((item) => (
          <li
            key={item.title}
            className="rounded-[18px] border border-line bg-glass-soft px-4 py-3.5"
          >
            <div className="flex items-center gap-2.5">
              <item.icon size={15} className="flex-none text-accent" />
              <h3 className="min-w-0 flex-1 truncate text-[13.5px] font-[620] text-ink">
                {item.title}
              </h3>
              <span
                className="flex-none rounded-full px-2 py-0.5 text-[9.5px] font-[650] tracking-wide"
                style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
              >
                NOT BUILT YET
              </span>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink2">{item.body}</p>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[11.5px] leading-relaxed text-ink3">
        The same list lives in <code>docs/roadmap.md</code>, and the
        changelog records what each version actually changed.
      </p>
    </div>
  );
}
