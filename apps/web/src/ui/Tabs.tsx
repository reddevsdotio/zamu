import type { UsageUiEventName } from '@zamu/contracts';
import { type ReactNode, useRef } from 'react';
import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  type TabProps as AriaTabProps,
  Tabs as AriaTabs,
  type TabsProps as AriaTabsProps,
  type TabListProps,
  type TabPanelProps,
} from 'react-aria-components';
import { trackKnown } from '~/features/usage/track';
import { cn, composeTw } from './cn';

export interface TabsProps extends AriaTabsProps {
  /** The usage event that records which tab was picked; its values are the tabs' ids. */
  usage?: UsageUiEventName;
}

export function Tabs({ usage, onSelectionChange, ...props }: TabsProps) {
  const picked = useRef(props.defaultSelectedKey);
  const change: AriaTabsProps['onSelectionChange'] = usage
    ? (key) => {
        // React Aria also calls this for a press on the tab already shown.
        if (key !== (props.selectedKey ?? picked.current)) trackKnown(usage, String(key));
        picked.current = key;
        onSelectionChange?.(key);
      }
    : onSelectionChange;
  return (
    <AriaTabs
      {...props}
      onSelectionChange={change}
      className={composeTw(props.className, 'flex min-h-0 flex-col')}
    />
  );
}

export function TabList<T extends object>(props: TabListProps<T>) {
  return <AriaTabList {...props} className={composeTw(props.className, 'flex items-center gap-0.5')} />;
}

export interface TabProps extends Omit<AriaTabProps, 'children'> {
  children: ReactNode;
  /** Count after the label in --fg-3: "Mine 7". */
  count?: number;
}

/** Margin tab (screens.css .tab): 30px pill, --fg-2; the selected tab sits on --bg-lane in --fg. */
export function Tab({ children, count, ...props }: TabProps) {
  return (
    <AriaTab
      {...props}
      className={composeTw(props.className, ({ isSelected }) =>
        cn(
          'flex h-7.5 cursor-pointer items-center gap-1.5 rounded-md px-2.75 text-sm font-medium outline-none focus-visible:shadow-[var(--focus-ring)]',
          isSelected ? 'bg-bg-lane text-fg' : 'text-fg-2 hover:text-fg',
        ),
      )}
    >
      {children}
      {count != null ? <span className="text-xs font-normal text-fg-3 tabular-nums">{count}</span> : null}
    </AriaTab>
  );
}

export function TabPanel(props: TabPanelProps) {
  return <AriaTabPanel {...props} className={composeTw(props.className, 'min-h-0 flex-1 outline-none')} />;
}
