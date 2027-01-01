// Settings › Workspace › Projects (M12): the order of the workspace's projects, from the most important
// to the least. Owners and admins drag a project, or one of the two lines where a level starts, and each
// drop saves at once. Beside the list, the viewer's own Home shows what a move does before it is dropped.
import { ORPCError } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { describeError } from '~/features/tasks/errors';
import { useApi } from '~/lib/workspace';
import { Banner, Button, KeyHint, PageHeader, SkeletonRows } from '~/ui';
import { projectRankingQuery, useSaveProjectRanking } from './queries';
import { type LiftedRow, RankingList, ReadOnlyRankingList } from './RankingList';
import { RankingPreview } from './RankingPreview';
import { dropRanking, type LadderTarget } from './ranking';
import { previewOf } from './ranking-preview';

const LEAD =
  'Home and the task list show tasks of higher projects first. A task marked High or Urgent rises in any project.';
const LEAD_EDIT =
  'Drag a project, or drag a line to move where a level starts. Changes save as you make them.';

/** The server's own sentence for a refusal, such as who may set the order. */
function saveErrorText(error: unknown): string {
  const isRefusal = error instanceof ORPCError && error.status >= 400 && error.status < 500;
  const message = isRefusal && error.code !== 'UNAUTHORIZED' ? error.message : describeError(error).message;
  return /[.!?]$/.test(message) ? message : `${message}.`;
}

export function ProjectsPage() {
  const ranking = useQuery(projectRankingQuery(useApi()));
  const save = useSaveProjectRanking();
  const [lifted, setLifted] = useState<LiftedRow | null>(null);
  const [target, setTarget] = useState<LadderTarget | null>(null);
  const data = ranking.data;

  /** What dropping the lifted row now would do; null while that is nothing. */
  const drop = useMemo(
    () => (data && lifted && target ? dropRanking(data.projects, lifted.id, target) : null),
    [data, lifted, target],
  );
  const preview = useMemo(
    () =>
      data ? previewOf(data.preview, data.projects, lifted && drop ? { id: lifted.id, drop } : null) : null,
    [data, lifted, drop],
  );

  const onDrop = (id: string, place: LadderTarget) => {
    const dropped = data ? dropRanking(data.projects, id, place) : null;
    if (dropped) save.mutate({ input: dropped.input, projects: dropped.projects });
  };

  return (
    <>
      <PageHeader title="Projects" />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-12 pt-7 pb-20">
          <div className="flex flex-col gap-4.5">
            <p className="m-0 max-w-160 leading-normal text-pretty text-fg-2">
              {data?.canEdit ? `${LEAD} ${LEAD_EDIT}` : LEAD}
            </p>
            {data && !data.canEdit ? (
              <p className="m-0 self-start rounded-md bg-bg-lane px-3 py-2 text-sm text-fg-2">
                Owners and admins set this order.
              </p>
            ) : null}
            {save.isError ? (
              <Banner
                className="max-w-222"
                action={
                  <Button variant="secondary" size="sm" onPress={() => save.reset()}>
                    Dismiss
                  </Button>
                }
              >
                Couldn't save the order, so the list is back as it was. {saveErrorText(save.error)}
              </Banner>
            ) : null}
            {ranking.isError && !data ? (
              <Banner
                className="max-w-222"
                action={
                  <Button variant="secondary" size="sm" onPress={() => void ranking.refetch()}>
                    Retry
                  </Button>
                }
              >
                Couldn't load the order of the projects. {describeError(ranking.error).message}
              </Banner>
            ) : null}
            {ranking.isPending ? <SkeletonRows label="Loading projects" className="max-w-117.5" /> : null}
            {data && preview ? (
              // 470px for the list and 386px for the preview (m12.css .rkc-grid); one column under 1100px.
              <div className="grid max-w-117.5 grid-cols-1 items-start gap-8 min-[1100px]:max-w-none min-[1100px]:grid-cols-[minmax(0,470px)_minmax(0,386px)]">
                {data.canEdit ? (
                  <RankingList
                    projects={data.projects}
                    lifted={lifted}
                    crossed={drop?.crossed ?? []}
                    onLift={setLifted}
                    onTarget={setTarget}
                    onDrop={onDrop}
                  />
                ) : (
                  <ReadOnlyRankingList projects={data.projects} />
                )}
                <RankingPreview preview={preview} />
              </div>
            ) : null}
          </div>
        </div>
        {lifted ? <MoveBar lifted={lifted} place={drop?.place} /> : null}
      </div>
    </>
  );
}

/** The bar under the list while a row is lifted: what moves where, and the keys that work now. */
function MoveBar({ lifted, place }: { lifted: LiftedRow; place: string | undefined }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute bottom-6 left-12 z-30 flex h-9.5 max-w-[calc(100%-96px)] items-center gap-4 rounded-md bg-surface-pop px-3.5 text-sm whitespace-nowrap text-fg-2 shadow-pop"
    >
      <b className="truncate font-semibold text-fg">
        {['Moving', lifted.name, place].filter(Boolean).join(' ')}
      </b>
      {lifted.byKeyboard ? (
        <>
          <KeyHint keys={['↑', '↓']}>choose a place</KeyHint>
          <KeyHint keys="↵">drop</KeyHint>
        </>
      ) : null}
      <KeyHint keys="Esc">cancel</KeyHint>
    </div>
  );
}
