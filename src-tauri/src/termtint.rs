//! TermTint, ported to Rust for Velora's own terminal output.
//!
//! This module is a Rust port of the core of TermTint, a Python
//! library for colored and styled terminal output by Hasher Amin:
//! <https://github.com/hasheramin5-cyber/TermTint>
//!
//! TermTint is MIT licensed. Copyright (c) 2026 Hasher Amin. The
//! full licence text is kept in `docs/termtint.md`; the notice below
//! is retained here as the licence requires.
//!
//! MIT License
//!
//! Copyright (c) 2026 Hasher Amin
//!
//! Permission is hereby granted, free of charge, to any person
//! obtaining a copy of this software and associated documentation
//! files (the "Software"), to deal in the Software without
//! restriction, including without limitation the rights to use, copy,
//! modify, merge, publish, distribute, sublicense, and/or sell copies
//! of the Software, and to permit persons to whom the Software is
//! furnished to do so, subject to the following conditions:
//!
//! The above copyright notice and this permission notice shall be
//! included in all copies or substantial portions of the Software.
//!
//! THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
//! EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
//! MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
//! NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
//! HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
//! WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//! OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
//! DEALINGS IN THE SOFTWARE.
//!
//! What was ported, and what was not, honestly:
//!
//! - Ported: the sixteen named colors and their backgrounds, the
//!   text styles (bold, dim, italic, underline, reverse,
//!   strikethrough), truecolor RGB and 256-color rendering, hex
//!   parsing, the RGB to 256 to named-color downgrade ladder,
//!   `strip_ansi`, a visible-width estimate, and the default
//!   semantic theme roles (success, error, warning, info, muted).
//! - Adapted: the Python print helpers become pure line builders
//!   (`success_line`, `error_line` and friends) because a GUI has
//!   no Python print stream; stream detection becomes
//!   [`ColorSupport::detect`] plus [`ColorSupport::for_velora`],
//!   honouring `NO_COLOR` and `FORCE_COLOR`; logging becomes
//!   [`log_line`] for Velora's own terminal-bound messages. The
//!   Windows console setup is not needed: ConPTY and xterm.js
//!   already speak ANSI, so there is no console mode to enable.
//!   Velora styles only lines it writes itself. User shell input
//!   and program output are never rewritten.
//!
//! The API is Rust-shaped rather than a transliteration: colors are
//! an enum, so an invalid color name cannot be expressed, and a
//! [`Style`] is a small builder value instead of keyword arguments.

/// The reset sequence every styled run ends with, as in the original.
pub const RESET: &str = "\x1b[0m";

/// Make untrusted text safe to place inside a styled Velora line.
/// Existing ANSI/OSC sequences and control characters are removed,
/// so a file name or log message cannot inject terminal controls,
/// hyperlinks, clipboard sequences or a fake prompt. Tabs become
/// spaces; newlines are removed because these are single lines.
pub fn sanitize(text: &str) -> String {
    strip_ansi(text)
        .chars()
        .map(|ch| if ch == '\t' { ' ' } else { ch })
        .filter(|ch| !ch.is_control())
        .collect()
}

/// One of the sixteen named ANSI colors TermTint supports.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NamedColor {
    Black,
    Red,
    Green,
    Yellow,
    Blue,
    Magenta,
    Cyan,
    White,
    BrightBlack,
    BrightRed,
    BrightGreen,
    BrightYellow,
    BrightBlue,
    BrightMagenta,
    BrightCyan,
    BrightWhite,
}

impl NamedColor {
    /// Foreground SGR code, matching TermTint's `COLORS` table.
    fn foreground_code(self) -> u16 {
        match self {
            NamedColor::Black => 30,
            NamedColor::Red => 31,
            NamedColor::Green => 32,
            NamedColor::Yellow => 33,
            NamedColor::Blue => 34,
            NamedColor::Magenta => 35,
            NamedColor::Cyan => 36,
            NamedColor::White => 37,
            NamedColor::BrightBlack => 90,
            NamedColor::BrightRed => 91,
            NamedColor::BrightGreen => 92,
            NamedColor::BrightYellow => 93,
            NamedColor::BrightBlue => 94,
            NamedColor::BrightMagenta => 95,
            NamedColor::BrightCyan => 96,
            NamedColor::BrightWhite => 97,
        }
    }

