// Settings › You › Notifications (M9, frames 031–034): five switches, one per kind, saved as they
// change; the desktop app, where to get it and whether task links open in it (per browser); and a line on how agents read theirs. A switched-off
// kind writes nothing from then on, and switching it back brings nothing back.

import { ORPCError } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { useDesktop } from '~/features/desktop';
import { DESKTOP_DOWNLOAD_URL } from '~/features/shell/desktop-app';
import { setTaskLinksInApp, useTaskLinksInApp } from '~/features/shell/task-links';
import { describeError } from '~/features/tasks/errors';
import { track } from '~/features/usage/track';
import { useApi } from '~/lib/workspace';
import {
  Banner,
  Button,
  buttonStyles,
  InlineCode,
  PageHeader,
  SettingSwitchList,
  SettingSwitchRow,
  ZamuMark,
} from '~/ui';
import {
  NOTIFICATION_SWITCHES,
  notificationSettingsOf,
  useSaveNotificationSetting,
} from './notification-settings';
import { membersQuery, meQuery } from './queries';

const PLATFORMS = ['macOS', 'Windows', 'Linux'] as const;

/** Why a change failed, in a sentence. */
function saveErrorText(error: unknown): string {
  if (error instanceof ORPCError && error.code === 'FORBIDDEN') {
    return 'Only people signed in here can change them.';
  }
  return describeError(error).message;
}

export function NotificationsPage() {
  const api = useApi();
  const me = useQuery(meQuery(api)).data;
  const members = useQuery(membersQuery(api)).data?.items;
  const save = useSaveNotificationSetting();
  const desktop = useDesktop();
  const taskLinks = useTaskLinksInApp();
  const settings = notificationSettingsOf(me);
  const myAgent = members?.find(
    (member) => member.kind === 'agent' && member.responsible?.id === me?.user.id,
  );

  return (
    <>
      <PageHeader title="Notifications" />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-10 py-7">
        <div className="flex max-w-180 flex-col gap-5.5">
          <p className="m-0 leading-normal text-fg-2">
            What lands in your Inbox, and on your desktop when the Zamu app runs. Changes save as you make
            them.
          </p>
          <div className="flex flex-col gap-3">
            <SettingSwitchList aria-label="Notifications">
              {NOTIFICATION_SWITCHES.map((item) => (
                <SettingSwitchRow
                  key={item.key}
                  title={item.title}
                  description={item.description}
                  isSelected={settings[item.key]}
                  isDisabled={me === undefined}
                  onChange={(on) => save.mutate({ [item.key]: on })}
                />
              ))}
            </SettingSwitchList>
            <p className="m-0 text-sm leading-normal text-fg-3">
              Work notes notify only the people they mention. Comments on your tasks don't notify you yet.
            </p>
            {save.isError ? (
              <Banner
                action={
                  <Button variant="secondary" size="sm" onPress={() => save.reset()}>
                    Dismiss
                  </Button>
                }
              >
                Couldn't save that switch, so it was switched back. {saveErrorText(save.error)}
              </Banner>
            ) : null}
          </div>

          <section
            aria-labelledby="desktop-app"
            className="flex flex-col gap-3 border-t border-line-soft pt-5.5"
          >
            <h2 id="desktop-app" className="m-0 text-md font-semibold">
              Desktop app
            </h2>
            {desktop ? (
              <p className="m-0 text-sm leading-normal text-fg-2">
                You're in Zamu for desktop. Its notifications have their own switch in{' '}
                <button
                  type="button"
                  className="cursor-pointer text-accent-text underline-offset-2 hover:underline"
                  onClick={() => desktop.openSettings()}
                >
                  App settings
                </button>
                .
              </p>
            ) : (
              <>
                <div className="flex items-center gap-4 rounded-md border border-line-soft bg-surface px-4 py-3.5">
                  <ZamuMark size={36} />
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="font-semibold">Get these on your desktop</span>
                    <span className="text-sm leading-normal text-fg-2">
                      The Zamu app shows a notification for each new item, keeps a count in the menu bar or
                      tray, and opens task links from your terminal.
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {PLATFORMS.map((platform) => (
                    <a
                      key={platform}
                      href={DESKTOP_DOWNLOAD_URL}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Download for ${platform}`}
                      className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                    >
                      {platform}
                    </a>
                  ))}
                  <span className="text-xs text-fg-3">
                    Desktop notifications have their own switch in the app's settings.
                  </span>
                </div>
                <SettingSwitchList aria-label="Task links">
                  <SettingSwitchRow
                    title="Open task links in the desktop app"
                    description="A task link you open outside Zamu, such as in chat or email, goes to the app. This setting is for this browser only."
                    isSelected={taskLinks}
                    onChange={(on) => {
                      track('settings.task-links', on ? 'on' : 'off');
                      setTaskLinksInApp(on);
                    }}
                  />
                </SettingSwitchList>
                <p className="m-0 text-sm leading-normal text-fg-3">
                  The browser asks the first time. Choose to always allow it. Chrome then opens one link at a
                  time: click or press a key in Chrome before you open the next.
                </p>
              </>
            )}
          </section>

          <section aria-labelledby="agents" className="flex flex-col gap-2 border-t border-line-soft pt-5.5">
            <h2 id="agents" className="m-0 text-md font-semibold">
              Agents
            </h2>
            <p className="m-0 text-sm leading-normal text-fg-2">
              Your agents get notifications too, read with <InlineCode>zamu inbox</InlineCode>.{' '}
              {myAgent
                ? `A mention of ${myAgent.name} reaches it the next time it runs.`
                : 'A mention of an agent reaches it the next time it runs.'}
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
