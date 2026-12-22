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
//! - Not ported: the Python print helpers (`print_red` and friends),
//!   stream capability detection, the Windows console setup, and
//!   the logging integration. Velora's terminal is a real shell
//!   rendered by xterm.js, which already speaks truecolor, so
//!   Velora only needs to *produce* styled lines for its own
//!   messages, such as the run banner. Detection would be dead code
//!   here; the downgrade ladder stays because it is pure and tested.
//!
//! The API is Rust-shaped rather than a transliteration: colors are
//! an enum, so an invalid color name cannot be expressed, and a
//! [`Style`] is a small builder value instead of keyword arguments.

/// The reset sequence every styled run ends with, as in the original.
pub const RESET: &str = "\x1b[0m";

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
        if support == ColorSupport::None {
            return text.to_string();
        }
        let codes = self.codes(support);
        if codes.is_empty() {
            return text.to_string();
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
    /// The default theme's style for this role: success is bold
    /// green, error bold red, warning yellow, info italic cyan,
    /// muted dim. Same definitions as the original `DEFAULT_THEME`.
    pub fn style(self) -> Style {
        match self {
            Role::Success => Style::new().color(Color::Named(NamedColor::Green)).bold(),
            Role::Error => Style::new().color(Color::Named(NamedColor::Red)).bold(),
            Role::Warning => Style::new().color(Color::Named(NamedColor::Yellow)),
            Role::Info => Style::new().color(Color::Named(NamedColor::Cyan)).italic(),
            Role::Muted => Style::new().dim(),
        }
    }

    pub fn render(self, text: &str) -> String {
        self.style().render(text)
    }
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
        assert_eq!(Role::Success.render("ok"), "\x1b[1;32mok\x1b[0m");
        assert_eq!(Role::Error.render("bad"), "\x1b[1;31mbad\x1b[0m");
        assert_eq!(Role::Warning.render("careful"), "\x1b[33mcareful\x1b[0m");
        assert_eq!(Role::Info.render("note"), "\x1b[3;36mnote\x1b[0m");
        assert_eq!(Role::Muted.render("quiet"), "\x1b[2mquiet\x1b[0m");
    }
}