    /// Background SGR code, matching TermTint's `BG_COLORS` table.
    fn background_code(self) -> u16 {
        self.foreground_code() + 10
    }

    /// Every named color, standard then bright, for the palette.
    pub const ALL: [NamedColor; 16] = [
        NamedColor::Black,
        NamedColor::Red,
        NamedColor::Green,
        NamedColor::Yellow,
        NamedColor::Blue,
        NamedColor::Magenta,
        NamedColor::Cyan,
        NamedColor::White,
        NamedColor::BrightBlack,
        NamedColor::BrightRed,
        NamedColor::BrightGreen,
        NamedColor::BrightYellow,
        NamedColor::BrightBlue,
        NamedColor::BrightMagenta,
        NamedColor::BrightCyan,
        NamedColor::BrightWhite,
    ];

    /// The eight standard colors, in ANSI order. The downgrade
    /// ladder only ever lands on these, as in the original.
    const STANDARD: [NamedColor; 8] = [
        NamedColor::Black,
        NamedColor::Red,
        NamedColor::Green,
        NamedColor::Yellow,
        NamedColor::Blue,
        NamedColor::Magenta,
        NamedColor::Cyan,
        NamedColor::White,
    ];

    /// Reference RGB values for the standard colors, TermTint's
    /// `ANSI_COLOR_RGB` table, used for nearest-color matching.
    fn reference_rgb(self) -> (u8, u8, u8) {
        match self {
            NamedColor::Black => (0, 0, 0),
            NamedColor::Red => (205, 0, 0),
            NamedColor::Green => (0, 205, 0),
            NamedColor::Yellow => (205, 205, 0),
            NamedColor::Blue => (0, 0, 238),
            NamedColor::Magenta => (205, 0, 205),
            NamedColor::Cyan => (0, 205, 205),
            _ => (229, 229, 229),
        }
    }
}

/// A color in any of the forms TermTint accepts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Color {
    Named(NamedColor),
    Rgb(u8, u8, u8),
    Ansi256(u8),
}

impl Color {
    /// Parse a `#rgb` or `#rrggbb` hex color, TermTint's hex form.
    pub fn from_hex(value: &str) -> Option<Color> {
        let digits = value.strip_prefix('#')?;
        let expanded: String = match digits.len() {
            3 => digits.chars().flat_map(|ch| [ch, ch]).collect(),
            6 => digits.to_string(),
            _ => return None,
        };
        let channel =
            |range: std::ops::Range<usize>| u8::from_str_radix(expanded.get(range)?, 16).ok();
        Some(Color::Rgb(channel(0..2)?, channel(2..4)?, channel(4..6)?))
    }

    fn foreground_code(self) -> String {
        match self {
            Color::Named(name) => name.foreground_code().to_string(),
            Color::Rgb(r, g, b) => format!("38;2;{r};{g};{b}"),
            Color::Ansi256(index) => format!("38;5;{index}"),
        }
    }

    fn background_code(self) -> String {
        match self {
            Color::Named(name) => name.background_code().to_string(),
            Color::Rgb(r, g, b) => format!("48;2;{r};{g};{b}"),
            Color::Ansi256(index) => format!("48;5;{index}"),
        }
    }

