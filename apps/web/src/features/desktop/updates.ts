// The update card's state (M9 frames 094, 096). The desktop app downloads updates by itself and tells the
// page through bridge.onUpdateReady; the sidebar then offers Restart now or On next launch. On next launch
// hides the card for the rest of the window's session (sessionStorage, so a reload or a server switch in
// the same window keeps it hidden) and the app installs the update when it quits. A newer version shows the
// card again.

import type { ZamuDesktopBridge } from '@zamu/contracts';
import { useCallback, useEffect, useState } from 'react';
import { storageKeyPrefix } from '~/lib/storage-keys';

/** sessionStorage key holding the version the person put off. */
export const UPDATE_DISMISSED_KEY = `${storageKeyPrefix('desktop-update')}dismissed`;

function dismissedVersion(): string | null {
  try {
    return window.sessionStorage.getItem(UPDATE_DISMISSED_KEY);
  } catch {
    return null;
  }
}

export interface UpdateReady {
  /** The downloaded version, or null while there is none or the person put it off. */
  version: string | null;
  /** Restart now: the app quits, installs and opens again where the person was. */
  restart: () => void;
  /** On next launch: hide the card for this session. */
  dismiss: () => void;
}

/** The version waiting to be installed, from the bridge; always null without one. */
export function useUpdateReady(bridge: ZamuDesktopBridge | null): UpdateReady {
  const [ready, setReady] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    setDismissed(dismissedVersion());
    return bridge.onUpdateReady((version) => setReady(version));
  }, [bridge]);

  const dismiss = useCallback(() => {
    if (!ready) return;
    setDismissed(ready);
    try {
      window.sessionStorage.setItem(UPDATE_DISMISSED_KEY, ready);
    } catch {
      // Private mode or a full quota: the card stays hidden until the page reloads.
    }
  }, [ready]);

  const restart = useCallback(() => bridge?.restartToUpdate(), [bridge]);

  return { version: bridge && ready && ready !== dismissed ? ready : null, restart, dismiss };
}
