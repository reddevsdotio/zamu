// The prompt for a zamu:// link to a server that isn't saved (M9 frames 087–088). Nothing from that
// server loads until the person answers: Add and open (↵) checks the server, saves it and opens the
// link; Open in browser instead hands the https address to the default browser; Cancel (Esc) goes back.

import { useState } from 'react';
import { Button } from '~/ui/Button';
import { useApp, useLoad } from '../app-context';
import { checkFailureText } from '../format';
import { CenteredPage, IconTile, PageText, PageTitle, StatusLine, usePageKeys } from '../parts';

export function LinkPage() {
  const { api } = useApp();
  const link = useLoad(() => api.pendingLink());
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const pending = link.data ?? null;

  const accept = async () => {
    if (!pending || opening) return;
    setOpening(true);
    setMessage(null);
    try {
      const result = await api.acceptLink();
      if (!result.ok) {
        setMessage(checkFailureText(result.reason, pending.host, result.version));
        setOpening(false);
      }
    } catch {
      setMessage('That didn’t work. Try again.');
      setOpening(false);
    }
  };
  const cancel = () => void api.dismissLink();
  usePageKeys({ onEnter: pending ? () => void accept() : null, onEscape: cancel });

  return (
    <CenteredPage platform={api.platform} width={460}>
      <IconTile>
        <svg
          aria-hidden
          width="24"
          height="24"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
        >
          <path d="M6.5 9.5 9.5 6.5M7 4.5l1.2-1.2a2.6 2.6 0 0 1 3.6 3.6L10.6 8.1M9 11.5l-1.2 1.2a2.6 2.6 0 0 1-3.6-3.6L5.4 7.9" />
        </svg>
      </IconTile>
      <PageTitle>Open a link from another server?</PageTitle>
      {link.data === undefined && !link.error ? null : pending ? (
        <>
          <PageText>
            This link points to a server that isn’t in your list. Add it to open the task. You’ll sign in to
            it first.
          </PageText>
          <StatusLine tone="info" className="flex-col gap-1">
            <b className="block font-mono text-sm font-medium break-all">{pending.url}</b>
            <span className="block">Server: {pending.host}</span>
          </StatusLine>
          {message ? <StatusLine tone="warn">{message}</StatusLine> : null}
          <p className="m-0 text-xs text-fg-3">Only add servers you trust: the app shows their pages.</p>
          <div className="flex gap-2">
            <Button kbd="↵" isPending={opening} onPress={() => void accept()}>
              {opening ? 'Checking…' : 'Add and open'}
            </Button>
            <Button variant="secondary" isDisabled={opening} onPress={() => void api.openLinkInBrowser()}>
              Open in browser instead
            </Button>
            <span className="flex-1" />
            <Button variant="quiet" onPress={cancel}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          <PageText>The link isn’t waiting any more. Open it again from where you found it.</PageText>
          <div className="flex gap-2">
            <Button variant="secondary" kbd="Esc" onPress={cancel}>
              Back
            </Button>
          </div>
        </>
      )}
    </CenteredPage>
  );
}
