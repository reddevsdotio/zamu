# Zamu for desktop

The Electron app in this folder. It shows a Zamu server's own pages in a window and adds OS notifications,
a tray, `zamu://` links and several saved servers. [docs/desktop.md](../../docs/desktop.md) is the page for
people who use it; this one is for contributors.

The pnpm package is `zamu-desktop`. It is private: the app ships as installers on the GitHub release, never
on npm.

## Layout

| Path                    | What lives there                                                                 |
| ----------------------- | -------------------------------------------------------------------------------- |
| `src/main`              | The main process: one module per concern, wired together in `index.ts`           |
| `src/preload/server.ts` | Preload of a server's pages: `window.zamuDesktop` and `data-desktop` on `<html>` |
| `src/preload/app.ts`    | Preload of the app's own pages: `window.zamuApp`                                 |
| `src/shared`            | The IPC channel names and the `ZamuAppApi` type, shared by main and preloads     |
| `renderer`              | The app's own pages (first launch, App settings, the link prompt, offline)       |
| `build`                 | Icons (generated), tray icons and the macOS entitlements                         |
| `build/linux`           | The AppStream metainfo and desktop file a Flathub build installs                 |
| `scripts`               | `icons.ts` renders the icons; `homebrew-cask.ts` writes the cask                 |
| `electron-builder.yml`  | Packages, fuses, the `zamu` scheme and the GitHub publish target                 |

The main process modules:

| Module                 | What it does                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------ |
| `servers.ts`           | Saved servers in `userData/servers.json`, address normalising, one session each      |
| `server-check.ts`      | The address check: `/api/healthz` must say `app: 'zamu'` and version 0.14.0 or later |
| `window.ts`            | The window, one view per server plus one for app pages, and the navigation guard     |
| `poller.ts`            | Polls `/inbox/count` and `/inbox` with the server session's cookie; diff and batch   |
| `notify.ts`            | OS notifications and what a click opens                                              |
| `tray.ts`              | The tray menu and icon, the dock and taskbar badges                                  |
| `menu.ts`              | The app menu and its keys (⌘1 to ⌘9, ⌘, ⌘W, ⌘Q)                                      |
| `links.ts`             | `zamu://` links from `open-url` and the command line, and the unsaved-server prompt  |
| `updates.ts`           | electron-updater, off for Flatpak, `.deb` and development builds                     |
| `marker.ts`            | Writes `$XDG_STATE_HOME/zamu/desktop.json`, which `zamu open` looks for              |
| `login-items.ts`       | Open at login, and the Linux autostart entry of the AppImage and the `.deb`          |
| `background-portal.ts` | Open at login inside Flatpak, through the Background portal                          |
| `dbus.ts`              | A small session-bus client for the portals: EXTERNAL auth, calls, signals            |
| `appimage.ts`          | AppImage self-integration: desktop entry, icon, `zamu://` handler                    |
| `settings.ts`          | The app's settings in `userData/settings.json`                                       |
| `app-protocol.ts`      | Serves `renderer/dist` at `app://zamu`                                               |
| `ipc.ts`               | Handlers for both preloads, with every argument validated again                      |

The bridge to the server's pages, `ZamuDesktopBridge`, is typed in
[packages/contracts/src/desktop.ts](../../packages/contracts/src/desktop.ts), and the web app's side of it is
`apps/web/src/features/desktop`. The `zamu://` link helpers are in `packages/contracts/src/desktop-links.ts`,
shared with the web app and the CLI.

The renderer is a small React app built with Vite. Its `~` alias points at `apps/web/src`, so the pages use
the web app's UI kit and `tokens.css` instead of a second kit.

## Commands

From the repository root:

```sh
pnpm --filter zamu-desktop build         # main and preloads (tsdown) and the app's pages (Vite)
pnpm --filter zamu-desktop start         # runs the build in Electron
pnpm --filter zamu-desktop test          # Vitest: main and preloads in Node, the pages in jsdom
pnpm --filter zamu-desktop typecheck
pnpm --filter zamu-desktop dev:renderer  # the app's pages in a browser, against sample data
pnpm --filter zamu-desktop icons         # renders build/ from build/svg after a drawing changes
pnpm --filter zamu-desktop pack          # the unpacked app in dist/release/<os>-unpacked
pnpm --filter zamu-desktop dist          # this OS's installers in dist/release
```

`pnpm build`, `pnpm test` and `pnpm typecheck` at the root include this package.

To try the app against a local server, run `pnpm dev` at the root, then `build` and `start` here, and add
`localhost:3000` on the first page. Development builds keep their data in a `Zamu Dev` folder next to the
installed app's, and `ZAMU_DESKTOP_USER_DATA=/some/folder` points them at another one. They don't register
`zamu://`, check for updates or touch the login items; the packed app does.

The icons in `build/` are committed. CI renders them again and fails when they differ from `build/svg`.

`dist` on Linux builds the AppImage, the `.deb` and the `.flatpak`. The Flatpak needs `flatpak` and
`flatpak-builder` on the machine and the Flathub remote; electron-builder installs the runtime and the
Electron base app into the user installation. Use `pnpm exec electron-builder --linux AppImage deb` here to
skip it.

## Security

