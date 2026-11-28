import { type ReactNode, useId } from 'react';
import { Switch as AriaSwitch, type SwitchProps as AriaSwitchProps } from 'react-aria-components';
import { cn, composeTw } from './cn';
import { SwitchTrack } from './Switch';

/*
 * Settings rows that each turn one thing on or off (m9.css .ntf, .ntf-row; Settings › You › Notifications,
 * frames 031–034): a bold title, a sentence under it in --fg-2, and the switch on the right. The whole row is
 * the switch, so a click anywhere on it toggles, and keyboard focus rings the row rather than the track.
 * Presentation only: the screen saves on change.
 */

export interface SettingSwitchListProps {
  children: ReactNode;
  /** Names the set for assistive tech ("Notifications"). */
  'aria-label'?: string;
  className?: string;
}

/** The bordered surface the rows sit in, with a --line-soft divider between rows. */
export function SettingSwitchList({ children, className, ...props }: SettingSwitchListProps) {
  return (
    <fieldset
      aria-label={props['aria-label']}
      className={cn('m-0 flex min-w-0 flex-col rounded-md border border-line-soft bg-surface p-0', className)}
    >
      {children}
    </fieldset>
  );
}

export interface SettingSwitchRowProps extends Omit<AriaSwitchProps, 'children' | 'className'> {
  /** The switch's name: "Mentions". */
  title: ReactNode;
  /** What it covers, read as the switch's description: "Someone mentions you in a comment or a work note." */
  description?: ReactNode;
  /** Draws the keyboard focus ring without focus (the gallery's focused frame). */
  focused?: boolean;
  className?: string;
}

/** One row of a SettingSwitchList. On is --accent, off is --line; the state is also the switch's checked state. */
export function SettingSwitchRow({
  title,
  description,
  focused = false,
  className,
  ...props
}: SettingSwitchRowProps) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <AriaSwitch
      {...props}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      data-setting-row=""
      className={composeTw(className, ({ isFocusVisible }) =>
        cn(
          'flex cursor-pointer items-start gap-3.5 border-b border-line-soft px-3.5 py-3.25 text-md text-fg outline-none last:border-b-0',
          'disabled:cursor-default disabled:opacity-45',
          (isFocusVisible || focused) && 'rounded-sm shadow-[inset_0_0_0_2px_var(--accent)]',
        ),
      )}
    >
      {({ isSelected }) => (
        <>
          <span className="flex min-w-0 flex-1 flex-col gap-0.75">
            <span id={titleId} className="font-semibold">
              {title}
            </span>
            {description ? (
              <span id={descriptionId} className="text-sm leading-normal text-fg-2">
                {description}
              </span>
            ) : null}
          </span>
          <SwitchTrack isSelected={isSelected} className="mt-px" />
        </>
      )}
    </AriaSwitch>
  );
}
