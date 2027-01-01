// The list of Settings › Projects (M12, frames 01 to 12): every project in order, with the lines "Normal
// starts here" and "Low starts here" as rows of the same list. Owners and admins drag a project or a line
// with React Aria's drag and drop, which brings the keyboard with it: Enter on a handle lifts, the arrows
// choose a place, Enter drops and Escape cancels. Everyone else gets the same rows as a plain list.
import type { RankedProject } from '@zamu/contracts';
import { type HTMLAttributes, type ReactNode, useMemo, useRef, useState } from 'react';
import {
  Button as AriaButton,
  DropIndicator,
  type DropTarget,
  GridList,
  GridListItem,
  useDragAndDrop,
} from 'react-aria-components';
import { cn, GripGlyph, ProjectTile } from '~/ui';
import { canDrop, type LadderRow, type LadderTarget, LEVEL_NAMES, ladderRows, nameOfRow } from './ranking';

/** Drag type carrying a project key or the id of a line, so nothing else can be dropped here. */
const RANKING_DRAG_TYPE = 'application/x-zamu-ranking-row';

/** The row being moved. */
export interface LiftedRow {
  id: string;
  /** "Harbor", "the Low line". */
  name: string;
  /** Lifted with Enter, so the arrow keys choose the place. */
  byKeyboard: boolean;
}

export interface RankingListProps {
  projects: readonly RankedProject[];
  /** The row being moved, from onLift. */
  lifted: LiftedRow | null;
  /** Projects whose level changes when the row is dropped where it is now. */
  crossed: readonly string[];
  onLift: (row: LiftedRow | null) => void;
  /** The place the lifted row would take, or null while it is over none. */
  onTarget: (target: LadderTarget | null) => void;
  onDrop: (id: string, target: LadderTarget) => void;
}

const LIST_LABEL = 'Projects by priority';

function ladderTarget(target: DropTarget): LadderTarget | null {
  if (target.type !== 'item' || target.dropPosition === 'on') return null;
  return { id: String(target.key), position: target.dropPosition };
}