    /// Downgrade this color to what a terminal can show, following
    /// TermTint's fallback ladder: RGB to 256 to named.
    fn downgrade(self, support: ColorSupport) -> Option<Color> {
        match (self, support) {
            (_, ColorSupport::None) => None,
            (color, ColorSupport::TrueColor) => Some(color),
            (Color::Rgb(r, g, b), ColorSupport::Ansi256) => {
                Some(Color::Ansi256(rgb_to_256(r, g, b)))
            }
            (color, ColorSupport::Ansi256) => Some(color),
            (Color::Rgb(r, g, b), ColorSupport::Ansi16) => Some(Color::Named(rgb_to_ansi(r, g, b))),
            (Color::Ansi256(index), ColorSupport::Ansi16) => {
                Some(Color::Named(color256_to_ansi(index)))
            }
            (color, ColorSupport::Ansi16) => Some(color),
        }
    }
}

/// How much color the destination can show. Velora's xterm.js
/// terminal is truecolor; the lower rungs exist because the
/// original's fallback ladder is part of its core behaviour.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ColorSupport {
    None,
    Ansi16,
    Ansi256,
    TrueColor,
}

impl ColorSupport {
    /// TermTint's stream detection, as a pure function of the
    /// environment values it reads. `FORCE_COLOR` wins when set to
    /// 1, 2 or 3; `NO_COLOR` or `TERM=dumb` disables colour;
    /// `COLORTERM=truecolor`/`24bit` and 256-colour TERM values
    /// select their rungs. Velora's xterm.js surface is truecolor,
    /// so the default here is the top rung.
    pub fn detect(
        no_color: bool,
        force_color: Option<&str>,
        term: Option<&str>,
        colorterm: Option<&str>,
    ) -> ColorSupport {
        match force_color.map(str::trim) {
            Some("0") => return ColorSupport::None,
            Some("1") => return ColorSupport::Ansi16,
            Some("2") => return ColorSupport::Ansi256,
            Some("3") | Some("true") => return ColorSupport::TrueColor,
            _ => {}
        }
        if no_color || term == Some("dumb") {
            return ColorSupport::None;
        }
        match colorterm {
            Some("truecolor") | Some("24bit") => return ColorSupport::TrueColor,
            _ => {}
        }
        match term {
            Some(value) if value.contains("256color") => ColorSupport::Ansi256,
            Some(value) if value.contains("color") || value.contains("ansi") => {
                ColorSupport::Ansi16
            }
            _ => ColorSupport::TrueColor,
        }
    }

    /// Support for a line Velora itself writes to its terminal.
    /// The Preferences toggle can turn colour off; otherwise the
    /// process environment is honoured. Reading three variables
    /// per Velora line is negligible and starts no process.
    pub fn for_velora(enabled: bool) -> ColorSupport {
        if !enabled {
            return ColorSupport::None;
        }
        Self::detect(
            std::env::var_os("NO_COLOR").is_some(),
            std::env::var("FORCE_COLOR").ok().as_deref(),
            std::env::var("TERM").ok().as_deref(),
            std::env::var("COLORTERM").ok().as_deref(),
        )
    }
}

/// A reusable text style: TermTint's `Style`, as a builder value.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Style {
    foreground: Option<Color>,
    background: Option<Color>,
    bold: bool,
    dim: bool,
    italic: bool,
    underline: bool,
    reverse: bool,
    strikethrough: bool,
}

impl Style {
    pub fn new() -> Style {
        Style::default()
    }

    pub fn color(mut self, color: Color) -> Style {
        self.foreground = Some(color);
        self
    }

    pub fn background(mut self, color: Color) -> Style {
        self.background = Some(color);
        self
    }

    pub fn bold(mut self) -> Style {
        self.bold = true;
        self
    }

    pub fn dim(mut self) -> Style {
        self.dim = true;
        self
    }

    pub fn italic(mut self) -> Style {
        self.italic = true;
        self
    }

    pub fn underline(mut self) -> Style {
        self.underline = true;
        self
    }

    pub fn reverse(mut self) -> Style {
        self.reverse = true;
        self
    }

    pub fn strikethrough(mut self) -> Style {
        self.strikethrough = true;
        self
    }

