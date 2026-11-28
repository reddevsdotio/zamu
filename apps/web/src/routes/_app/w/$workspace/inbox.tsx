import { createFileRoute } from '@tanstack/react-router';
import { InboxScreen } from '~/features/inbox/InboxScreen';
import { prefetchInbox } from '~/features/inbox/queries';
import { inboxTabOf, parseInboxSearch } from '~/features/inbox/search';
import { settleOnServer } from '~/features/tasks/prefetch';

// /w/<slug>/inbox: the viewer's notifications (M9, frames 009–028). ?tab=all shows All; Unread is the
// default.
export const Route = createFileRoute('/_app/w/$workspace/inbox')({
  validateSearch: parseInboxSearch,
  loaderDeps: ({ search }) => ({ tab: inboxTabOf(search) }),
  loader: ({ context, deps }) => settleOnServer(prefetchInbox(context.api, context.queryClient, deps.tab)),
  head: () => ({ meta: [{ title: 'Inbox · Zamu' }] }),
  component: InboxRoute,
});

function InboxRoute() {
  return <InboxScreen tab={inboxTabOf(Route.useSearch())} />;
}
