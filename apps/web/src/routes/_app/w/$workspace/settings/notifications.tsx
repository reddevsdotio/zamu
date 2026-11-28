import { createFileRoute } from '@tanstack/react-router';
import { NotificationsPage } from '~/features/settings/NotificationsPage';

// Settings › You › Notifications (M9, frames 031–034): which kinds reach the person, saved on change.
// The settings layout already loads me, which carries the switches.
export const Route = createFileRoute('/_app/w/$workspace/settings/notifications')({
  head: () => ({ meta: [{ title: 'Notifications · Settings' }] }),
  component: NotificationsPage,
});