/** The list for owners and admins. */
export function RankingList({ projects, lifted, crossed, onLift, onTarget, onDrop }: RankingListProps) {
  const rows = useMemo(() => ladderRows(projects), [projects]);
  // React Aria asks whether a target is valid without naming the row, from the moment the drag starts.
  const liftedId = useRef<string | null>(null);
  const pressedKey = useRef(false);
  // With the keyboard, focus goes to a row's handle, its one control. A press of the mouse leaves it on the
  // row: Chrome doesn't start a drag when focus moves to another element first.
  const [focusMode, setFocusMode] = useState<'child' | 'row'>('child');

  const { dragAndDropHooks } = useDragAndDrop<LadderRow>({
    getItems: (keys): Record<string, string>[] =>
      [...keys].map((key) => ({ [RANKING_DRAG_TYPE]: String(key) })),
    acceptedDragTypes: [RANKING_DRAG_TYPE],
    getDropOperation: (target) => {
      const place = ladderTarget(target);
      return place && liftedId.current && canDrop(projects, liftedId.current, place) ? 'move' : 'cancel';
    },
    onDragStart: ({ keys }) => {
      const row = rows.find((each) => keys.has(each.id));
      if (!row) return;
      liftedId.current = row.id;
      onLift({ id: row.id, name: nameOfRow(row), byKeyboard: pressedKey.current });
    },
    // Called for every place the row passes, under the pointer and with the arrow keys.
    onDropEnter: ({ target }) => onTarget(ladderTarget(target)),
    onDropExit: () => onTarget(null),
    onReorder: ({ keys, target }) => {
      const [id] = keys;
      const place = ladderTarget(target);
      if (id !== undefined && place) onDrop(String(id), place);
    },
    onDragEnd: () => {
      liftedId.current = null;
      pressedKey.current = false;
      onTarget(null);
      onLift(null);
    },
    renderDropIndicator: (target) => (
      <DropIndicator
        target={target}
        className={cn(
          // 2px with a ring at its start (m12.css .rk-drop), drawn over the rule between two rows.
          'relative z-3 -my-px mr-3.5 ml-8.5 h-0.5 rounded-pill drop-target:bg-accent',
          'drop-target:before:absolute drop-target:before:-top-0.75 drop-target:before:-left-1.25 drop-target:before:size-2 drop-target:before:rounded-full drop-target:before:border-2 drop-target:before:border-accent drop-target:before:bg-surface',
        )}
      />
    ),
    renderDragPreview: (items) => {
      const row = rows.find((each) => each.id === items[0]?.[RANKING_DRAG_TYPE]);
      return row ? <DragCard row={row} /> : <span />;
    },
  });

  return (
    <Frame
      onPointerDownCapture={() => setFocusMode('row')}
      onPointerUpCapture={() => setFocusMode('child')}
      onPointerCancelCapture={() => setFocusMode('child')}
      onKeyDownCapture={() => setFocusMode('child')}
    >
      <GridList
        aria-label={LIST_LABEL}
        items={rows}
        selectionMode="none"
        dragAndDropHooks={dragAndDropHooks}
        dependencies={[lifted, crossed, focusMode]}
        className="outline-none"
      >
        {(row) => (
          <GridListItem
            id={row.id}
            textValue={nameOfRow(row)}
            aria-label={describeRow(row)}
            focusMode={focusMode}
            className="cursor-grab rounded-sm outline-none focus-visible:focus-ring-inset"
          >
            <Row
              row={row}
              isLast={row === rows.at(-1)}
              isCrossed={crossed.includes(row.id) && lifted?.id !== row.id}
              lift={lifted?.id === row.id ? (lifted.byKeyboard ? 'keyboard' : 'pointer') : null}
              grip={
                <AriaButton
                  slot="drag"
                  aria-label={`Move ${nameOfRow(row)}`}
                  onPressStart={({ pointerType }) => {
                    pressedKey.current = pointerType === 'keyboard';
                  }}
                  className={cn(
                    'grid h-6 w-4.5 shrink-0 place-items-center rounded-sm text-fg-3',
                    // While lifted, focus is on the place to drop: the handle keeps its ring.
                    lifted?.byKeyboard && lifted.id === row.id
                      ? 'focus-ring'
                      : 'outline-none focus-visible:focus-ring',
                  )}
                >
                  <GripGlyph />
                </AriaButton>
              }
            />
          </GridListItem>
        )}
      </GridList>
    </Frame>
  );
}

/** The list for everyone else: the same rows without handles. */
export function ReadOnlyRankingList({ projects }: { projects: readonly RankedProject[] }) {
  const rows = ladderRows(projects);
  return (
    <Frame>
      <ul aria-label={LIST_LABEL} className="m-0 list-none p-0">
        {rows.map((row) => (
          <li key={row.id}>
            <Row row={row} isLast={row === rows.at(-1)} />
          </li>
        ))}
      </ul>
    </Frame>
  );
}

function Frame({ children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...props} className="rounded-md border border-line bg-surface">
      <div className="flex h-7.5 items-center px-3.5 text-xs font-semibold text-fg-3">{LEVEL_NAMES.high}</div>
      {children}
    </div>
  );
}

/** What a screen reader says of a row, where the eye has the number, the note and the lines. */
function describeRow(row: LadderRow): string {
  if (row.kind === 'line') return `${LEVEL_NAMES[row.level]} starts here`;
  const { name, priority, openCount } = row.project;
  const place = row.number === null ? 'not ranked' : `number ${row.number}`;
  return `${name}, ${LEVEL_NAMES[priority]}, ${place}, ${openCount} open`;
}

interface RowProps {
  row: LadderRow;
  /** The last row follows the frame's round corners. */
  isLast: boolean;
  /** Moves to another level with the line being moved. */
  isCrossed?: boolean;
  /** How the row itself is being moved. */
  lift?: 'keyboard' | 'pointer' | null;
  /** The drag handle. Without one the row is read-only. */
  grip?: ReactNode;
}

