import { withWorkspaceBudget } from './request-budget'
import type { ShareManager } from '../../sharing/share-manager'
import { WorkApiOperations } from '../works/api-operations'
import { SessionApiOperations } from '../sessions/api-operations'
import { LinkApiOperations } from '../links/api-operations'
import { readInsight, readInsightPage } from '../insights/api-operations'
import { NotificationApiOperations } from '../notifications/api-operations'
import type { AppActionRunner } from '../notifications/run-action'
import type { WorkspaceOperations } from './operations'

export function createWorkspaceOperations(shares: ShareManager, runAppAction?: AppActionRunner): WorkspaceOperations {
  const works = new WorkApiOperations(shares)
  const sessions = new SessionApiOperations(shares)
  const links = new LinkApiOperations(shares)
  const notifications = new NotificationApiOperations(shares, runAppAction)
  return {
    listWorks: withWorkspaceBudget((context, query) => works.list(context, query)),
    searchWorks: withWorkspaceBudget((context, query) => works.search(context, query)),
    requestWorkReview: withWorkspaceBudget((context, workId, input, key) => works.requestReview(context, workId, input, key)),
    getWorkVersion: withWorkspaceBudget((context, workId) => works.version(context, workId)),
    getWork: withWorkspaceBudget((context, workId) => works.get(context, workId)),
    createWork: withWorkspaceBudget((context, input, key) => works.create(context, input, key)),
    updateWork: withWorkspaceBudget((context, workId, input, version) => works.update(context, workId, input, version)),
    deleteWork: withWorkspaceBudget((context, workId, version) => works.delete(context, workId, version)),
    listSessions: withWorkspaceBudget((context, query) => sessions.list(context, query)),
    searchSessions: withWorkspaceBudget((context, query) => sessions.search(context, query)),
    getSession: withWorkspaceBudget((context, sessionId, query) => sessions.get(context, sessionId, query)),
    changeSessionList: withWorkspaceBudget((context, input) => sessions.changeList(context, input)),
    completeSessionTree: withWorkspaceBudget((context, sessionId, input) => sessions.completeTree(context, sessionId, input)),
    updateSession: withWorkspaceBudget((context, sessionId, input) => sessions.update(context, sessionId, input)),
    listSessionMessages: withWorkspaceBudget((context, sessionId, query) => sessions.messages(context, sessionId, query)),
    getSessionTurnDiff: withWorkspaceBudget((context, sessionId, turnIndex) => sessions.turnDiff(context, sessionId, turnIndex)),
    listSessionLinks: withWorkspaceBudget((context, sessionId, query) => sessions.links(context, sessionId, query)),
    createLink: withWorkspaceBudget((context, input) => links.create(context, input)),
    deleteLink: withWorkspaceBudget((context, linkId) => links.delete(context, linkId)),
    admitSession: withWorkspaceBudget((context, sessionId, input) => sessions.admit(context, sessionId, input)),
    admitSessionTurn: withWorkspaceBudget((context, sessionId) => sessions.admitTurn(context, sessionId)),
    listInsights: withWorkspaceBudget((context, query) => readInsightPage(context, query)),
    getInsight: withWorkspaceBudget((context, insightId) => readInsight(context, insightId)),
    listMyNotifications: withWorkspaceBudget((context, query) => notifications.list(context, query)),
    countMyNotifications: withWorkspaceBudget((context) => notifications.count(context)),
    getMyNotification: withWorkspaceBudget((context, notificationId) => notifications.get(context, notificationId)),
    updateMyNotification: withWorkspaceBudget((context, notificationId, input) => notifications.update(context, notificationId, input)),
    runMyNotificationAction: withWorkspaceBudget((context, notificationId, input) => notifications.runAction(context, notificationId, input)),
  }
}
