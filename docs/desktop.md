# Zamu for desktop

Zamu for desktop is a window onto your Zamu server. It shows the server's own pages, the same ones you use in
the browser, and adds what a browser tab can't do: OS notifications for new Inbox items, a tray icon with the
unread count, `zamu://` task links, and several servers with their own sign-ins.

The app runs on macOS, Windows and Linux. It needs a server running Zamu 0.14.0 or later.

## Install

Every release on [GitHub](https://github.com/reddevsdotio/zamu/releases) carries the packages. `<version>`
below stands for the release, such as `0.14.0`.

### macOS

Download `Zamu-<version>-arm64.dmg` for Apple silicon or `Zamu-<version>-x64.dmg` for Intel, open it and drag
Zamu to Applications. Or install it with Homebrew:

```sh
brew install --cask reddevsdotio/tap/zamu-desktop
```

The cask is `zamu-desktop`, so it doesn't clash with the `zamu` CLI formula in the same tap. The app is
signed and notarized, and it updates itself, so `brew upgrade` leaves it alone.

### Windows

Download `Zamu-Setup-<version>.exe` and run it. It installs for your user only and needs no administrator
rights. Or install it with winget:

```powershell
winget install Reddevs.Zamu --source winget
```

With `--source winget`, winget skips the Microsoft Store. Without it, the winget version on a fresh Windows 11
can stop with "Failed when searching source: msstore", and a newer one first asks you to accept the Store's
terms.

The app updates itself either way, and `winget upgrade` installs a newer release too.

The installer is not signed yet, so Windows SmartScreen warns about a downloaded one. Edge says the file "isn't
commonly downloaded": open the ... menu of the download, choose Keep, then Keep anyway under the arrow next to
Delete. With another browser, Windows shows "Windows protected your PC" when you run the installer: click More
info, then Run anyway. winget installs the app without a warning.

### Linux

Three packages, all for x86_64:

| Package                            | How to install                                         | Updates   |
| ---------------------------------- | ------------------------------------------------------ | --------- |
| `Zamu-<version>-x86_64.AppImage`   | `chmod +x` the file, then run it                       | By itself |
| `zamu-desktop_<version>_amd64.deb` | `sudo apt install ./zamu-desktop_<version>_amd64.deb`  | By hand   |
| `Zamu-<version>-x86_64.flatpak`    | `flatpak install --user Zamu-<version>-x86_64.flatpak` | By hand   |
- The AppImage installs nothing. On its first launch it adds itself to your applications menu and registers
  `zamu://` links. It writes `~/.local/share/applications/io.reddevs.Zamu.desktop`, or the same file under
  `$XDG_DATA_HOME` when that is set, copies its icon to
  `~/.local/share/icons/hicolor/512x512/apps/zamu-desktop.png`, and runs `xdg-mime` and
  `update-desktop-database` when they are installed. When you move the file, the next launch points the
  entry at the new place.
- The `.deb` installs the `zamu-desktop` command and its menu entry, and registers `zamu://` links.
- The Flatpak bundle needs the Flathub remote for its runtime (`flatpak remote-add --user --if-not-exists
  flathub https://dl.flathub.org/repo/flathub.flatpakrepo`). Start it from the menu or with
  `flatpak run io.reddevs.Zamu`. Zamu on Flathub comes later.

The Flatpak runs with few permissions: the network, the display, the GPU and the tray. Notifications and
Open at login go through the desktop portals, so the first time you turn on Open at login, GNOME may ask
whether Zamu may run in the background.

On GNOME, the tray icon needs the AppIndicator extension. Without it the app works the same, and the window
is the way in.

## Add a server

On first launch the app asks for your server's address. That is the one you open Zamu at in a browser, such
as `projects.example.com`. You don't need to type `https://`. A name is optional; it defaults to the host, and
you can rename the server later.

Before it saves anything, the app reads the server's `/api/healthz`. It tells you when the address answers
but isn't a Zamu server, when it can't be reached, and when the server runs a Zamu older than 0.14.0 (ask
whoever runs it to upgrade; the browser keeps working meanwhile). When the check passes, the window opens
the server's sign-in page.

The app opens `localhost`, `127.0.0.1` and `[::1]` over http and every other host over https, whatever you
type. A server you reach over plain http on another host, such as `http://zamu.lan:3000`, can't be added.

### Sign in

You sign in on the server's own page, in the app's window, with email and password or the server's single
sign-on button, as in the browser. The sign-in can pass through the identity provider's pages and comes back
to the server.

Some identity providers refuse to sign in inside an app's window. Google is one of them. If yours does, sign
in with email and password where the server allows it, or keep using the browser for now.

Each server has its own session. Switching servers keeps you signed in to all of them.

### Several servers

Add more servers from the person menu at the bottom of the sidebar (Add a server…), the Server menu, the
tray, or App settings. The app shows one server at a time, the active one.

To switch:
- ⌘1 to ⌘9 (Ctrl on Windows and Linux) switch to saved servers 1 to 9, in list order.
- The person menu lists the servers, with the active one checked and the others with their key.
- The Server menu in the menu bar and the Server item in the tray list them too.

## App settings

⌘, (Ctrl+, on Windows and Linux) opens App settings. App settings in the person menu and Settings… in the tray
open it too. It has two sections.

Servers lists the saved servers. Each one can be renamed, have its address copied, or be removed. Removing a
server signs you out of it on this computer and clears its cookies and storage; nothing on the server
changes.

General holds:

| Setting                             | Default | What it does                                             |
| ----------------------------------- | ------- | -------------------------------------------------------- |
| Desktop notifications               | On      | An OS notification for each new Inbox item               |
| Keep running when the window closes | On      | Closing the window leaves Zamu in the tray, notifying    |
| Open at login                       | Off     | Starts Zamu in the tray, with no window, when you log in |
| Theme                               | System  | System, Light or Dark, in place of the server's theme    |

Below them, Updates shows the version and the last check, with Check for updates.

## Notifications

The app shows an OS notification for each new item in your Inbox. What reaches the Inbox is set on the
server, in Settings > You > Notifications (see [Notification settings](guide.md#notification-settings)).
- The app follows the workspace on screen. It checks that workspace's Inbox every 30 seconds while the
  window is open, and every 60 seconds once it is closed to the tray, then it keeps to the last workspace it
  showed. Notifications from other workspaces wait until you open one of their pages.
- One or two new items show one notification each, such as "Tomás Ferrer mentioned you · PAY-142" with the
  comment below. Three or more at once show one "5 new notifications" that opens the Inbox.
- Clicking a notification opens the task in the window and marks the notification read. A mention opens on
  its comment. On macOS a notification also offers Mark read.
- Pause notifications for 1 hour, in the tray, stops them for an hour. Resume notifications ends the pause
  early. Desktop notifications in App settings switches them off. Either way the unread count stays
  current.
- On Windows, Do not disturb holds the banners back. The notifications wait in the notification center, which
  Win+N opens. A new Windows installation can have it switched on.
- When the server can't be reached or you are signed out, the app checks again every 5 minutes and shows no
  notifications until it gets an answer. The tray says "not signed in" or "can't reach the server".

## The tray and the window

The tray icon (the menu bar on macOS) shows whether something is unread. Its menu holds:
1. The server and its count, such as "projects.example.com · 3 unread".
2. The latest three unread items. Click one to open it.
3. Open Inbox and Open Zamu.
4. Server, with the saved servers and Add server….
5. Pause notifications for 1 hour.
6. Settings… and Quit Zamu.

On Windows a click on the icon opens the window and a right-click opens the menu. On macOS and Linux a click
opens the menu.

The macOS dock icon shows the unread count, and on Windows a dot sits on the taskbar button.

Closing the window keeps Zamu running in the tray. To quit, use Quit Zamu in the tray or the app menu, or
⌘Q (Ctrl+Q on Windows and Linux). Switch off Keep running when the window closes to make closing the window
quit the app.

Open at login uses the login items on macOS and Windows. On Linux the AppImage and the `.deb` write
`~/.config/autostart/io.reddevs.Zamu.desktop`, which starts the AppImage or the `.deb`'s command with
`--hidden`. The Flatpak asks the desktop's Background portal instead, which writes the same file to start
`flatpak run io.reddevs.Zamu --hidden`. If the desktop says no, the switch goes back off.

Inside the app the server's pages change a little. The top of the sidebar and the view header drag the
window, and the window buttons get room on macOS and Windows. The person menu lists your servers and App
settings, and "Open in desktop app" is gone from the task menu and the palette.

## Task links

A `zamu://` link is a task's web address with the scheme swapped:

```text
https://projects.example.com/w/acme/p/PAY/PAY-142
zamu://projects.example.com/w/acme/p/PAY/PAY-142
```

Three things open them:
- Open in desktop app in a task's menu or the palette, or Shift+O in the task view, in the browser.
- `zamu open PAY-142` at the terminal. The app writes a small marker file on every launch, and when the CLI
  finds it, it opens the `zamu://` link instead of the browser. `--browser` opens the browser anyway. See
  [The Inbox](agents.md#the-inbox) in Agents.
- Any `zamu://` link you click elsewhere, such as in chat.

With [Open task links in the desktop app](#open-web-links-in-the-app) on, a task's https address opens in the
app too.

A link to a saved server switches to it and opens the task. A link to a server you haven't saved asks
first, "Open a link from another server?", before anything of that server loads. Add and open checks the
server as the add page does, saves it and opens the task, by way of the sign-in page when you need it. Open
in browser instead hands the https address to your browser, and Cancel goes back.

Links to other sites always open in your browser, never in the app's window.

### Open web links in the app

Chat apps, git hosts and email show a task's https address, and some of them remove `zamu://` links. To have
those addresses open in the app, turn on Open task links in the desktop app in your browser, in Settings > You >
Notifications under Desktop app. It is off by default. The browser keeps the choice, so turn it on in each browser
you use on a computer that has the app.

With it on, you click a task's https address anywhere outside Zamu. A browser tab opens, and the page hands the
task to the app, with the comment or notification the address names. The first time, the browser asks whether the
site may open Zamu. Choose to always allow it. The tab keeps the task page and shows "Sent to the desktop app",
with Open again and Close tab. Close tab is missing when the link opened in a tab you had already used.

These stay in the browser:
- Moving between tasks in the web app, and a task you open in a new tab from there
- A reload, back and forward, and a tab you reopen
- `zamu open PAY-142 --browser`, and Open in browser instead and Open link in browser in the app. They add
  `?open=browser` to the address, and the page removes it. This needs an app and a CLI newer than 0.17.0.

When you are signed out, the task goes to the app from the sign-in page. The app has its own sign-in, so you can
leave the browser signed out. A tab that opens in the background hands its task over when you switch to it.

When nothing takes the link, the page says "Nothing opened? Your browser may need a click first." after 2 seconds
and offers Open in desktop app and the download.

Browsers differ:
- Firefox and browsers built on it open every link once you have allowed the site.
- Chrome and browsers built on it open one link, then ignore the next ones until you click or press a key in the
  browser. So the second of two links you click in chat stays in its tab. Click Open in desktop app there.
- Chrome on Linux asks to open `xdg-open` when the app isn't installed. Choose Cancel.

## When the server can't be reached

When the server doesn't answer, the window shows "Can't reach projects.example.com" and tries again every
30 seconds. Try again (Enter) tries at once, and Switch to another saved server is there when you have one.
Notifications wait until the server answers. Once it does, the app goes back to where you were.

## Updates

| Package             | How it updates                            |
| ------------------- | ----------------------------------------- |
| macOS (dmg or cask) | By itself, from the GitHub release        |
| Windows             | By itself, from the GitHub release        |
| winget              | By itself, or with `winget upgrade`       |
| AppImage            | By itself, from the GitHub release        |
| `.deb`              | Install the next release's `.deb` over it |
| Flatpak             | Install the next release's bundle over it |

The builds that update themselves check at launch and every 6 hours, and download in the background. When an
update is ready, a card in the sidebar offers Restart now or On next launch. Restart now installs it and opens
the app again on the page you were on. On next launch installs it when you quit. App settings shows the same
state, with Check for updates.

## Keys

| Key      | Action                            |
| -------- | --------------------------------- |
| ⌘1 to ⌘9 | Switch to saved server 1 to 9     |
| ⌘,       | App settings                      |
| ⌘W       | Close the window and keep running |
| ⌘Q       | Quit                              |

On Windows and Linux, ⌘ is Ctrl. Windows hides the menu bar and Linux shows it when you press Alt; the keys
work either way. Every key of the web app works in the window too, and [Keyboard shortcuts](keyboard.md)
lists them all.

## Where data lives

The app keeps the saved servers (`servers.json`), its settings (`settings.json`) and each server's session
in one folder:

| System  | Folder                                                    |
| ------- | --------------------------------------------------------- |
| macOS   | `~/Library/Application Support/Zamu`                      |
| Windows | `%APPDATA%\Zamu`                                          |
| Linux   | `~/.config/Zamu` (`$XDG_CONFIG_HOME/Zamu` when it is set) |
| Flatpak | `~/.var/app/io.reddevs.Zamu/config/Zamu`                  |

The marker file for `zamu open` is `$XDG_STATE_HOME/zamu/desktop.json`, or
`~/.local/state/zamu/desktop.json` without that variable, on every system. The Flatpak keeps it in its own
folder, `~/.var/app/io.reddevs.Zamu/.local/state/zamu/desktop.json`, where `zamu open` looks too. It holds
only the app's version and the `zamu` scheme.

Your tasks and notifications stay on the server. The app keeps no copy of them beyond the browser cache of
each server's pages. The [privacy policy](privacy.md) covers the app and the server.

## Uninstall

- macOS: drag Zamu from Applications to the Trash, or run `brew uninstall --cask zamu-desktop`. Add `--zap`
  to remove its data as well.
- Windows: Settings > Apps > Installed apps, Zamu, Uninstall, or `winget uninstall Reddevs.Zamu`. This also
  removes the `zamu://` link handler, the Open at login entry, the downloaded updates and the marker file for
  `zamu open`. The data folder stays; delete `%APPDATA%\Zamu` to remove it. Versions up to 0.18.0 leave the
  link handler, the login entry, the marker file and the downloads in `%LOCALAPPDATA%\zamu-desktop-updater`
  behind.
- `.deb`: `sudo apt remove zamu-desktop`.
- Flatpak: `flatpak uninstall --user io.reddevs.Zamu`, with `--delete-data` to remove its data.
- AppImage: delete the file, `~/.local/share/applications/io.reddevs.Zamu.desktop` and
  `~/.local/share/icons/hicolor/512x512/apps/zamu-desktop.png`.

Then delete the data folder above, `~/.local/state/zamu/desktop.json` (so `zamu open` uses the browser again)
and, if you turned on Open at login on Linux, `~/.config/autostart/io.reddevs.Zamu.desktop`.

## For whoever runs the server

Nothing to configure. The app connects to the server's public address, the `BETTER_AUTH_URL` people use in
the browser, and reads its version from `/api/healthz`. See
[Zamu for desktop](self-hosting.md#zamu-for-desktop) in Self-hosting.

On a server with [usage analytics](usage.md) on, the pages in the app send the same events as in a browser, marked
as `desktop` with the app's version.
