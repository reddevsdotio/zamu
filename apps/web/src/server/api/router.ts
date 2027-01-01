// /api/v1 procedures. Each one hands the parsed input and the actor to a core service and returns
// its result; the rules live in @zamu/core. M7: archiving, pull requests and repository settings.
// M8: the milestone plan, waves and gate results. M9: the Inbox (notifications and their read state),
// and the notification switches on /me. M11: usage analytics, what clients send and what readers get.
// M12: the project ranking.
import { parseUsageClientHeader, USAGE_CLIENT_HEADER } from '@zamu/contracts';
import {
  archivePreview,
  archiveTasks,
  bulkUpdateTasks,
  createComment,
  createCycle,
  createLabel,
  createMilestone,
  createProject,
  createTask,
  createTasks,
  createWave,
  deleteComment,
  deleteLabel,
  deleteMilestone,
  deleteProject,
  deleteWave,
  endCycle,
  exportBacklog,
  getBacklogStatus,
  getCycle,
  getDashboard,
  getDashboardCounts,
  getHome,
  getHomeCounts,
  getMe,
  getMilestone,
  getMilestonePlan,
  getProject,
  getProjectRanking,
  getRepositorySettings,
  getTask,
  inboxCount,
  linkPullRequest,
  listComments,
  listCycles,
  listInbox,
  listLabels,
  listMembers,
  listMilestones,
  listProjects,
  listTaskActivity,
  listTasks,
  listTaskTimeline,
  listUsageEvents,
  markAllRead,
  markRead,
  markUnread,
  newRepositoryWebhookSecret,
  putTasksInWave,
  recordBrowserEvents,
  recordCliReports,
  recordGateResult,
  requestBacklogRefresh,
  restoreTasks,
  setProjectRanking,
  syncRepositoryNow,
  taskLifecycle,
  unlinkPullRequest,
  updateComment,
  updateCycle,
  updateLabel,
  updateMe,
  updateMilestone,
  updateProject,
  updateRepositorySettings,
  updateTask,
  updateWave,
  usageSummary,
} from '@zamu/core';
import { PAGE_ROUTES } from '../usage-routes';
import { api } from './base';

