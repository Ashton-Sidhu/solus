import * as schemas from './schemas'
import * as queries from './queries'
import { sessionTurnDiffSchema } from '../session-repositories'
import type { ApiOperation } from '../openapi-document'

export const solusApiOperations = {
  getOpenApiDocument: {
    method: 'get', path: '/openapi.json', tag: 'Meta', summary: 'Get the OpenAPI document of this API',
    responseType: 'application/json', status: 200, security: [],
  },

  listWorks: {
    method: 'get', path: '/works', tag: 'Works', summary: 'List works, newest first', scope: 'works:read',
    query: queries.workspaceWorkQuerySchema, response: schemas.workspaceWorkPageSchema, status: 200,
  },
  searchWorks: {
    method: 'get', path: '/works/search', tag: 'Works', summary: 'Search works by their title and content, best match first', scope: 'works:read',
    query: queries.workspaceWorkSearchQuerySchema, response: schemas.workspaceWorkSearchPageSchema, status: 200,
  },
  createWork: {
    method: 'post', path: '/works', tag: 'Works', summary: 'Create a work', scope: 'works:write',
    body: schemas.workspaceCreateWorkSchema, response: schemas.workspaceWorkSchema, status: 201, idempotencyKey: 'required', entityTag: true, location: true,
  },
  getWork: {
    method: 'get', path: '/works/:workId', tag: 'Works', summary: 'Get a work with its content', scope: 'works:read',
    response: schemas.workspaceWorkSchema, status: 200, ifNoneMatch: true,
  },
  updateWork: {
    method: 'patch', path: '/works/:workId', tag: 'Works', summary: 'Change the title or the content of a work', scope: 'works:write',
    body: schemas.workspaceUpdateWorkSchema, response: schemas.workspaceWorkSchema, status: 200, ifMatch: 'required', entityTag: true,
  },
  deleteWork: {
    method: 'delete', path: '/works/:workId', tag: 'Works', summary: 'Delete a work', scope: 'works:write',
    status: 204, ifMatch: 'required',
  },
  requestWorkReview: {
    method: 'post', path: '/works/:workId/review-requests', tag: 'Works', summary: 'Ask members of the organization to review a work', scope: 'works:write',
    description: 'A reviewer who cannot open the work becomes a commenter of it.',
    body: schemas.workspaceRequestWorkReviewSchema, response: schemas.workspaceWorkReviewSchema, status: 201, idempotencyKey: 'required', errors: [412],
  },

  listSessions: {
    method: 'get', path: '/sessions', tag: 'Sessions', summary: 'List sessions, newest first', scope: 'sessions:read',
    query: queries.workspaceSessionQuerySchema, response: schemas.workspaceSessionPageSchema, status: 200, ifNoneMatch: true,
  },
  searchSessions: {
    method: 'get', path: '/sessions/search', tag: 'Sessions', summary: 'Search sessions by their names and messages, best match first', scope: 'sessions:read',
    query: queries.workspaceSessionSearchQuerySchema, response: schemas.workspaceSessionSearchPageSchema, status: 200,
  },
  getSession: {
    method: 'get', path: '/sessions/:sessionId', tag: 'Sessions', summary: 'Get a session', scope: 'sessions:read',
    query: queries.workspaceSessionGetQuerySchema, response: schemas.workspaceSessionSchema, status: 200,
  },
  changeSessionList: {
    method: 'post', path: '/sessions/list-actions', tag: 'Sessions', summary: 'Apply a list action to selected sessions', scope: 'sessions:write',
    description: 'Requires sessions:read and sessions:write. Complete includes descendants. Other actions affect only selected sessions.',
    body: schemas.workspaceSessionListActionSchema, response: schemas.workspaceSessionListResultSchema, status: 200,
  },
  completeSessionTree: {
    method: 'post', path: '/sessions/:sessionId/complete', tag: 'Sessions', summary: 'Complete a session and its children in the caller’s list', scope: 'sessions:write',
    description: 'Requires sessions:read and sessions:write. A request can cover up to 1,000 sessions. If the response lists remote children, the server made no changes. Complete those trees first, then repeat with their ids.',
    body: schemas.workspaceCompleteSessionTreeSchema, response: schemas.workspaceSessionCompletionSchema, status: 200,
  },
  updateSession: {
    method: 'patch', path: '/sessions/:sessionId', tag: 'Sessions', summary: 'Change the state of a session, or move it to the organization', scope: 'sessions:write',
    body: schemas.workspaceUpdateSessionSchema, response: schemas.workspaceSessionSchema, status: 200, errors: [409],
  },
  listSessionMessages: {
    method: 'get', path: '/sessions/:sessionId/messages', tag: 'Sessions', summary: 'List the text messages of a session, oldest first', scope: 'sessions:read',
    query: queries.workspacePageQuerySchema, response: schemas.workspaceTranscriptPageSchema, status: 200,
  },
  getSessionTurnDiff: {
    method: 'get', path: '/sessions/:sessionId/turns/:turnIndex/diff', tag: 'Sessions', summary: 'Get the file changes of one turn', scope: 'sessions:read',
    response: sessionTurnDiffSchema, status: 200,
  },
  listSessionLinks: {
    method: 'get', path: '/sessions/:sessionId/links', tag: 'Links', summary: 'List the links of a session', scope: 'sessions:read',
    query: queries.workspacePageQuerySchema, response: schemas.workspaceSessionLinkPageSchema, status: 200,
  },

  createLink: {
    method: 'post', path: '/links', tag: 'Links', summary: 'Link an issue or a session to an item',
    description: 'You can send the same request again: the same two ends always give the same link. The scope is `issues:write` for a link from an issue, and `sessions:write` for a link from a session.',
    body: schemas.workspaceCreateLinkSchema, response: schemas.workspaceLinkSchema, status: 201, location: true, errors: [404],
  },
  deleteLink: {
    method: 'delete', path: '/links/:linkId', tag: 'Links', summary: 'Delete a link', description: 'The two items stay.', status: 204,
  },

  admitSession: {
    method: 'put', path: '/session-admissions/:sessionId', tag: 'Session admissions', summary: 'Let a host run a new session of the organization', scope: 'sessions:admit',
    description: 'Only a host that acts for a person uses this operation. You can send the same request again.',
    body: schemas.workspaceAdmitSessionSchema, response: schemas.workspaceSessionAdmissionSchema, status: 200, errors: [409],
  },
  admitSessionTurn: {
    method: 'post', path: '/session-admissions/:sessionId/turns', tag: 'Session admissions', summary: 'Report that a person sent a prompt to a session', scope: 'sessions:admit',
    description: 'Only a host that acts for a person uses this operation. The session becomes active again. You can send the same request again.',
    status: 204,
  },

  listMyNotifications: {
    method: 'get', path: '/me/notifications', tag: 'Notifications', summary: 'List the notifications of the caller, newest event first',
    description: 'A notification of a session or a work is in the list only when the caller can open the record and the credential has `sessions:read` or `works:read`.',
    query: queries.workspaceNotificationQuerySchema, response: schemas.workspaceNotificationPageSchema, status: 200,
  },
  countMyNotifications: {
    method: 'get', path: '/me/notifications/count', tag: 'Notifications', summary: 'Count the open notifications of the caller',
    description: 'The same notifications count as in the list.',
    response: schemas.workspaceNotificationCountSchema, status: 200,
  },
  getMyNotification: {
    method: 'get', path: '/me/notifications/:notificationId', tag: 'Notifications', summary: 'Get a notification with its events',
    response: schemas.workspaceNotificationDetailSchema, status: 200,
  },
  updateMyNotification: {
    method: 'patch', path: '/me/notifications/:notificationId', tag: 'Notifications', summary: 'Mark a notification as read or done, or remove the mark',
    description: 'The change is for the notification and all its events up to the one that the id names. You can send the same request again.',
    body: schemas.workspaceUpdateNotificationSchema, response: schemas.workspaceNotificationSchema, status: 200,
  },
  runMyNotificationAction: {
    method: 'post', path: '/me/notifications/:notificationId/actions', tag: 'Notifications', summary: 'Run an action of a notification from an app',
    description: 'The id in the path is the id of the event that has the action. The operation of the app is complete when this answers. An action that is gone, or an event that is resolved, answers 409. The Solus API of an organization has no apps, so it always answers 409.',
    body: schemas.workspaceRunNotificationActionSchema, response: schemas.workspaceNotificationSchema, status: 200, errors: [409],
  },

  listInsights: {
    method: 'get', path: '/insights', tag: 'Insights', summary: 'List the measurements of agent turns, newest first', scope: 'insights:read',
    query: queries.workspaceInsightQuerySchema, response: schemas.workspaceInsightPageSchema, status: 200, errors: [501],
  },
  getInsight: {
    method: 'get', path: '/insights/:insightId', tag: 'Insights', summary: 'Get the measurements of one agent turn with all its steps', scope: 'insights:read',
    response: schemas.workspaceInsightDetailSchema, status: 200, errors: [501],
  },
} as const satisfies Record<string, ApiOperation & { scope?: schemas.SolusApiScope }>
export type SolusApiOperation = keyof typeof solusApiOperations
