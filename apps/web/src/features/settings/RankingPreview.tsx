// "On Home" beside the list of Settings › Projects (M12): the first rows of the viewer's own Assigned to
// you, in the order Home gives them under the ranking shown, with the rows a move changes marked.
import { cn, countWord, PriorityGlyph } from '~/ui';
import type { Preview } from './ranking-preview';

export function RankingPreview({ preview }: { preview: Preview }) {
  const { rows, sentence } = preview;
  return (
    <section
      aria-labelledby="ranking-preview"
      className="flex min-w-0 flex-col overflow-hidden rounded-md border border-line bg-surface"
    >
      <div className="flex items-baseline gap-2 px-3.5 pt-3 pb-1">
        <h2 id="ranking-preview" className="m-0 text-md font-semibold">
          On Home
        </h2>
        <span className="text-xs text-fg-3">Assigned to you</span>
      </div>
      <p className="m-0 px-3.5 pb-2.5 text-xs leading-normal text-fg-3">
        {rows.length > 0
          ? `${countWord(rows.length, true)} of your open tasks, in the order Home lists them.`
          : "No open task is assigned to you, so there is nothing to preview. The order still applies to everyone's Home and to the task list agents read."}
      </p>
      {rows.length > 0 ? (
        <ol aria-labelledby="ranking-preview" className="m-0 list-none p-0">
          {rows.map(({ task, level, changed }) => (
            <li
              key={task.key}
              data-changed={changed || undefined}
              className={cn(
                'flex h-8.5 items-center gap-2.25 border-t border-line-soft px-3.5 text-sm whitespace-nowrap',
                changed && 'bg-accent-soft',
              )}
            >
              <span className="min-w-14.5 shrink-0 text-xs font-semibold text-fg-2 tabular-nums">
                {task.key}
              </span>
              <span className="flex w-3.5 shrink-0 justify-center">
                <PriorityGlyph priority={task.priority} />
              </span>
              <span className="min-w-0 flex-1 truncate" title={task.title}>
                {task.title}
              </span>
              <span
                className={cn('shrink-0 text-xs', changed ? 'font-semibold text-accent-text' : 'text-fg-3')}
              >
                {level} project
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {rows.length > 0 && sentence ? (
        <p className="m-0 border-t border-line-soft px-3.5 pt-2.5 pb-3 text-xs leading-normal text-pretty text-fg-2">
          {sentence}
        </p>
      ) : null}
    </section>
  );
}
