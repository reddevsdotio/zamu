import { type InferContractRouterInputs, type InferContractRouterOutputs, oc } from '@orpc/contract';
import { z } from 'zod';
import {
  ActivityList,
  ArchivePreview,
  BacklogExport,
  BacklogRefreshResult,
  BacklogSourceStatus,
  Comment,
  CommentList,
  CycleDetail,
  CycleList,
  Dashboard,
  DashboardCounts,
  Home,
  HomeCounts,
  InboxCount,
  InboxMarkResult,
  InboxPage,
  LabelList,
  LabelWithUsage,
  Me,
  MemberList,
  MilestoneList,
  MilestonePlan,
  MilestoneWithProgress,
  Project,
  ProjectList,
  PullRequestLink,
  RepositorySettings,
  RepositoryWebhookSecret,
  Task,
  TaskBulkResult,
  TaskListPage,
  Timeline,
  Wave,
} from './entities';
import {
  ArchivePreviewInput,
  ArchiveTasksInput,
  BulkUpdateTasksInput,
  CreateCommentInput,
  CreateCycleInput,
  CreateLabelInput,
  CreateMilestoneInput,
  CreateProjectInput,
  CreateTaskInput,
  CreateWaveInput,
  DeleteCommentInput,
  DeleteLabelInput,
  DeleteMilestoneInput,
  DeleteProjectInput,
  DeleteWaveInput,
  EndCycleInput,
  ExportBacklogInput,
  GetBacklogStatusInput,
  GetCycleInput,
  GetDashboardInput,
  GetHomeInput,
  GetMilestoneInput,
  GetMilestonePlanInput,
  GetProjectInput,
  GetRepositorySettingsInput,
  GetTaskInput,
  LinkPullRequestInput,
  ListCommentsInput,
  ListCyclesInput,
  ListInboxInput,
  ListLabelsInput,
  ListMilestonesInput,
  ListTaskActivityInput,
  ListTasksInput,
  ListTaskTimelineInput,
  MarkAllReadInput,
  MarkNotificationsInput,
  NewRepositoryWebhookSecretInput,
  PutTasksInWaveInput,
  RecordGateInput,
  RefreshBacklogInput,
  RestoreTasksInput,
  SyncRepositoryInput,
  UnlinkPullRequestInput,
  UpdateCommentInput,
  UpdateCycleInput,
  UpdateLabelInput,
  UpdateMeInput,
  UpdateMilestoneInput,
  UpdateProjectInput,
  UpdateRepositoryInput,
  UpdateTaskInput,
  UpdateWaveInput,
} from './inputs';
import { PROBLEM_STATUS, ProblemData } from './problem';
import { ProjectRanking, SetProjectRankingInput } from './project-ranking';
import { CreateTasksBatchInput, CreateTasksBatchResult } from './tasks-batch';
import {
  GetTaskLifecycleInput,
  GetUsageSummaryInput,
  ListUsageEventsInput,
  RecordCliReportsInput,
  RecordUsageEventsInput,
  TaskLifecyclePage,
  UsageEventPage,
  UsageSummary,
} from './usage';

/** Every path in the contract starts with this prefix. Mount the OpenAPI handler without a prefix. */
export const API_PREFIX = '/api/v1';

/**
 * Request header naming the workspace by slug (current or old). The web app sets it on every call;
 * a session without it uses the workspace the person used last. An API key is refused with 403
 * WORKSPACE_MISMATCH when the header names another workspace than the key's. 0.10, PM-39.
 */
export const WORKSPACE_HEADER = 'x-zamu-workspace';

/** Data of the TASK_CHANGED error: the task as it is now, so the client can roll back to it. */
export const TaskChangedProblemData = ProblemData.extend({ task: Task });
export type TaskChangedProblemData = z.output<typeof TaskChangedProblemData>;

/**
 * Errors any procedure may return. Bodies follow the Problem schema when the server sets
 * `customErrorResponseBodyEncoder`; generate the document with a Problem schema as
 * `customErrorResponseBodySchema` (problemJsonSchema, or a $ref to a Problem component) so it matches.
 */