    /// Style codes in TermTint's order: styles, foreground,
    /// background, joined into one SGR sequence.
    fn codes(self, support: ColorSupport) -> Vec<String> {
        let mut codes: Vec<String> = Vec::new();
        for (on, code) in [
            (self.bold, "1"),
            (self.dim, "2"),
            (self.italic, "3"),
            (self.underline, "4"),
            (self.reverse, "7"),
            (self.strikethrough, "9"),
        ] {
            if on {
                codes.push(code.to_string());
            }
        }
        if let Some(color) = self.foreground.and_then(|c| c.downgrade(support)) {
            codes.push(color.foreground_code());
        }
        if let Some(color) = self.background.and_then(|c| c.downgrade(support)) {
            codes.push(color.background_code());
        }
        codes
    }

    /// Render `text` with this style for a truecolor terminal.
    pub fn render(self, text: &str) -> String {
        self.render_with(text, ColorSupport::TrueColor)
    }

    /// Render `text`, downgrading colors to the support level.
    /// With no support, or an empty style, the text is returned
    /// plain, exactly as the original returns it unstyled.
    pub fn render_with(self, text: &str, support: ColorSupport) -> String {
        let text = sanitize(text);
        if support == ColorSupport::None {
            return text;
        }
        let codes = self.codes(support);
        if codes.is_empty() {
            return text;
        }
        format!("\x1b[{}m{text}{RESET}", codes.join(";"))
    }
}

/// TermTint's `colored`: one call, one color.
pub fn colored(text: &str, color: Color) -> String {
    Style::new().color(color).render(text)
}

/// The semantic roles of TermTint's default theme.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Success,
    Error,
    Warning,
    Info,
    Muted,
}

impl Role {
    /// The default theme's style for this role, brightened for
    /// Velora's grey terminal surface: success bold bright green,
    /// error bold bright red, warning bright yellow underlined,
    /// info italic bright cyan, muted bright black dim. The role
    /// meanings are the original `DEFAULT_THEME` definitions.
    pub fn style(self) -> Style {
        match self {
            Role::Success => Style::new()
                .color(Color::Named(NamedColor::BrightGreen))
                .bold(),
            Role::Error => Style::new()
                .color(Color::Named(NamedColor::BrightRed))
                .bold(),
            Role::Warning => Style::new()
                .color(Color::Named(NamedColor::BrightYellow))
                .underline(),
            Role::Info => Style::new()
                .color(Color::Named(NamedColor::BrightCyan))
                .italic(),
            Role::Muted => Style::new()
                .color(Color::Named(NamedColor::BrightBlack))
                .dim(),
        }
    }

    pub fn render(self, text: &str) -> String {
        self.style().render(text)
    }

    pub fn render_with(self, text: &str, support: ColorSupport) -> String {
        self.style().render_with(text, support)
    }

    /// Parse the interface's log kind names. Unknown kinds are
    /// muted rather than an error: styling must never break a log.
    pub fn from_name(name: &str) -> Role {
        match name {
            "success" => Role::Success,
            "error" => Role::Error,
            "warning" | "warn" => Role::Warning,
            "info" => Role::Info,
            _ => Role::Muted,
        }
    }
}

