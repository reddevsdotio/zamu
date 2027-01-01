// Settings › General (M9 frames 093–096): desktop notifications, keep running when the window closes,
// open at login and the theme, each saved as it changes; then the updates box. Builds that update through
// a package manager (Flatpak, .deb) or development builds have no Check for updates button.

import { useState } from 'react';
import { Button } from '~/ui/Button';
import { SegmentedControl } from '~/ui/SegmentedControl';
import { SettingSwitchList, SettingSwitchRow } from '~/ui/SettingSwitchRow';
import type { AppSettings, AppTheme, UpdateStatus } from '../../../src/shared/app-api';
import { useApp, useLoad } from '../app-context';
import { modKey, timeAgo } from '../format';
import { SectionTitle, StatusLine } from '../parts';
import { applyTheme } from '../theme';

const THEMES = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
] as const satisfies readonly { id: AppTheme; label: string }[];

export function GeneralSection() {
  const { api } = useApp();
  const settings = useLoad(() => api.getSettings());
  const [failed, setFailed] = useState(false);
  const tray = api.platform === 'mac' ? 'menu bar' : 'tray';

  const change = async (patch: Partial<AppSettings>) => {
    const before = settings.data;
    if (!before) return;
    const next = { ...before, ...patch };
    settings.set(next);
    if (patch.theme) applyTheme(patch.theme);
    try {
      settings.set(await api.setSettings(patch));
      setFailed(false);
    } catch {
      settings.set(before);
      applyTheme(before.theme);
      setFailed(true);
    }
  };

  const values = settings.data;
  return (
    <>
      <SectionTitle>General</SectionTitle>
      {failed ? <StatusLine tone="warn">That setting couldn’t be saved. Try again.</StatusLine> : null}
      {settings.error ? (
        <StatusLine tone="warn">The settings couldn’t be loaded. Reopen this page.</StatusLine>
      ) : null}
      {values ? (
        <SettingSwitchList aria-label="General">
          <SettingSwitchRow
            title="Desktop notifications"
            description="Show a notification for each new Inbox item. What reaches your Inbox is set on the server, in Settings › You › Notifications."
            isSelected={values.notifications}
            onChange={(on) => void change({ notifications: on })}
          />
          <SettingSwitchRow
            title="Keep running when the window closes"
            description={`Zamu stays in the ${tray} and keeps notifying. Quit from its menu, or with ${modKey(api.platform, 'Q')}.`}
            isSelected={values.keepRunning}
            onChange={(on) => void change({ keepRunning: on })}
          />
          <SettingSwitchRow
            title="Open at login"
            description={`Start Zamu in the ${tray} when you log in.`}
            isSelected={values.openAtLogin}
            onChange={(on) => void change({ openAtLogin: on })}
          />
          <div className="flex items-start gap-3.5 px-3.5 py-3.25">
            <span className="flex min-w-0 flex-1 flex-col gap-0.75">
              <span id="theme-title" className="font-semibold">
                Theme
              </span>
              <span className="text-sm leading-normal text-fg-2">
                Follows the system unless you pick one. Each server’s own setting is ignored in the app.
              </span>
            </span>
            <SegmentedControl
              aria-label="Theme"
              items={THEMES}
              value={values.theme}
              onChange={(theme) => void change({ theme })}
            />
          </div>
        </SettingSwitchList>
      ) : null}
      <Updates />
    </>
  );
}

function Updates() {
  const { api, now } = useApp();
  const status = useLoad(() => api.updateStatus());
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    try {
      status.set(await api.checkForUpdates());
    } catch {
      const before = status.data;
      if (before) status.set({ ...before, state: 'error' });
    } finally {
      setChecking(false);
    }
  };

  const value = status.data;
  if (!value) return null;
  const managed = value.state === 'disabled';
  const busy = checking || value.state === 'checking';
  return (
    <section
      aria-labelledby="updates-title"
      className="mt-1.5 flex flex-col gap-3 border-t border-line-soft pt-5.5"
    >
      <h3 id="updates-title" className="m-0 text-md font-semibold text-fg">
        Updates
      </h3>
      <StatusLine
        tone="info"
        className="items-center"
        action={
          managed ? null : value.state === 'ready' ? (
            <Button size="sm" onPress={() => api.restartToUpdate()}>
              Restart now
            </Button>
          ) : (
            <Button variant="secondary" size="sm" isPending={busy} onPress={check}>
              {busy ? 'Checking…' : 'Check for updates'}
            </Button>
          )
        }
      >
        {updateText(value, busy, now())}
      </StatusLine>
      {managed || api.platform !== 'linux' ? null : (
        <p className="m-0 text-xs text-fg-3">
          Installed from Flathub or a .deb? Updates come through your package manager instead, and this button
          isn’t shown.
        </p>
      )}
    </section>
  );
}

function updateText(status: UpdateStatus, busy: boolean, now: number) {
  const current = <b>Zamu {status.current}</b>;
  const checked = status.checkedAt ? `Checked ${timeAgo(status.checkedAt, now)}` : 'Not checked yet';
  if (busy) return <>Checking for a newer version than {current}…</>;
  switch (status.state) {
    case 'disabled':
      return status.disabledReason === 'development' ? (
        <>{current} is a development build. It doesn’t update itself.</>
      ) : (
        <>{current} updates through your package manager.</>
      );
    case 'downloading':
      return (
        <>
          Downloading <b>Zamu {status.version}</b>. It installs when you restart the app.
        </>
      );
    case 'ready':
      return (
        <>
          <b>Zamu {status.version}</b> is ready. Restart now, or it installs the next time the app opens.
        </>
      );
    case 'error':
      return <>The last check for updates didn’t work. {checked}; the app tries again every 6 hours.</>;
    default:
      if (!status.checkedAt) return <>This is {current}. The app checks for updates every 6 hours.</>;
      return (
        <>
          {current} is up to date. {checked}; the app checks every 6 hours.
        </>
      );
  }
}
