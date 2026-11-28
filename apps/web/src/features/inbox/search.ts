// The Inbox's URL state: /w/<slug>/inbox shows Unread, /w/<slug>/inbox?tab=all shows All. A reload or a
// shared link opens the same tab.

import type { InboxTab } from '@zamu/contracts';

export interface InboxSearch {
  /** All; Unread (the default) is left out of the URL. */
  tab?: 'all';
}

export function parseInboxSearch(search: Record<string, unknown>): InboxSearch {
  return search.tab === 'all' ? { tab: 'all' } : {};
}

export function inboxTabOf(search: InboxSearch): InboxTab {
  return search.tab === 'all' ? 'all' : 'unread';
}

export function inboxSearchFor(tab: InboxTab): InboxSearch {
  return tab === 'all' ? { tab: 'all' } : {};
}