/// One Velora-owned terminal line in a semantic role. This is the
/// Rust equivalent of TermTint's print helpers and logging handler:
/// it returns the line instead of printing, because the caller
/// writes it to xterm.js display only, never to shell input.
/// Bright variants keep the roles readable on Velora's grey
/// terminal surface; chips use background/reverse sparingly.
pub fn message_line(
    role: Role,
    text: &str,
    accent_hex: Option<&str>,
    support: ColorSupport,
) -> String {
    let text = sanitize(text);
    match role {
        Role::Success => format!(
            "{} {}",
            Style::new()
                .color(Color::Named(NamedColor::BrightGreen))
                .reverse()
                .bold()
                .render_with(" OK ", support),
            role.render_with(&text, support)
        ),
        Role::Error => format!(
            "{} {}",
            Style::new()
                .color(Color::Named(NamedColor::BrightWhite))
                .background(Color::Named(NamedColor::Red))
                .bold()
                .render_with(" ERROR ", support),
            role.render_with(&text, support)
        ),
        Role::Warning => format!(
            "{} {}",
            Style::new()
                .color(Color::Named(NamedColor::Black))
                .background(Color::Named(NamedColor::BrightYellow))
                .bold()
                .render_with(" WARN ", support),
            role.render_with(&text, support)
        ),
        Role::Info => match accent_hex.and_then(Color::from_hex) {
            Some(accent) => Style::new()
                .color(accent)
                .italic()
                .render_with(&text, support),
            None if support == ColorSupport::TrueColor => role.render(&text),
            None => role.render_with(&text, support),
        },
        Role::Muted => role.render_with(&text, support),
    }
}

pub fn success_line(text: &str, support: ColorSupport) -> String {
    message_line(Role::Success, text, None, support)
}
pub fn error_line(text: &str, support: ColorSupport) -> String {
    message_line(Role::Error, text, None, support)
}
pub fn warning_line(text: &str, support: ColorSupport) -> String {
    message_line(Role::Warning, text, None, support)
}
pub fn info_line(text: &str, accent_hex: Option<&str>, support: ColorSupport) -> String {
    message_line(Role::Info, text, accent_hex, support)
}
pub fn muted_line(text: &str, support: ColorSupport) -> String {
    message_line(Role::Muted, text, None, support)
}

/// Logging integration: a timestamped, role-styled line for
/// Velora's own output. The message is sanitized by `message_line`.
pub fn log_line(
    kind: &str,
    timestamp: &str,
    message: &str,
    accent_hex: Option<&str>,
    support: ColorSupport,
) -> String {
    format!(
        "{} {}",
        muted_line(&format!("[{}]", sanitize(timestamp)), support),
        if matches!(kind, "warning" | "warn") {
            warning_line(message, support)
        } else {
            message_line(Role::from_name(kind), message, accent_hex, support)
        }
    )
}