export const apiErrors = {
  BAD_REQUEST: { status: PROBLEM_STATUS.BAD_REQUEST, data: ProblemData },
  UNAUTHORIZED: { status: PROBLEM_STATUS.UNAUTHORIZED, data: ProblemData },
  FORBIDDEN: { status: PROBLEM_STATUS.FORBIDDEN, data: ProblemData },
  NOT_FOUND: { status: PROBLEM_STATUS.NOT_FOUND, data: ProblemData },
  CONFLICT: { status: PROBLEM_STATUS.CONFLICT, data: ProblemData },
  /** A task write with a stale ifUpdatedAt (409). */
  TASK_CHANGED: { status: PROBLEM_STATUS.TASK_CHANGED, data: TaskChangedProblemData },
  UNPROCESSABLE_CONTENT: { status: PROBLEM_STATUS.UNPROCESSABLE_CONTENT, data: ProblemData },
  // M3, all 409. The *_MIRRORED bodies carry field, file, backlogId and hint.
  /** A write to a field Backlog.md owns on a mirrored task. */
  TASK_MIRRORED: { status: PROBLEM_STATUS.TASK_MIRRORED, data: ProblemData },
  /** Creating, changing or deleting a milestone of a mirrored project. */
  MILESTONE_MIRRORED: { status: PROBLEM_STATUS.MILESTONE_MIRRORED, data: ProblemData },
  /** Creating a task in a mirrored project, or a project change the mirror forbids. */
  PROJECT_MIRRORED: { status: PROBLEM_STATUS.PROJECT_MIRRORED, data: ProblemData },
  /** Setting up Backlog.md on a project that has tasks. */
  PROJECT_NOT_EMPTY: { status: PROBLEM_STATUS.PROJECT_NOT_EMPTY, data: ProblemData },
  /** Refreshing a mirror whose connection is missing, rejected or unreachable. */
  BACKLOG_PAUSED: { status: PROBLEM_STATUS.BACKLOG_PAUSED, data: ProblemData },
  /** Refreshing a source that was detached. */
  BACKLOG_DETACHED: { status: PROBLEM_STATUS.BACKLOG_DETACHED, data: ProblemData },
  // M5
  /** A label name the project has already, ignoring case (409). */
  LABEL_EXISTS: { status: PROBLEM_STATUS.LABEL_EXISTS, data: ProblemData },
  /** Renaming or deleting a label from Backlog.md files (409). */
  LABEL_MIRRORED: { status: PROBLEM_STATUS.LABEL_MIRRORED, data: ProblemData },
  /** A blocker that would close a loop (409). */
  DEPENDENCY_LOOP: { status: PROBLEM_STATUS.DEPENDENCY_LOOP, data: ProblemData },
  /** A parent or subtask that would nest more than one level (409). */
  SUBTASK_DEPTH: { status: PROBLEM_STATUS.SUBTASK_DEPTH, data: ProblemData },
  /** Related tasks, labels, or a bulk milestone or cycle across projects (422). */
  NOT_SAME_PROJECT: { status: PROBLEM_STATUS.NOT_SAME_PROJECT, data: ProblemData },
  // M6
  /** An agent moving a task to In review or Done with open criteria or done items (409, openItems). */
  OPEN_ITEMS: { status: PROBLEM_STATUS.OPEN_ITEMS, data: ProblemData },
  // 0.10: multiple workspaces
  /** Signed in, but not a member of the workspace the request names (403). */
  NOT_A_MEMBER: { status: PROBLEM_STATUS.NOT_A_MEMBER, data: ProblemData },
  /** An API key with a workspace header naming another workspace (403). */
  WORKSPACE_MISMATCH: { status: PROBLEM_STATUS.WORKSPACE_MISMATCH, data: ProblemData },
  // M7
  /** Any write to an archived task but restore, comments and notes included (409). */
  TASK_ARCHIVED: { status: PROBLEM_STATUS.TASK_ARCHIVED, data: ProblemData },
  /** A request URL of another repository than the project's (422, repository). */
  REQUEST_OTHER_REPOSITORY: { status: PROBLEM_STATUS.REQUEST_OTHER_REPOSITORY, data: ProblemData },
  /** An address that is not a pull or merge request (422). */
  NOT_A_REQUEST: { status: PROBLEM_STATUS.NOT_A_REQUEST, data: ProblemData },
  /** A request the host does not know, or one the task does not link (404). */
  REQUEST_NOT_FOUND: { status: PROBLEM_STATUS.REQUEST_NOT_FOUND, data: ProblemData },
  // M8
  /** An agent starting a task in a locked wave (409, waveLock and hint). */
  WAVE_LOCKED: { status: PROBLEM_STATUS.WAVE_LOCKED, data: ProblemData },
  /** Passing a gate while tasks of the wave are open (409, openKeys). */
  GATE_TASKS_OPEN: { status: PROBLEM_STATUS.GATE_TASKS_OPEN, data: ProblemData },
  // M11
  /** Reading usage events or the summary while the server does not record usage (409). */
  USAGE_OFF: { status: PROBLEM_STATUS.USAGE_OFF, data: ProblemData },
};

const base = oc.errors(apiErrors);