function Row({ row, isLast, isCrossed = false, lift = null, grip }: RowProps) {
  const shared = cn(
    'flex items-center gap-2.5 pr-3.5 whitespace-nowrap',
    grip ? 'pl-2' : 'pl-3.5',
    lift === 'keyboard' && 'relative z-2 rounded-sm border-transparent bg-accent-soft focus-ring',
  );
  if (row.kind === 'project') {
    return (
      <>
        {row.startsUnranked ? (
          <div className="flex min-h-7 items-center border-t border-dashed border-line bg-bg-grp px-3.5 py-1 text-xs text-fg-3">
            Not ranked. These tie, so task priority alone sorts their tasks.
          </div>
        ) : null}
        <div
          data-crossed={isCrossed || undefined}
          className={cn(
            'h-(--row-h)',
            (row.followsProject || row.startsUnranked) && 'border-t border-line-soft',
            isLast && 'rounded-b-[9px]',
            isCrossed ? 'bg-accent-soft' : grip != null && 'hover:bg-surface-hover',
            lift === 'pointer' && 'opacity-35',
            shared,
          )}
        >
          {grip}
          <ProjectFacts project={row.project} number={row.number} />
        </div>
      </>
    );
  }
  return (
    <>
      <EmptyLevel level={row.emptyAbove} canEdit={grip !== undefined} />
      <div
        className={cn(
          'h-8 border-y border-line bg-bg-grp text-xs font-semibold text-fg-2',
          lift === 'pointer' && 'border-dashed opacity-40',
          shared,
        )}
      >
        {grip}
        <LineText level={row.level} />
      </div>
      <EmptyLevel level={row.emptyBelow} canEdit={grip !== undefined} />
    </>
  );
}

function ProjectFacts({ project, number }: { project: RankedProject; number: number | null }) {
  return (
    <>
      <span
        className={cn(
          'min-w-4 shrink-0 text-right font-serif text-lg leading-none tabular-nums',
          number === null ? 'text-fg-3' : 'text-fg-2',
        )}
      >
        {number ?? '·'}
      </span>
      <ProjectTile projectKey={project.key} name={project.name} />
      <span title={project.name} className="truncate font-medium text-fg">
        {project.name}
      </span>
      <span className="text-xs font-semibold text-fg-3 tabular-nums">{project.key}</span>
      <span className="ml-auto text-xs text-fg-3 tabular-nums">{project.openCount} open</span>
    </>
  );
}

function LineText({ level }: { level: 'normal' | 'low' }) {
  return (
    <>
      <span>{LEVEL_NAMES[level]}</span>
      <span className="font-medium opacity-80">starts here</span>
      <span aria-hidden className="h-px flex-1 bg-current opacity-20" />
    </>
  );
}

/** One sentence in place of a level's projects; for owners and admins it says how to fill the level. */
function EmptyLevel({ level, canEdit }: { level: RankedProject['priority'] | null; canEdit: boolean }) {
  if (!level) return null;
  const how = {
    high: 'Drag one up here, or drag the Normal line down.',
    normal: 'Drag one between the two lines.',
    low: '',
  }[level];
  return (
    <div className="flex min-h-8.5 items-center px-3.5 py-1.5 text-sm leading-normal text-fg-3">
      {`No project is ${LEVEL_NAMES[level]} yet. ${canEdit ? how : ''}`.trim()}
    </div>
  );
}

/** What hangs under the pointer while dragging (frames 03 and 04). */
function DragCard({ row }: { row: LadderRow }) {
  if (row.kind === 'line') {
    return (
      <div className="flex h-8 w-116 items-center gap-2.5 rounded-md bg-accent pr-3.5 pl-3.5 text-xs font-semibold whitespace-nowrap text-accent-ink shadow-lift">
        <GripGlyph />
        <LineText level={row.level} />
      </div>
    );
  }
  return (
    <div className="flex h-(--row-h) w-116 items-center gap-2.5 rounded-md bg-surface-pop pr-3.5 pl-3.5 whitespace-nowrap shadow-lift">
      <GripGlyph className="text-fg-3" />
      <ProjectFacts project={row.project} number={row.number} />
    </div>
  );
}