/// All sixteen named colours as blocks. Shown in the welcome line
/// so the default palette is visible, and it exercises every
/// bright variant through a real caller.
pub fn palette_line(support: ColorSupport) -> String {
    NamedColor::ALL
        .into_iter()
        .map(|name| {
            Style::new()
                .color(Color::Named(name))
                .render_with("\u{2588}\u{2588}", support)
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Welcome line for a new terminal session, coloured by default.
/// Display only; the shell still starts exactly as before.
pub fn welcome_line(shell: &str, accent_hex: Option<&str>, support: ColorSupport) -> String {
    let title = format!("Velora terminal - {}", sanitize(shell));
    let first = info_line(&title, accent_hex, support);
    let second = format!(
        "{} {}",
        palette_line(support),
        summary_line("TermTint colours on", support)
    );
    format!(
        "{first}
{second}"
    )
}

/// F5 run banner. The accent comes from Preferences as hex, parsed
/// by the ported `from_hex`; long labels are truncated by visible
/// width so the banner stays one readable line.
pub fn run_banner(label: &str, accent_hex: Option<&str>, support: ColorSupport) -> String {
    let mut text = format!("- Velora run: {} -", sanitize(label));
    if visible_len(&text) > 96 {
        text = format!("{}... -", text.chars().take(91).collect::<String>());
    }
    let accent = accent_hex
        .and_then(Color::from_hex)
        .unwrap_or(Color::Named(NamedColor::BrightCyan));
    Style::new()
        .color(accent)
        .background(Color::Named(NamedColor::BrightBlack))
        .bold()
        .underline()
        .render_with(&text, support)
}

/// Shell exit line: success, error, or muted with strikethrough
/// when no exit code exists (for example a signal).
pub fn exit_line(code: Option<i32>, support: ColorSupport) -> String {
    match code {
        Some(0) => success_line("Shell exited with code 0.", support),
        Some(code) => error_line(&format!("Shell exited with code {code}."), support),
        None => Style::new()
            .color(Color::Named(NamedColor::BrightBlack))
            .dim()
            .strikethrough()
            .render_with("- shell exited -", support),
    }
}

/// A short coloured summary using `colored`, for callers that only
/// need one colour. Kept as part of the ported public core.
pub fn summary_line(text: &str, support: ColorSupport) -> String {
    let plain = sanitize(text);
    if support == ColorSupport::None {
        return plain;
    }
    colored(&plain, Color::Named(NamedColor::BrightMagenta))
}

const CUBE_STEPS: [u8; 6] = [0, 95, 135, 175, 215, 255];

/// Map RGB to the closest 256-color index, TermTint's `rgb_to_256`.
pub fn rgb_to_256(r: u8, g: u8, b: u8) -> u8 {
    if r == g && g == b {
        if r < 8 {
            return 16;
        }
        if r > 248 {
            return 231;
        }
        return (((f32::from(r) - 8.0) / 240.0) * 23.0).round() as u8 + 232;
    }
    let closest = |value: u8| -> u8 {
        CUBE_STEPS
            .iter()
            .enumerate()
            .min_by_key(|(_, step)| value.abs_diff(**step))
            .map(|(index, _)| index as u8)
            .unwrap_or(0)
    };
    16 + 36 * closest(r) + 6 * closest(g) + closest(b)
}

/// Map RGB to the closest standard named color, TermTint's
/// `rgb_to_ansi`, by squared distance to the reference table.
pub fn rgb_to_ansi(r: u8, g: u8, b: u8) -> NamedColor {
    NamedColor::STANDARD
        .into_iter()
        .min_by_key(|name| {
            let (cr, cg, cb) = name.reference_rgb();
            let square = |a: u8, b: u8| {
                let diff = i32::from(a) - i32::from(b);
                diff * diff
            };
            square(r, cr) + square(g, cg) + square(b, cb)
        })
        .unwrap_or(NamedColor::White)
}

/// Map a 256-color index to the closest standard named color,
/// TermTint's `color256_to_ansi`.
pub fn color256_to_ansi(index: u8) -> NamedColor {
    match index {
        0..=15 => NamedColor::STANDARD[usize::from(index % 8)],
        16..=231 => {
            let cube = index - 16;
            rgb_to_ansi(
                CUBE_STEPS[usize::from(cube / 36)],
                CUBE_STEPS[usize::from((cube / 6) % 6)],
                CUBE_STEPS[usize::from(cube % 6)],
            )
        }
        _ => {
            let gray = 8 + 10 * u16::from(index - 232);
            if gray >= 128 {
                NamedColor::White
            } else {
                NamedColor::Black
            }
        }
    }
}

/// Remove ANSI escape sequences, TermTint's `strip_ansi`. Handles
/// CSI sequences, OSC sequences, and single-character escapes, the
/// same three shapes the original's regular expression covers.
pub fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch != '\x1b' {
            out.push(ch);
            continue;
        }
        match chars.next() {
            // CSI: parameters and intermediates, then a final byte.
            Some('[') => {
                for next in chars.by_ref() {
                    if ('\x40'..='\x7e').contains(&next) {
                        break;
                    }
                }
            }
            // OSC: until BEL or the ST terminator ESC backslash.
            Some(']') => {
                let mut previous = '\0';
                for next in chars.by_ref() {
                    if next == '\x07' || (previous == '\x1b' && next == '\\') {
                        break;
                    }
                    previous = next;
                }
            }
            // Any other escape is the ESC plus one character.
            Some(_) | None => {}
        }
    }
    out
}

/// Estimated visible column width with ANSI codes removed,
/// TermTint's `visible_len`. Wide East Asian ranges count two,
/// combining and control characters count zero. This is the same
/// per-code-point estimate the original makes; complex grapheme
/// clusters are measured per code point there too.
pub fn visible_len(text: &str) -> usize {
    strip_ansi(text)
        .chars()
        .map(|ch| {
            let code = ch as u32;
            if code < 32 || (0x7f..0xa0).contains(&code) {
                0
            } else if (0x300..0x370).contains(&code) || (0x200b..0x2010).contains(&code) {
                // Combining marks and zero-width format characters.
                0
            } else if (0x1100..0x1160).contains(&code)
                || (0x2e80..0xa4cf).contains(&code)
                || (0xac00..0xd7a4).contains(&code)
                || (0xf900..0xfaff).contains(&code)
                || (0xfe30..0xfe6f).contains(&code)
                || (0xff00..0xff60).contains(&code)
                || (0x1f300..0x1f650).contains(&code)
                || (0x20000..0x3fffd).contains(&code)
            {
                2
            } else {
                1
            }
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn named_color_renders_like_the_original() {
        assert_eq!(
            colored("hello", Color::Named(NamedColor::Red)),
            "\x1b[31mhello\x1b[0m"
        );
        assert_eq!(
            colored("hello", Color::Named(NamedColor::BrightCyan)),
            "\x1b[96mhello\x1b[0m"
        );
    }

    #[test]
    fn style_codes_come_before_colors() {
        let style = Style::new()
            .color(Color::Named(NamedColor::Green))
            .background(Color::Named(NamedColor::Black))
            .bold()
            .underline();
        assert_eq!(style.render("ok"), "\x1b[1;4;32;40mok\x1b[0m");
    }

    #[test]
    fn empty_style_and_no_support_stay_plain() {
        assert_eq!(Style::new().render("plain"), "plain");
        assert_eq!(
            Style::new()
                .color(Color::Named(NamedColor::Red))
                .render_with("plain", ColorSupport::None),
            "plain"
        );
    }

    #[test]
    fn rgb_and_256_rendering() {
        assert_eq!(
            colored("x", Color::Rgb(255, 128, 0)),
            "\x1b[38;2;255;128;0mx\x1b[0m"
        );
        assert_eq!(colored("x", Color::Ansi256(196)), "\x1b[38;5;196mx\x1b[0m");
        assert_eq!(
            Style::new().background(Color::Rgb(1, 2, 3)).render("x"),
            "\x1b[48;2;1;2;3mx\x1b[0m"
        );
    }

    #[test]
    fn hex_parsing() {
        assert_eq!(Color::from_hex("#f80"), Some(Color::Rgb(255, 136, 0)));
        assert_eq!(Color::from_hex("#FF8000"), Some(Color::Rgb(255, 128, 0)));
        assert_eq!(Color::from_hex("red"), None);
        assert_eq!(Color::from_hex("#12"), None);
        assert_eq!(Color::from_hex("#gggggg"), None);
    }

    #[test]
    fn downgrade_ladder() {
        let orange = Style::new().color(Color::Rgb(255, 128, 0));
        // Truecolor keeps RGB, 256 steps down to the cube, 16 to a name.
        assert_eq!(orange.render_with("x", ColorSupport::Ansi256), {
            let index = rgb_to_256(255, 128, 0);
            format!("\x1b[38;5;{index}mx\x1b[0m")
        });
        assert_eq!(
            orange.render_with("x", ColorSupport::Ansi16),
            "\x1b[33mx\x1b[0m"
        );
        let cube = Style::new().color(Color::Ansi256(196));
        assert_eq!(
            cube.render_with("x", ColorSupport::Ansi16),
            "\x1b[31mx\x1b[0m"
        );
    }

    #[test]
    fn rgb_to_256_matches_the_original() {
        assert_eq!(rgb_to_256(255, 0, 0), 196);
        assert_eq!(rgb_to_256(0, 0, 0), 16);
        assert_eq!(rgb_to_256(255, 255, 255), 231);
        assert_eq!(rgb_to_256(128, 128, 128), 244);
    }

    #[test]
    fn nearest_named_colors() {
        assert_eq!(rgb_to_ansi(250, 10, 10), NamedColor::Red);
        assert_eq!(rgb_to_ansi(10, 10, 250), NamedColor::Blue);
        assert_eq!(color256_to_ansi(9), NamedColor::Red);
        assert_eq!(color256_to_ansi(196), NamedColor::Red);
        assert_eq!(color256_to_ansi(240), NamedColor::Black);
        assert_eq!(color256_to_ansi(255), NamedColor::White);
    }

    #[test]
    fn strip_and_visible_len() {
        let styled = Role::Success.render("done");
        assert_eq!(strip_ansi(&styled), "done");
        assert_eq!(visible_len(&styled), 4);
        assert_eq!(
            strip_ansi("\x1b]8;;https://example.com\x07link\x1b]8;;\x07"),
            "link"
        );
        assert_eq!(visible_len("hello"), 5);
    }

    #[test]
    fn default_theme_roles() {
        assert_eq!(Role::Success.render("ok"), "\x1b[1;92mok\x1b[0m");
        assert_eq!(Role::Error.render("bad"), "\x1b[1;91mbad\x1b[0m");
        assert_eq!(Role::Warning.render("careful"), "\x1b[4;93mcareful\x1b[0m");
        assert_eq!(Role::Info.render("note"), "\x1b[3;96mnote\x1b[0m");
        assert_eq!(Role::Muted.render("quiet"), "\x1b[2;90mquiet\x1b[0m");
    }

    #[test]
    fn detection_honours_no_color_and_force_color() {
        assert_eq!(
            ColorSupport::detect(true, None, Some("xterm-256color"), Some("truecolor")),
            ColorSupport::None
        );
        assert_eq!(
            ColorSupport::detect(true, Some("2"), None, None),
            ColorSupport::Ansi256
        );
        assert_eq!(
            ColorSupport::detect(false, Some("1"), None, None),
            ColorSupport::Ansi16
        );
        assert_eq!(
            ColorSupport::detect(false, None, Some("dumb"), None),
            ColorSupport::None
        );
        assert_eq!(
            ColorSupport::detect(false, None, Some("xterm-256color"), None),
            ColorSupport::Ansi256
        );
        assert_eq!(
            ColorSupport::detect(false, None, None, None),
            ColorSupport::TrueColor
        );
    }

    #[test]
    fn velora_lines_are_coloured_and_sanitized() {
        let support = ColorSupport::TrueColor;
        for line in [
            success_line("done", support),
            error_line("bad", support),
            warning_line("careful", support),
            info_line("note", Some("#9d8cff"), support),
            muted_line("quiet", support),
            log_line("warn", "12:00:00", "preview", None, support),
            welcome_line("PowerShell", Some("#6fd3bd"), support),
            run_banner("main.py", Some("#f0a8bc"), support),
            exit_line(Some(0), support),
            exit_line(Some(2), support),
            exit_line(None, support),
            summary_line("summary", support),
        ] {
            assert!(line.contains("\x1b["), "{line:?}");
            assert!(line.ends_with(RESET) || line.contains(RESET));
        }
        let injected = error_line("\x1b]52;c;evil\x07hello\nworld", support);
        assert!(!injected.contains("]52"));
        assert!(!strip_ansi(&injected).contains('\n'));
        assert_eq!(success_line("done", ColorSupport::None), " OK  done");
    }

    #[test]
    fn palette_covers_all_named_colors() {
        let palette = palette_line(ColorSupport::TrueColor);
        for name in NamedColor::ALL {
            assert!(palette.contains(&format!("\x1b[{}m", name.foreground_code())));
        }
        assert_eq!(visible_len(&palette_line(ColorSupport::None)), 47);
    }
}
