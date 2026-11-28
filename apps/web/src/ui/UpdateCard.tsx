import { useId } from 'react';
import { Button } from './Button';
import { cn } from './cn';

/*
 * The desktop app's update card at the sidebar foot (M9 frames 094, 096; m9.css .side-upd): once the app
 * has downloaded an update, a surface card above Workspace settings.
 *
 *   Zamu 0.15.0 is ready
 *   Restart to update. Your place in the app is kept.
 *   [Restart now]  [On next launch]
 *
 * Presentation only: the shell shows it while the desktop bridge reports a downloaded version.
 */

export interface UpdateCardProps {
  /** The downloaded version: "0.15.0". */
  version: string;
  onRestart: () => void;
  /** Put off until the app next starts (the card hides for this session). */
  onLater: () => void;
  className?: string;
}

export function UpdateCard({ version, onRestart, onLater, className }: UpdateCardProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        'mb-1.5 flex shrink-0 flex-col gap-2 rounded-md bg-surface px-2.75 py-2.5 text-sm text-fg shadow-card',
        className,
      )}
    >
      <h2 id={titleId} className="m-0 text-sm font-semibold">
        Zamu {version} is ready
      </h2>
      <p className="m-0 text-xs leading-normal text-fg-2">
        Restart to update. Your place in the app is kept.
      </p>
      <div className="flex gap-1.5">
        <Button size="sm" onPress={onRestart}>
          Restart now
        </Button>
        <Button size="sm" variant="secondary" onPress={onLater}>
          On next launch
        </Button>
      </div>
    </section>
  );
}
