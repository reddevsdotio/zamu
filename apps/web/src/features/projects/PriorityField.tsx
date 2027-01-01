// The Priority field of a project (M12), shared by the General form of the project settings and the New
// project dialog. Only owners and admins set the level: the API refuses a request of anyone else that
// carries one, so a member gets the level as text instead of a control.
import {
  DEFAULT_PROJECT_PRIORITY,
  PROJECT_PRIORITIES,
  PROJECT_PRIORITY_LABELS,
  ProjectPriority,
} from '@zamu/contracts';
import { Select } from '~/ui';

/** High, Normal, Low. */
const OPTIONS = PROJECT_PRIORITIES.map((id) => ({ id, label: PROJECT_PRIORITY_LABELS[id] })).reverse();

const PRIORITY_HINT =
  'Home and the task list show tasks of higher projects first. High and Urgent tasks rise in any project.';

export interface PriorityFieldProps {
  value: ProjectPriority;
  onChange: (value: ProjectPriority) => void;
}

/** The select for owners and admins. */
export function PriorityField({ value, onChange }: PriorityFieldProps) {
  return (
    <Select
      label="Priority"
      items={OPTIONS}
      selectedKey={value}
      onSelectionChange={(key) => onChange(ProjectPriority.catch(DEFAULT_PROJECT_PRIORITY).parse(key))}
      description={PRIORITY_HINT}
    />
  );
}

/** The level as text, for everyone else. */
export function PriorityText({ value }: { value: ProjectPriority }) {
  return (
    <dl className="m-0 flex flex-col gap-1.5">
      <dt className="text-sm font-medium text-fg-2">Priority</dt>
      <dd className="m-0 text-md text-fg">{PROJECT_PRIORITY_LABELS[value]}</dd>
      <dd className="m-0 text-xs text-fg-3">Owners and admins set the priority. {PRIORITY_HINT}</dd>
    </dl>
  );
}