export const contract = base.prefix(API_PREFIX).router({
  me: {
    get: base
      .route({
        method: 'GET',
        path: '/me',
        tags: ['me'],
        summary: 'Get the caller',
        description:
          'The signed-in user or API key owner, their workspace, role, theme, key scope and ' +
          'notification switches (all on for agents). usageAnalytics says whether the server records usage.',
      })
      .output(Me),
    update: base
      .route({
        method: 'PATCH',
        path: '/me',
        tags: ['me'],
        summary: 'Update your preferences',
        description:
          'Sets the theme, the notification switches, or both; switches left out keep their value. ' +
          'People signed in with a session only: API keys get 403.',
      })
      .input(UpdateMeInput)
      .output(Me),
  },
  projects: {
    list: base
      .route({
        method: 'GET',
        path: '/projects',
        tags: ['projects'],
        summary: 'List projects',
        description:
          'Projects the caller can read, with open task counts per status, the current cycle and the ' +
          'priority level.',
      })
      .output(ProjectList),
    get: base
      .route({
        method: 'GET',
        path: '/projects/{project}',
        tags: ['projects'],
        summary: 'Get a project',
        description:
          'One project by its key, without the open task counts of GET /projects. priority is its level ' +
          '(low, normal or high), and priorityPosition its place inside that level, or null when it has none.',
      })
      .input(GetProjectInput)
      .output(Project),
    getRanking: base
      .route({
        method: 'GET',
        path: '/projects/ranking',
        tags: ['projects'],
        summary: 'Get the project ranking',
        description:
          'Every project the caller can read with its level (priority), its place inside the level ' +
          '(priorityPosition, null while unranked) and its open task count. The most important project ' +
          'comes first, and the unranked projects of a level come last, by name. canEdit says whether ' +
          'the caller may send PUT /projects/ranking. preview holds up to 8 tasks per project from ' +
          "the caller's Assigned group on Home. Sort them by the order across projects and then by " +
          'tail, and the first 8 are the first 8 rows of that group.',
      })
      .output(ProjectRanking),
    setRanking: base
      .route({
        method: 'PUT',
        path: '/projects/ranking',
        tags: ['projects'],
        summary: 'Rank the projects',
        description:
          'high, normal and low each list the keys of the ranked projects of that level, in order. ' +
          'All three are required and may be empty. Each listed project gets the level of its list and ' +
          'its place in it, counted from 0. A project in no list keeps its level and becomes unranked. ' +
          'A key that is named twice or that no project has fails with 400. Owners and admins only, ' +
          'with a session or a write key that covers every project: everyone else gets 403, agents ' +
          'included. A refused request saves nothing. Returns what GET /projects/ranking returns.',
      })
      .input(SetProjectRankingInput)
      .output(ProjectRanking),
    create: base
      .route({
        method: 'POST',
        path: '/projects',
        successStatus: 201,
        tags: ['projects'],
        summary: 'Create a project',
        description:
          'priority sets the level (low, normal or high) and is for owners and admins: anyone else who ' +
          'sends it, normal included, gets 403 and no project is created. Without it the project ' +
          'starts at normal.',
      })
      .input(CreateProjectInput)
      .output(Project),
    update: base
      .route({
        method: 'PATCH',
        path: '/projects/{project}',
        tags: ['projects'],
        summary: 'Update a project',
        description:
          'The key can change only while the project has no tasks. usesMilestones and usesCycles turn ' +
          'the features on or off; turning one off keeps its data. defaultDoneItems replaces the done ' +
          'items new tasks start with (owners and admins); existing tasks keep theirs. ' +
          'archiveAfterDays (1 to 365, null is off) archives Done and Canceled tasks that many days ' +
          'after they closed; a mirrored project gets 409 PROJECT_MIRRORED. ' +
          'priority sets the level (low, normal or high) and is for owners and admins. A request that ' +
          'carries it from anyone else gets 403 and saves none of its fields. A new level clears ' +
          'priorityPosition.',
      })
      .input(UpdateProjectInput)
      .output(Project),
    archivePreview: base
      .route({
        method: 'GET',
        path: '/projects/{project}/archive-preview',
        tags: ['projects'],
        summary: 'Preview the archive setting',
        description:
          'How many tasks the next nightly run would archive with days=N: Done and Canceled tasks ' +
          'closed more than N days ago, except tasks merged with open items. Nothing is written.',
      })
      .input(ArchivePreviewInput)
      .output(ArchivePreview),
    delete: base
      .route({
        method: 'DELETE',
        path: '/projects/{project}',
        successStatus: 204,
        tags: ['projects'],
        summary: 'Delete a project',
        description:
          'Owners and admins only, with a session or a workspace-wide write key. Deletes the project ' +
          'with its tasks, comments, history, milestones, cycles and Backlog.md mirror; this cannot be ' +
          'undone. Confirm by sending the key again as confirmKey in the JSON body ' +
          '({"confirmKey": "PAY"}, any case). API keys scoped to the project keep working for their ' +
          'other projects.',
      })
      .input(DeleteProjectInput)
      .output(z.void()),
  },
  tasks: {
    list: base
      .route({
        method: 'GET',
        path: '/tasks',
        tags: ['tasks'],
        summary: 'List tasks',
        description:
          'Tasks of one or more projects, or of every readable project when project is omitted. ' +
          'order=list (default): status, then priority (Urgent and High tasks of any project, then by the ' +
          "project's priority and the task's), then last update. order=board: " +
          'status, then board rank. sort (priority, due, updated, created, manual) orders the whole ' +
          'result by one key instead. Filters: label ids (any of), due (overdue, soon, none, set), ' +
          'blocked, topLevel and parent; archived (exclude by default, include or only) and ' +
          'checkAgain (waiting, ready, set or none). q matches the title, the key and the Backlog.md ' +
          'id; text (2 to 200 characters) also searches the description. drift (any, settled, started ' +
          'or quiet) keeps tasks whose status is out of date; every row says so in its drift field. ' +
          'Paginate with nextCursor.',
      })
      .input(ListTasksInput)
      .output(TaskListPage),
    get: base
      .route({ method: 'GET', path: '/tasks/{key}', tags: ['tasks'], summary: 'Get a task by key' })
      .input(GetTaskInput)
      .output(Task),
    create: base
      .route({
        method: 'POST',
        path: '/tasks',
        successStatus: 201,
        tags: ['tasks'],
        summary: 'Create a task',
        description:
          'New tasks go to the top of their board column. cycle takes a number, current or next. ' +
          'labels are names; missing ones are created. parent makes it a subtask (one level, same ' +
          'project) that takes the parent assignee unless one is given. blockedBy lists task keys of ' +
          'the same project. criteria and doneItems start the work record (up to 50 each, one line of ' +
          "500 characters each); the project's default done items come first unless " +
          'skipDefaultDoneItems is true. plan is Markdown, up to 50,000 characters.',
      })
      .input(CreateTaskInput)
      .output(Task),
    createBatch: base
      .route({
        method: 'POST',
        path: '/tasks/batch',
        successStatus: 201,
        tags: ['tasks'],
        summary: 'Create several tasks at once',
        description:
          'Creates 1 to 100 tasks of one project in one transaction: every task or none. An entry has ' +
          'the fields of POST /tasks, plus ref (a name other entries use; letters, digits and dashes, ' +
          'unique in the request). parent and blockedBy take a ref or a task key, also of a later ' +
          'entry. milestone takes a name or an id; wave a number, name or id, within the milestone of ' +
          'the entry. The issues of a refusal name the entry, counted from 0, and the field: ' +
          'tasks[3].parent. Activity and notifications are those of single creates. An agent creating ' +
          'a started task in a locked wave gets 409 WAVE_LOCKED. A project that mirrors Backlog.md ' +
          'refuses with 409 TASK_MIRRORED. Returns the new keys in the order sent.',
      })
      .input(CreateTasksBatchInput)
      .output(CreateTasksBatchResult),
    update: base
      .route({
        method: 'PATCH',
        path: '/tasks/{key}',
        tags: ['tasks'],
        summary: 'Update a task',
        description:
          'Send only the fields to change. null clears assignee, description, milestone, cycle, ' +
          'dueDate and parent. position places the task before or after another task of its target ' +
          'status column. labels replaces the labels; addLabels and removeLabels change some. ' +
          'addBlockers and removeBlockers change what the task waits on; a loop fails with 409 ' +
          'DEPENDENCY_LOOP. With ifUpdatedAt, a task changed since then fails with 409 TASK_CHANGED ' +
          'and the current task; with ifStatus, so does a task whose status differs. Criteria and ' +
          'done items change through operations (addCriteria, checkCriteria, uncheckCriteria, ' +
          'waiveCriteria, unwaiveCriteria, editCriteria, moveCriteria, removeCriteria, and the same ' +
          'eight for DoneItems); numbers refer to the list before the request. plan and finalSummary ' +
          'set the Markdown texts (null clears). An agent moving a task to In review or Done while a ' +
          'criterion or done item is open gets 409 OPEN_ITEMS with the open items; people are not ' +
          'refused. Every work-record field of a mirrored task fails with 409 TASK_MIRRORED. ' +
          'checkAgain sets a day to look at the task again with a reason (both required; null ' +
          'clears it). An archived task fails every change with 409 TASK_ARCHIVED. wave puts the ' +
          "task in a wave and its milestone in the wave's (null takes it out); changing milestone " +
          'alone takes it out of its wave. An agent starting a task (Backlog or Todo to In progress ' +
          'or In review) in a locked wave gets 409 WAVE_LOCKED with the wave it waits for; people ' +
          'are not refused.',
      })
      .input(UpdateTaskInput)
      .output(Task),
    bulkUpdate: base
      .route({
        method: 'POST',
        path: '/tasks/bulk',
        tags: ['tasks'],
        summary: 'Change several tasks at once',
        description:
          'Up to 100 task keys of native projects, one change for all of them, in one transaction ' +
          'with one activity row per changed task. Status, priority, assignee, milestone, cycle, ' +
          'dueDate, addLabels and removeLabels. A mirrored task fails the request with 409 ' +
          'TASK_MIRRORED; milestone and cycle need every task in one project (422 NOT_SAME_PROJECT). ' +
          'Returns the tasks in the order sent.',
      })
      .input(BulkUpdateTasksInput)
      .output(TaskBulkResult),
    archive: base
      .route({
        method: 'POST',
        path: '/tasks/archive',
        tags: ['tasks'],
        summary: 'Archive tasks',
        description:
          'Up to 100 task keys, in any status, all or nothing, with one activity row per task. ' +
          'Archived tasks leave lists, boards, Home and counts, and refuse every write but restore ' +
          '(409 TASK_ARCHIVED). Tasks of a mirrored project fail the request with 409 TASK_MIRRORED: ' +
          "Backlog.md's archive folder decides. Returns the tasks in the order sent.",
      })
      .input(ArchiveTasksInput)
      .output(TaskBulkResult),
    restore: base
      .route({
        method: 'POST',
        path: '/tasks/restore',
        tags: ['tasks'],
        summary: 'Restore archived tasks',
        description:
          'Up to 100 task keys, all or nothing. A restored Done or Canceled task counts its archive ' +
          'days again from now. Mirrored tasks fail with 409 TASK_MIRRORED. Returns the tasks in the ' +
          'order sent.',
      })
      .input(RestoreTasksInput)
      .output(TaskBulkResult),
    activity: base
      .route({
        method: 'GET',
        path: '/tasks/{key}/activity',
        tags: ['tasks'],
        summary: 'List the activity of a task',
        description: 'Oldest first. Kept for compatibility; the timeline also has comments.',
      })
      .input(ListTaskActivityInput)
      .output(ActivityList),
    timeline: base
      .route({
        method: 'GET',
        path: '/tasks/{key}/timeline',
        tags: ['tasks'],
        summary: 'Get the timeline of a task',
        description:
          'Activity, comments and notes in one list, oldest first, told apart by kind (activity, ' +
          'comment or note). show=all (default), comments, notes or history narrows the items; counts ' +
          'gives the size of all four.',
      })
      .input(ListTaskTimelineInput)
      .output(Timeline),
  },
  pullRequests: {
    link: base
      .route({
        method: 'POST',
        path: '/tasks/{key}/pull-requests',
        tags: ['pull-requests'],
        summary: 'Link a pull or merge request to a task',
        description:
          "url is the request's web address in the project's repository. Another repository fails " +
          'with 422 REQUEST_OTHER_REPOSITORY, an address that is not a request with 422 ' +
          'NOT_A_REQUEST, a request the host does not know with 404 REQUEST_NOT_FOUND. dryRun ' +
          'returns the request as it would link and writes nothing. Linking a request removed by ' +
          'hand brings it back. Zamu reads the host and never writes to it.',
      })
      .input(LinkPullRequestInput)
      .output(PullRequestLink),
    unlink: base
      .route({
        method: 'DELETE',
        path: '/tasks/{key}/pull-requests/{number}',
        successStatus: 204,
        tags: ['pull-requests'],
        summary: 'Unlink a pull or merge request from a task',
        description:
          'The link stays removed: neither the branch nor a Closes: line brings it back; linking it ' +
          'by hand does. 404 REQUEST_NOT_FOUND when the task does not link that number.',
      })
      .input(UnlinkPullRequestInput)
      .output(z.void()),
  },
  comments: {
    list: base
      .route({
        method: 'GET',
        path: '/tasks/{key}/comments',
        tags: ['comments'],
        summary: 'List the comments of a task',
        description: 'Oldest first. Deleted comments stay with a null body.',
      })
      .input(ListCommentsInput)
      .output(CommentList),
    create: base
      .route({
        method: 'POST',
        path: '/tasks/{key}/comments',
        successStatus: 201,
        tags: ['comments'],
        summary: 'Comment on a task',
        description:
          'Markdown body. Mention members as [@Name](mention:<userId>), @agent-name or @email; the ' +
          'last two are rewritten to the link form. kind=note writes a work note, which notifies only ' +
          'the people it mentions.',
      })
      .input(CreateCommentInput)
      .output(Comment),
    update: base
      .route({
        method: 'PATCH',
        path: '/comments/{id}',
        tags: ['comments'],
        summary: 'Edit a comment',
        description: 'Only the author can edit. A deleted comment returns 409.',
      })
      .input(UpdateCommentInput)
      .output(Comment),
    delete: base
      .route({
        method: 'DELETE',
        path: '/comments/{id}',
        tags: ['comments'],
        summary: 'Delete a comment',
        description:
          'Only the author can delete. The comment stays in the timeline with a null body; returns it ' +
          'as it is now. Deleting it again returns 409.',
      })
      .input(DeleteCommentInput)
      .output(Comment),
  },
  milestones: {
    list: base
      .route({
        method: 'GET',
        path: '/projects/{project}/milestones',
        tags: ['milestones'],
        summary: 'List the milestones of a project',
        description: 'With progress counts. Ordered by target date (none last), then name.',
      })
      .input(ListMilestonesInput)
      .output(MilestoneList),
    create: base
      .route({
        method: 'POST',
        path: '/projects/{project}/milestones',
        successStatus: 201,
        tags: ['milestones'],
        summary: 'Create a milestone',
        description: 'Starts Planned. Names are unique per project, ignoring case.',
      })
      .input(CreateMilestoneInput)
      .output(MilestoneWithProgress),
    get: base
      .route({ method: 'GET', path: '/milestones/{id}', tags: ['milestones'], summary: 'Get a milestone' })
      .input(GetMilestoneInput)
      .output(MilestoneWithProgress),
    plan: base
      .route({
        method: 'GET',
        path: '/milestones/{id}/plan',
        tags: ['milestones'],
        summary: 'Get the plan of a milestone',
        description:
          'The milestone with its progress, the plan link, the waves in order (number, name, gate ' +
          'with its latest result, lock, progress and tasks) and the tasks in no wave.',
      })
      .input(GetMilestonePlanInput)
      .output(MilestonePlan),
    update: base
      .route({
        method: 'PATCH',
        path: '/milestones/{id}',
        tags: ['milestones'],
        summary: 'Update a milestone',
        description:
          'Send only the fields to change. Completed is set by hand; any other status on a Completed ' +
          'milestone reopens it as Active. planUrl sets the plan link, a web address or a file path ' +
          '(null clears it); mirrored milestones take it too.',
      })
      .input(UpdateMilestoneInput)
      .output(MilestoneWithProgress),
    delete: base
      .route({
        method: 'DELETE',
        path: '/milestones/{id}',
        successStatus: 204,
        tags: ['milestones'],
        summary: 'Delete a milestone',
        description: 'Its tasks lose the milestone.',
      })
      .input(DeleteMilestoneInput)
      .output(z.void()),
  },
  waves: {
    create: base
      .route({
        method: 'POST',
        path: '/milestones/{milestone}/waves',
        successStatus: 201,
        tags: ['waves'],
        summary: 'Add a wave to a milestone',
        description:
          'At the end, or at position (the waves from there move down one). Names are unique per ' +
          'milestone, ignoring case. gateDescription says what the gate checks (Markdown).',
      })
      .input(CreateWaveInput)
      .output(Wave),
    update: base
      .route({
        method: 'PATCH',
        path: '/waves/{id}',
        tags: ['waves'],
        summary: 'Change a wave',
        description:
          'Send only the fields to change: name, gateDescription (null clears it) or position (the ' +
          'other waves renumber).',
      })
      .input(UpdateWaveInput)
      .output(Wave),
    delete: base
      .route({
        method: 'DELETE',
        path: '/waves/{id}',
        successStatus: 204,
        tags: ['waves'],
        summary: 'Remove a wave',
        description:
          'Its tasks go to Not in a wave, its gate results go with it, and the waves after it renumber.',
      })
      .input(DeleteWaveInput)
      .output(z.void()),
    putTasks: base
      .route({
        method: 'POST',
        path: '/milestones/{milestone}/wave-tasks',
        tags: ['waves'],
        summary: 'Put tasks in a wave',
        description:
          'Up to 100 task keys into a wave of the milestone, or out of their wave with wave null, all ' +
          'or nothing, with one activity row per changed task. Tasks of another milestone move to ' +
          'this one; in a mirrored project that fails with 409 TASK_MIRRORED. Archived tasks fail ' +
          'with 409 TASK_ARCHIVED. Returns the plan as it is now.',
      })
      .input(PutTasksInWaveInput)
      .output(MilestonePlan),
    recordGate: base
      .route({
        method: 'POST',
        path: '/waves/{id}/gate',
        tags: ['waves'],
        summary: "Record a result on a wave's gate",
        description:
          'passed or failed, with a note that says what was checked (Markdown, required). A pass ' +
          'while a task of the wave is neither Done nor Canceled fails with 409 GATE_TASKS_OPEN and ' +
          'the open keys. A fail is accepted at any time and changes no task. A result can be ' +
          'recorded again either way. Returns the wave.',
      })
      .input(RecordGateInput)
      .output(Wave),
  },
  cycles: {
    list: base
      .route({
        method: 'GET',
        path: '/projects/{project}/cycles',
        tags: ['cycles'],
        summary: 'List the cycles of a project',
        description:
          'Oldest first, with state, days left and task counts. state=current returns the current ' +
          'cycle or an empty list.',
      })
      .input(ListCyclesInput)
      .output(CycleList),
    create: base
      .route({
        method: 'POST',
        path: '/projects/{project}/cycles',
        successStatus: 201,
        tags: ['cycles'],
        summary: 'Create a cycle',
        description:
          'Omitted dates follow the last cycle: the day after it ends, same length. The first cycle ' +
          'starts next Monday and lasts 14 days. Cycles never overlap.',
      })
      .input(CreateCycleInput)
      .output(CycleDetail),
    get: base
      .route({
        method: 'GET',
        path: '/cycles/{project}/{number}',
        tags: ['cycles'],
        summary: 'Get a cycle',
        description: 'number is a cycle number, current or next. Completed cycles list what rolled over.',
      })
      .input(GetCycleInput)
      .output(CycleDetail),
    update: base
      .route({
        method: 'PATCH',
        path: '/cycles/{project}/{number}',
        tags: ['cycles'],
        summary: 'Update a cycle',
        description: 'Dates change only while the cycle is Upcoming; the name until it ends.',
      })
      .input(UpdateCycleInput)
      .output(CycleDetail),
    end: base
      .route({
        method: 'POST',
        path: '/cycles/{project}/{number}/end',
        tags: ['cycles'],
        summary: 'End a cycle now',
        description:
          'Unfinished tasks move to moveTo (a cycle number, or none), else to the next upcoming ' +
          'cycle, else to a new cycle of the same length. Ending an ended cycle changes nothing.',
      })
      .input(EndCycleInput)
      .output(CycleDetail),
  },
  labels: {
    list: base
      .route({
        method: 'GET',
        path: '/projects/{project}/labels',
        tags: ['labels'],
        summary: 'List the labels of a project',
        description: 'By name, with the number of tasks using each label.',
      })
      .input(ListLabelsInput)
      .output(LabelList),
    create: base
      .route({
        method: 'POST',
        path: '/projects/{project}/labels',
        successStatus: 201,
        tags: ['labels'],
        summary: 'Create a label',
        description:
          'Names are unique per project ignoring case (409 LABEL_EXISTS), up to 40 characters. ' +
          'color is 1 to 9; omitted, the app picks the least used one. Task writes also create labels ' +
          'by name.',
      })
      .input(CreateLabelInput)
      .output(LabelWithUsage),
    update: base
      .route({
        method: 'PATCH',
        path: '/projects/{project}/labels/{id}',
        tags: ['labels'],
        summary: 'Rename or recolour a label',
        description:
          'Labels from Backlog.md keep their name (409 LABEL_MIRRORED) but take a new colour. Task ' +
          'history keeps the name it recorded.',
      })
      .input(UpdateLabelInput)
      .output(LabelWithUsage),
    delete: base
      .route({
        method: 'DELETE',
        path: '/projects/{project}/labels/{id}',
        successStatus: 204,
        tags: ['labels'],
        summary: 'Delete a label',
        description:
          'Takes the label off every task, without activity rows. Labels from Backlog.md cannot be ' +
          'deleted (409 LABEL_MIRRORED).',
      })
      .input(DeleteLabelInput)
      .output(z.void()),
  },
  backlog: {
    status: base
      .route({
        method: 'GET',
        path: '/projects/{project}/backlog',
        tags: ['backlog'],
        summary: 'Get the Backlog.md source of a project',
        description:
          'Mode, state, repository, branch, folder, connection, last read, next poll, last webhook ' +
          'notification, counts, mappings and problems (paged with problemsCursor). 404 when the ' +
          'project has no Backlog.md source.',
      })
      .input(GetBacklogStatusInput)
      .output(BacklogSourceStatus),
    refresh: base
      .route({
        method: 'POST',
        path: '/projects/{project}/backlog/refresh',
        successStatus: 202,
        tags: ['backlog'],
        summary: 'Refresh a Backlog.md mirror',
        description:
          'Queues a read of the default branch (trigger cli) and returns the source state. queued is ' +
          'false when a run was already waiting. 409 BACKLOG_PAUSED or BACKLOG_DETACHED with the reason.',
      })
      .input(RefreshBacklogInput)
      .output(BacklogRefreshResult),
    export: base
      .route({
        method: 'GET',
        path: '/projects/{project}/backlog/export',
        tags: ['backlog'],
        summary: 'Export a project as Backlog.md files',
        description:
          'Every task and milestone as a Backlog.md file: tasks under tasks/, milestones under ' +
          'milestones/, paths relative to the Backlog.md folder. ' +
          'Zamu-only data (waived criteria and their reasons) sits between <!-- zamu:start --> and ' +
          '<!-- zamu:end --> at the end of a task file. Files under removedPrefixes that are not in ' +
          'the list are stale. Native projects and projects switched to Zamu only; a project that ' +
          'still mirrors Backlog.md gets 409 PROJECT_MIRRORED.',
      })
      .input(ExportBacklogInput)
      .output(BacklogExport),
  },
  repository: {
    get: base
      .route({
        method: 'GET',
        path: '/projects/{project}/repository',
        tags: ['repository'],
        summary: 'Get the repository settings of a project',
        description:
          'How Zamu reads the pull or merge requests of the project repository: the connection (or ' +
          'none for a public repository), the default branch, close on merge, the webhook URL and ' +
          'its last delivery, and the hourly check. The secret is never returned here. repository ' +
          'is null when the project has none.',
      })
      .input(GetRepositorySettingsInput)
      .output(RepositorySettings),
    update: base
      .route({
        method: 'PATCH',
        path: '/projects/{project}/repository',
        tags: ['repository'],
        summary: 'Update the repository settings of a project',
        description:
          'Owners and admins. connectionId picks a connection for the repository host, or null to ' +
          'read a public repository without a token; requests seen after the change move tasks ' +
          'again only from then on. closeOnMerge turns the Done step of a merge on or off.',
      })
      .input(UpdateRepositoryInput)
      .output(RepositorySettings),
    newWebhookSecret: base
      .route({
        method: 'POST',
        path: '/projects/{project}/repository/webhook-secret',
        tags: ['repository'],
        summary: 'Issue a new repository webhook secret',
        description:
          'Owners and admins. Returns the secret once; the old one stops working at once. The URL ' +
          'stays the same.',
      })
      .input(NewRepositoryWebhookSecretInput)
      .output(RepositoryWebhookSecret),
    sync: base
      .route({
        method: 'POST',
        path: '/projects/{project}/repository/sync',
        successStatus: 202,
        tags: ['repository'],
        summary: 'Check the repository for requests now',
        description: 'Queues the hourly check of the repository requests to run now.',
      })
      .input(SyncRepositoryInput)
      .output(z.void()),
  },
  dashboard: {
    get: base
      .route({
        method: 'GET',
        path: '/dashboard',
        tags: ['dashboard'],
        summary: 'Get the dashboard',
        description:
          'What needs someone now, across every readable project: tasks in review, unanswered ' +
          'mentions, stalled work and close deadlines, each with its total and up to 50 items; then ' +
          "one row per project and the agents. scope=mine (default) covers your tasks, your agents' " +
          'tasks and mentions of you; scope=everyone covers the whole workspace.',
      })
      .input(GetDashboardInput)
      .output(Dashboard),
    counts: base
      .route({
        method: 'GET',
        path: '/dashboard/counts',
        tags: ['dashboard'],
        summary: 'Count the dashboard queue',
        description:
          'The totals of the four queue groups for scope=mine and their sum, without items, ' +
          'projects or agents.',
      })
      .output(DashboardCounts),
  },
  home: {
    get: base
      .route({
        method: 'GET',
        path: '/home',
        tags: ['home'],
        summary: 'Get Home',
        description:
          'What needs attention, grouped by why. tab=mine (default): needs your review, merged with ' +
          'open criteria, check again, mentions, blocked, overdue and assigned to you. tab=everyone: ' +
          'needs review, merged with open criteria, blocked, overdue and due this week across the ' +
          'workspace. tab=agents: one card per agent and what agents wait ' +
          'on people for. Each task shows once, in its first group; each group has its total and up ' +
          'to 50 items. Mine and Everyone add the deadlines strip. Filter by project, label name ' +
          'and priority.',
      })
      .input(GetHomeInput)
      .output(Home),
    counts: base
      .route({
        method: 'GET',
        path: '/home/counts',
        tags: ['home'],
        summary: 'Count what needs you',
        description:
          'The Mine counts of needs your review, merged with open criteria, check again, mentions, ' +
          'blocked and overdue, and their sum (the sidebar count), without items.',
      })
      .output(HomeCounts),
  },
  inbox: {
    list: base
      .route({
        method: 'GET',
        path: '/inbox',
        tags: ['inbox'],
        summary: 'List your notifications',
        description:
          "The caller's notifications in the workspace, newest first: mentions, assignments, reviews " +
          'that wait on you, agents finishing work for you, check-again days and due dates. ' +
          'tab=unread (default) or all; cursor and limit (1 to 100, default 50) page through them. ' +
          'Rows with the same groupId fold into one. unread counts every unread notification.',
      })
      .input(ListInboxInput)
      .output(InboxPage),
    count: base
      .route({
        method: 'GET',
        path: '/inbox/count',
        tags: ['inbox'],
        summary: 'Count your unread notifications',
        description:
          'The unread count in the workspace, without items: the sidebar count and the desktop poll.',
      })
      .output(InboxCount),
    read: base
      .route({
        method: 'POST',
        path: '/inbox/read',
        tags: ['inbox'],
        summary: 'Mark notifications read',
        description:
          'Marks 1 to 200 of your notifications read and returns the ids that changed. Ids that are ' +
          "read already, or aren't yours in this workspace, are skipped without an error.",
      })
      .input(MarkNotificationsInput)
      .output(InboxMarkResult),
    unread: base
      .route({
        method: 'POST',
        path: '/inbox/unread',
        tags: ['inbox'],
        summary: 'Mark notifications unread',
        description:
          'Marks 1 to 200 of your notifications unread and returns the ids that changed (Undo after ' +
          "mark all read sends its ids here). Ids that are unread already, or aren't yours in this " +
          'workspace, are skipped without an error.',
      })
      .input(MarkNotificationsInput)
      .output(InboxMarkResult),
    readAll: base
      .route({
        method: 'POST',
        path: '/inbox/read-all',
        tags: ['inbox'],
        summary: 'Mark all notifications read',
        description:
          'Marks every unread notification of yours in the workspace created before `before` (when ' +
          'the page loaded) and returns their ids, so newer ones stay unread and Undo can restore ' +
          'exactly these.',
      })
      .input(MarkAllReadInput)
      .output(InboxMarkResult),
  },
  members: {
    list: base
      .route({
        method: 'GET',
        path: '/members',
        tags: ['members'],
        summary: 'List workspace members',
        description: 'People and agents, with the responsible human of each agent.',
      })
      .output(MemberList),
  },
  usage: {
    listEvents: base
      .route({
        method: 'GET',
        path: '/usage/events',
        tags: ['usage'],
        summary: 'Export usage events',
        description:
          "The workspace's usage events, oldest first: page views, interface events, API calls and " +
          'CLI commands. kind (view, ui, api, cli) takes one value or several; since is included and ' +
          'until is not. cursor and limit (1 to 1,000, default 100) page through them. For owners and ' +
          'admins with a session or a key for all projects, and agents with a key for all projects ' +
          'that act for one. 409 USAGE_OFF when the server does not record usage.',
      })
      .input(ListUsageEventsInput)
      .output(UsageEventPage),
    recordEvents: base
      .route({
        method: 'POST',
        path: '/usage/events',
        successStatus: 204,
        tags: ['usage'],
        summary: 'Record browser events',
        description:
          'The web app sends 1 to 50 page views and interface events here. People signed in with a ' +
          'session only. Refuses names and values outside the fixed list. Stores nothing when the ' +
          'server does not record usage.',
      })
      .input(RecordUsageEventsInput)
      .output(z.void()),
    recordCli: base
      .route({
        method: 'POST',
        path: '/usage/cli',
        successStatus: 204,
        tags: ['usage'],
        summary: 'Record CLI commands',
        description:
          'The zamu CLI sends 1 to 100 command reports here: command path, flag names without values, ' +
          'exit code and duration. API keys only. Stores nothing when the server does not record usage.',
      })
      .input(RecordCliReportsInput)
      .output(z.void()),
    lifecycle: base
      .route({
        method: 'GET',
        path: '/usage/lifecycle',
        tags: ['usage'],
        summary: 'Report how long tasks stay in each status',
        description:
          'Per task: each status interval with who made the move, the time per status, the review ' +
          'wait, how often it was sent back and whether it is stuck. Computed from history, so it ' +
          'answers whether or not the server records usage. project takes a key, milestone a name or ' +
          'an id; the window is the last 90 days unless since says otherwise. limit is 1 to 200. ' +
          'For the same readers as GET /usage/events.',
      })
      .input(GetTaskLifecycleInput)
      .output(TaskLifecyclePage),
    summary: base
      .route({
        method: 'GET',
        path: '/usage/summary',
        tags: ['usage'],
        summary: 'Summarise usage',
        description:
          'One report over a window (the last 30 days by default): screens, interface events, ' +
          'procedures, refusals, CLI commands, repeated reads, and the time per status of each ' +
          'project. For the same readers as GET /usage/events. 409 USAGE_OFF when the server does ' +
          'not record usage.',
      })
      .input(GetUsageSummaryInput)
      .output(UsageSummary),
  },
});

export type Contract = typeof contract;
/** Inputs as callers send them (before defaults), e.g. `ContractInputs['tasks']['list']`. */
export type ContractInputs = InferContractRouterInputs<Contract>;
/** Outputs as clients receive them, e.g. `ContractOutputs['tasks']['get']`. */
export type ContractOutputs = InferContractRouterOutputs<Contract>;
