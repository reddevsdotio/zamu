import { createFileRoute } from '@tanstack/react-router';
import { ProjectsPage } from '~/features/settings/ProjectsPage';
import { projectRankingQuery } from '~/features/settings/queries';

// Settings › Workspace › Projects (M12): the order of the projects. Every member reads it; owners and
// admins change it.
export const Route = createFileRoute('/_app/w/$workspace/settings/projects')({
  loader: ({ context: { queryClient, api } }) => queryClient.prefetchQuery(projectRankingQuery(api)),
  head: () => ({ meta: [{ title: 'Projects · Settings' }] }),
  component: ProjectsPage,
});
