# M9 design: notifications, the Inbox and the desktop app

One design pass for two releases, in the Margin direction from M5, built from [brief.md](brief.md). Approved on
2026-11-28.

- **Canvas page:** https://claude.ai/artifact/Qf4nELj16FMAKRzSWei9z5#page-m9-M9---Notifications-and-desktop
- **Screens:** `screens/`: 98 PNGs, every frame in canvas order, named
  `<n>-<release>-<section>-<component>-<theme>-<state>[-<frame or os>].png`. Each section's light frames come
  first, then its dark ones.
- **Sources:** `source/m9/`: one `.dc.html` per component, the canvas page, a harness and `m9.css`.

No token was added: `m9.css` uses the M5 tokens only. The operating-system frames (macOS, Windows, GNOME) use
mock colours of their own, because they stand for chrome Zamu doesn't draw.

## Sections

| # | Frames | Release | Section | Component and states |
|---|---|---|---|---|
| 1 | 001–008 | R1 | Sidebar with Inbox: none, 3, 120 unread; collapsed at 1024 | `Side9` count; `Inbox` frame `narrow` |
| 2 | 009–014 | R1 | Inbox: Unread, All with a grouped row open, at 1280 | `Inbox` `unread`, `all`, `all1280` |
| 3 | 015–020 | R1 | Focused row, peek, mark all read with Undo | `Inbox` `focus`, `peek`, `markall` |
| 4 | 021–026 | R1 | Nothing yet, loading, error | `Inbox` `never`, `loading`, `error` |
| 5 | 027–028 | R1 | Long content | `Inbox` `long` |
| 6 | 029–030 | R1 | Landing on a mention | `Web9` `landing` |
| 7 | 031–034 | R1 | Settings › You › Notifications | `Web9` `settings`, `settingsoff` |
| 8 | 035–040 | R1 | Open in desktop app: task menu, palette, nothing opened | `Web9` `taskmenu`, `palette`, `noapp` |
| 9 | 041–054 | R2 | First launch: add a server, every check result, server sign-in | `Desk` `welcome` to `connected`, `signin` |
| 10 | 055–066 | R2 | Servers: list, row menu, rename, add, remove; switching from the person menu | `Desk` `servers`, `menu`, `rename`, `add`, `remove`; `Window9` `macmenu` |
| 11 | 067–074 | R2 | Window chrome on macOS and Windows, 1280 × 800 and 1024 × 640 | `Window9` `mac`, `win`, `mac1024`, `win1024` |
| 12 | 075–082 | R2 | OS notifications on macOS, Windows and GNOME | `Native` `macnotes`, `winnote`, `winbatch`, `gnome` |
| 13 | 083–086 | R2 | Tray menus | `Native` `macmenu`, `winmenu` |
| 14 | 087–088 | R2 | A `zamu://` link to a server that isn't saved | `Desk` `link` |
| 15 | 089–092 | R2 | Server can't be reached, and back online | `Desk` `offline`, `back` (Windows) |
| 16 | 093–096 | R2 | App settings and the update prompt | `Desk` `general`; `Window9` `macupdate` |
| 17 | 097–098 | R2 | App and tray icons | `Icons` |

## Calls made in the design

- **Two counts in the sidebar.** Home keeps its filled pill (things that wait on you). Inbox shows a plain number
  in the text colour, 99+ above 99. Collapsed at 1024, the Inbox icon gets a small accent dot.
- **Inbox rows** have two lines: who and what, then the task key, status and title. A mention adds two lines of its
  text, and an agent finishing adds the first line of its summary. Read rows lose the dot and the bold.
- **Grouping** merges notifications from one actor on one task within 30 minutes ("review-bot mentioned you 3
  times"); → opens the group.
- **Task keys on a focused row** (S, A, M) act on that row's task, as in lists.
- **"Open in desktop app"** tries the `zamu://` link. If the page still has focus 2 seconds later, a toast offers
  the download.
- **Window chrome.** macOS hides the title bar and puts its buttons over the sidebar. Windows uses the title-bar
  overlay, with its buttons over the view header. Both drag from the view header and the top of the sidebar. Linux
  keeps the native title bar.
- **The update prompt** sits at the foot of the sidebar. The web page draws it through the app bridge, so it never
  covers work.
- **The tray menu** shows the latest three notifications, then Open Inbox, Open Zamu, the server, Pause for an hour,
  Settings and Quit.
- **The macOS tray icon** is a one-colour template icon. When something is unread, its agent quarter turns into a dot.
- **Screen 11** shows the Inbox inside the window, not the board the brief asked for: the window chrome is what's
  being shown, and the Inbox is this release's page.

## Keys

| Key | Action |
|---|---|
| G then I | Go to Inbox |
| U | Mark the focused row read or unread |
| ⇧U | Mark all read, with Undo (⌘Z) |
| V | Switch between Unread and All (the Inbox has no board) |
| ⇧O | Open the task in the desktop app (browser only) |
| ⌘1 to ⌘9 | Switch to saved server 1 to 9 (desktop app) |
| ⌘, / Ctrl+, | App settings |
| ⌘W, ⌘Q / Ctrl+W, Ctrl+Q | Close the window and keep running; quit |
| ⌘I | Open Inbox, from the tray menu |

## Open questions

- Check-again and due notifications go out at 7:00 in the person's time zone. Keep that, or use `APP_TIME_ZONE`? (R1)
- Keep "Pause notifications for 1 hour" in the tray, or leave pausing to the OS's Focus modes? (R2)
- Mark all read clears everything visible, grouped rows included. Is that right? (R1)

## Opening the sources locally

The pages load the M5 stylesheets and the M6 and M7 ones by relative path, so serve a folder that holds all of
them:

```sh
mkdir -p /tmp/zamu-canvas && cd /tmp/zamu-canvas
cp -r <repo>/.agent/design/m5/round2/source/. . && cp -r <repo>/.agent/design/m6/source/m6 . && cp -r <repo>/.agent/design/m9/source/m9 .
python3 -m http.server 8000
# the page:  http://localhost:8000/m9/M9%20%C2%B7%20Notifications%20and%20desktop.dc.html
# one frame: http://localhost:8000/m9/_Harness.dc.html#i-dark-unread   (#<key>-<theme>-<state>[-<frame or os>])
```

Harness keys: `i` Inbox (frame `narrow`, `mac`, `win`, `mac1024`, `win1024`), `w` web screens, `d` desktop pages
(os `mac` or `win`), `x` window, `n` OS frames, `c` icons, `s` sidebar (state is the count; `none` for no count).