export const router = api.router({
  me: {
    get: api.me.get.handler(({ context }) => getMe(context.core, context.actor)),
    update: api.me.update.handler(({ context, input }) => updateMe(context.core, context.actor, input)),
  },
  projects: {
    list: api.projects.list.handler(({ context }) => listProjects(context.core, context.actor)),
    get: api.projects.get.handler(({ context, input }) => getProject(context.core, context.actor, input)),
    getRanking: api.projects.getRanking.handler(({ context }) =>
      getProjectRanking(context.core, context.actor),
    ),
    setRanking: api.projects.setRanking.handler(({ context, input }) =>
      setProjectRanking(context.core, context.actor, input),
    ),
    create: api.projects.create.handler(({ context, input }) =>
      createProject(context.core, context.actor, input),
    ),
    update: api.projects.update.handler(({ context, input }) =>
      updateProject(context.core, context.actor, input),
    ),
    archivePreview: api.projects.archivePreview.handler(({ context, input }) =>
      archivePreview(context.core, context.actor, input),
    ),
    delete: api.projects.delete.handler(({ context, input }) =>
      deleteProject(context.core, context.actor, input),
    ),
  },
  tasks: {
    list: api.tasks.list.handler(({ context, input }) => listTasks(context.core, context.actor, input)),
    get: api.tasks.get.handler(({ context, input }) => getTask(context.core, context.actor, input)),
    create: api.tasks.create.handler(({ context, input }) => createTask(context.core, context.actor, input)),
    update: api.tasks.update.handler(({ context, input }) => updateTask(context.core, context.actor, input)),
    createBatch: api.tasks.createBatch.handler(({ context, input }) =>
      createTasks(context.core, context.actor, input),
    ),
    bulkUpdate: api.tasks.bulkUpdate.handler(({ context, input }) =>
      bulkUpdateTasks(context.core, context.actor, input),
    ),
    archive: api.tasks.archive.handler(({ context, input }) =>
      archiveTasks(context.core, context.actor, input),
    ),
    restore: api.tasks.restore.handler(({ context, input }) =>
      restoreTasks(context.core, context.actor, input),
    ),
    activity: api.tasks.activity.handler(({ context, input }) =>
      listTaskActivity(context.core, context.actor, input),
    ),
    timeline: api.tasks.timeline.handler(({ context, input }) =>
      listTaskTimeline(context.core, context.actor, input),
    ),
  },
  pullRequests: {
    link: api.pullRequests.link.handler(({ context, input }) =>
      linkPullRequest(context.core, context.actor, input),
    ),
    unlink: api.pullRequests.unlink.handler(async ({ context, input }) => {
      await unlinkPullRequest(context.core, context.actor, input);
    }),
  },
  comments: {
    list: api.comments.list.handler(({ context, input }) => listComments(context.core, context.actor, input)),
    create: api.comments.create.handler(({ context, input }) =>
      createComment(context.core, context.actor, input),
    ),
    update: api.comments.update.handler(({ context, input }) =>
      updateComment(context.core, context.actor, input),
    ),
    delete: api.comments.delete.handler(({ context, input }) =>
      deleteComment(context.core, context.actor, input),
    ),
  },
  milestones: {
    list: api.milestones.list.handler(({ context, input }) =>
      listMilestones(context.core, context.actor, input),
    ),
    create: api.milestones.create.handler(({ context, input }) =>
      createMilestone(context.core, context.actor, input),
    ),
    get: api.milestones.get.handler(({ context, input }) => getMilestone(context.core, context.actor, input)),
    plan: api.milestones.plan.handler(({ context, input }) =>
      getMilestonePlan(context.core, context.actor, input),
    ),
    update: api.milestones.update.handler(({ context, input }) =>
      updateMilestone(context.core, context.actor, input),
    ),
    delete: api.milestones.delete.handler(({ context, input }) =>
      deleteMilestone(context.core, context.actor, input),
    ),
  },
  waves: {
    create: api.waves.create.handler(({ context, input }) => createWave(context.core, context.actor, input)),
    update: api.waves.update.handler(({ context, input }) => updateWave(context.core, context.actor, input)),
    delete: api.waves.delete.handler(async ({ context, input }) => {
      await deleteWave(context.core, context.actor, input);
    }),
    putTasks: api.waves.putTasks.handler(({ context, input }) =>
      putTasksInWave(context.core, context.actor, input),
    ),
    recordGate: api.waves.recordGate.handler(({ context, input }) =>
      recordGateResult(context.core, context.actor, input),
    ),
  },
  cycles: {
    list: api.cycles.list.handler(({ context, input }) => listCycles(context.core, context.actor, input)),
    create: api.cycles.create.handler(({ context, input }) =>
      createCycle(context.core, context.actor, input),
    ),
    get: api.cycles.get.handler(({ context, input }) => getCycle(context.core, context.actor, input)),
    update: api.cycles.update.handler(({ context, input }) =>
      updateCycle(context.core, context.actor, input),
    ),
    end: api.cycles.end.handler(({ context, input }) => endCycle(context.core, context.actor, input)),
  },
  labels: {
    list: api.labels.list.handler(({ context, input }) => listLabels(context.core, context.actor, input)),
    create: api.labels.create.handler(({ context, input }) =>
      createLabel(context.core, context.actor, input),
    ),
    update: api.labels.update.handler(({ context, input }) =>
      updateLabel(context.core, context.actor, input),
    ),
    delete: api.labels.delete.handler(async ({ context, input }) => {
      await deleteLabel(context.core, context.actor, input);
    }),
  },
  backlog: {
    status: api.backlog.status.handler(({ context, input }) =>
      getBacklogStatus(context.core, context.actor, input),
    ),
    refresh: api.backlog.refresh.handler(({ context, input }) =>
      requestBacklogRefresh(context.core, context.actor, input),
    ),
    export: api.backlog.export.handler(({ context, input }) =>
      exportBacklog(context.core, context.actor, input),
    ),
  },
  repository: {
    get: api.repository.get.handler(({ context, input }) =>
      getRepositorySettings(context.core, context.actor, input),
    ),
    update: api.repository.update.handler(({ context, input }) =>
      updateRepositorySettings(context.core, context.actor, input),
    ),
    newWebhookSecret: api.repository.newWebhookSecret.handler(({ context, input }) =>
      newRepositoryWebhookSecret(context.core, context.actor, input),
    ),
    sync: api.repository.sync.handler(async ({ context, input }) => {
      await syncRepositoryNow(context.core, context.actor, input);
    }),
  },
  dashboard: {
    get: api.dashboard.get.handler(({ context, input }) => getDashboard(context.core, context.actor, input)),
    counts: api.dashboard.counts.handler(({ context }) => getDashboardCounts(context.core, context.actor)),
  },
  home: {
    get: api.home.get.handler(({ context, input }) => getHome(context.core, context.actor, input)),
    counts: api.home.counts.handler(({ context }) => getHomeCounts(context.core, context.actor)),
  },
  inbox: {
    list: api.inbox.list.handler(({ context, input }) => listInbox(context.core, context.actor, input)),
    count: api.inbox.count.handler(({ context }) => inboxCount(context.core, context.actor)),
    read: api.inbox.read.handler(({ context, input }) => markRead(context.core, context.actor, input)),
    unread: api.inbox.unread.handler(({ context, input }) => markUnread(context.core, context.actor, input)),
    readAll: api.inbox.readAll.handler(({ context, input }) =>
      markAllRead(context.core, context.actor, input),
    ),
  },
  members: {
    list: api.members.list.handler(({ context }) => listMembers(context.core, context.actor)),
  },
  usage: {
    listEvents: api.usage.listEvents.handler(({ context, input }) =>
      listUsageEvents(context.core, context.actor, input),
    ),
    recordEvents: api.usage.recordEvents.handler(({ context, input }) =>
      recordBrowserEvents(context.core, context.actor, input, {
        routes: PAGE_ROUTES,
        ...parseUsageClientHeader(context.headers.get(USAGE_CLIENT_HEADER)),
      }),
    ),
    recordCli: api.usage.recordCli.handler(({ context, input }) =>
      recordCliReports(context.core, context.actor, input),
    ),
    lifecycle: api.usage.lifecycle.handler(({ context, input }) =>
      taskLifecycle(context.core, context.actor, input),
    ),
    summary: api.usage.summary.handler(({ context, input }) =>
      usageSummary(context.core, context.actor, input, { routes: PAGE_ROUTES }),
    ),
  },
});

export type ApiRouter = typeof router;
