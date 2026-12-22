# Troubleshooting

## Sign-in sits on loading

Fixed in 0.3.2: sign-in can no longer load forever. Every network and
subprocess call has a timeout, and errors show in plain words in the Git
panel with a Try again button. If you still see endless loading, update
Velora first.

## "Device Flow is not enabled"

Velora's OAuth App needs Device Flow enabled. The maintainer fixes it in
one checkbox: GitHub, Settings, Developer settings, OAuth Apps, Velora,
tick *Enable Device Flow*, Update. Then retry sign-in. The message
appearing at all means the app is reporting honestly instead of spinning.

## The code page opens but nothing happens

Enter the exact code shown in Velora's Git panel at
[github.com/login/device](https://github.com/login/device), then approve
*Authorize Velora*. Codes expire; if yours did, cancel in Velora and start
sign-in again for a fresh code. No password belongs in Velora, ever.

## Windows SmartScreen warns about the installer

The installer is not code-signed yet, so SmartScreen may warn on first
run. Download only from the official GitHub release or the Velora website,
then choose *More info* and *Run anyway* if you trust the source. Code
signing is a later milestone, not a hidden problem.

## A file will not open

Images over 25 MB are refused plainly. Binary files are not opened as
text. If a file changed on disk while you had unsaved edits, Velora
refuses to overwrite it silently and tells you; reload or save elsewhere.

## Where are my settings and extensions?

In Velora's per-user app-data folder. The Extensions sidebar's
*Open extensions folder* button opens it. Recovery backups of unsaved
work live there too.

## Something looks clipped or stuck

Send a screenshot. Velora's layout bugs so far were found exactly that
way, and fixed at default and minimum widths. Note your sidebar width
and zoom level if you can.