- Every view runs with `contextIsolation`, `sandbox` and no `nodeIntegration`. The preloads expose
  functions only, never `ipcRenderer`, and the main process validates every IPC argument with Zod.
- `window.zamuDesktop` exists only on the active server's own origin, and `window.zamuApp` only on
  `app://zamu`. An identity provider's pages during sign-in get neither.
- The navigation guard keeps the active server's origin in its view. A sign-in page may hand over to its
  identity provider and back; every other http, https or `mailto:` address goes to the default browser,
  and anything else is blocked. No view opens a second window.
- A permission handler denies everything but clipboard writes.
- `app://` is served only in the app pages' own session, so a server's pages can't load it.
- Electron fuses turn off `RunAsNode`, `NODE_OPTIONS` and the inspect flags, and load the app only from
  its asar.

## Release

The release workflow (`.github/workflows/release.yml`) builds the app for every tag it accepts:

| Tag          | Image                  | CLI on npm, tap | Desktop                                 | Cask, winget |
| ------------ | ---------------------- | --------------- | --------------------------------------- | ------------ |
| `X.Y.Z`      | `:X.Y.Z` and `:latest` | Yes             | Into the GitHub release, then published | Yes          |
| `X.Y.Z-rc.N` | `:X.Y.Z-rc.N` only     | No              | Into a GitHub pre-release               | No           |

The jobs, in order. The first three start with CI instead of after it, because the Mac build takes longer
than CI does. They only fill a draft, which maintainers alone can see:
1. `github-release` creates the release for the tag as a draft (a pre-release for `-rc.N`).
2. `desktop` builds on `macos-26` (dmg and zip, arm64 and x64), `windows-2022` (NSIS) and `ubuntu-24.04`
   (AppImage and `.deb`), sets the version from the tag and uploads with `--publish always`, together with
   the `latest*.yml` files electron-updater reads.
3. `flatpak` builds the `.flatpak` on its own runner and uploads it with `gh`. It may fail without failing
   the release; the job summary says so, and a re-run of the job adds the bundle later.
4. `publish-release` publishes the draft once CI has passed and every `desktop` build is in, and marks it
   latest only for an `X.Y.Z` newer than every published release. When CI fails, the draft stays unpublished:
   delete it, or run the workflow for the tag again after the fix.
5. `update-cask` writes `Casks/zamu-desktop.rb` in `reddevsdotio/homebrew-tap` from
   `docker/homebrew/zamu-desktop.rb.template` and the two dmgs' sha256, with `HOMEBREW_TAP_TOKEN`.
6. `update-winget` runs Komac (pinned by version and sha256) to open a pull request in
   `microsoft/winget-pkgs` that adds the version to `Reddevs.Zamu`, with `WINGET_TOKEN`: a classic token with
   `public_repo` whose account has a fork named `winget-pkgs` and has signed Microsoft's CLA. It does nothing,
   with a note in the job summary, while the secret is missing or winget-pkgs has no `Reddevs.Zamu` yet (the
   first version went in by hand), and it never adds a version older than the newest one there. winget-pkgs
   reviews the pull request; updates usually merge within hours.

The Mac build reads five repository secrets:

| Secret                        | What it is                                                   |
| ----------------------------- | ------------------------------------------------------------ |
| `CSC_LINK`                    | The Developer ID Application certificate, as a base64 `.p12` |
| `CSC_KEY_PASSWORD`            | The certificate's password                                   |
| `APPLE_ID`                    | The Apple ID that notarizes                                  |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password for that Apple ID                   |
| `APPLE_TEAM_ID`               | The team the certificate belongs to                          |

With the first two the app is signed, and with all five it is notarized too. Without them the Mac build is
signed ad hoc, the job summary says so, and the cask is not updated: Homebrew only gets notarized dmgs.
Gatekeeper blocks an ad-hoc build until it is allowed in System Settings.

The Windows installer is unsigned for now, so SmartScreen warns on first run. winget accepts unsigned
installers.

### Flathub

Zamu isn't on Flathub yet. Flathub builds from source on its own servers, from a manifest a person writes in
`flathub/flathub` (its policy refuses AI-written manifests and pull requests), and it turns away apps with a
short history. What the app needs for it is ready here: the Flatpak's permissions are the ones Flathub
accepts (`electron-builder.yml`), and `build/linux` has the metainfo and the desktop file to install with
the SVG icon `build/svg/app-linux.svg`. Each `X.Y.Z` release adds a `<release>` to the metainfo, newest
first. Check both files with:

```sh
appstreamcli validate --pedantic apps/desktop/build/linux/io.reddevs.Zamu.metainfo.xml
desktop-file-validate apps/desktop/build/linux/io.reddevs.Zamu.desktop
```

To retry one piece, run the workflow by hand (workflow_dispatch) with the tag. The desktop jobs replace the
files already on the release.

CI (`.github/workflows/ci.yml`) has a `desktop` job on Ubuntu: typecheck, tests, the icon check, the build
and an unsigned AppImage with nothing published. It is not one of the required checks yet.

To check the cask script without a release:

```sh
node apps/desktop/scripts/homebrew-cask.ts --version 0.14.0 --arm64-sha256 <hex> --x64-sha256 <hex> \
  --out /tmp/zamu-desktop.rb
```
