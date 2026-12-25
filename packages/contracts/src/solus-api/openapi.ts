import { apiOpenApiDocument, type OpenApiDocument } from '../openapi-document'
import { problemCodeSchema, problemFieldErrorSchema, problemSchema } from '../problem'
import { sessionTurnDiffSchema } from '../session-repositories'
import { hostRunPageSchema, hostRunRequestSchema, hostRunSchema, runIdSchema } from '../service-runs'
import { resourceRoleSchema } from '../sharing'
import { agentIdSchema } from '../types'
import { appActionInputValueSchema, notificationFactsSchema, notificationKindSchema, notificationSubjectSchema, notificationViewSchema } from '../notifications'
import { solusApiOperations } from './operations'
import { pageCursorSchema, pageLimitSchema, workspaceSessionIncludeSchema } from './queries'
import { SOLUS_API_ORGANIZATION_HEADER } from './request'
import * as schemas from './schemas'

const components = {
  AccessRole: resourceRoleSchema,
  AdmitSession: schemas.workspaceAdmitSessionSchema,
  AgentProvider: agentIdSchema,
  AppActionInputValue: appActionInputValueSchema,
  Attribution: schemas.workspaceAttributionSchema,
  CreateLink: schemas.workspaceCreateLinkSchema,
  CreateWork: schemas.workspaceCreateWorkSchema,
  Id: schemas.workspaceIdSchema,
  Insight: schemas.workspaceInsightSchema,
  InsightAttributes: schemas.workspaceInsightAttributesSchema,
  InsightDetail: schemas.workspaceInsightDetailSchema,
  InsightEvent: schemas.workspaceInsightEventSchema,
  InsightPage: schemas.workspaceInsightPageSchema,
  InsightSpan: schemas.workspaceInsightSpanSchema,
  IssueCategory: schemas.workspaceIssueCategorySchema,
  IssueProvider: schemas.workspaceIssueProviderSchema,
  IssueRole: schemas.workspaceIssueRoleSchema,
  Link: schemas.workspaceLinkSchema,
  LinkSource: schemas.workspaceLinkSourceSchema,
  LinkTarget: schemas.workspaceLinkTargetSchema,
  MessagePage: schemas.workspaceTranscriptPageSchema,
  MessagePart: schemas.workspaceTranscriptPartSchema,
  Notification: schemas.workspaceNotificationSchema,
  NotificationCount: schemas.workspaceNotificationCountSchema,
  NotificationDetail: schemas.workspaceNotificationDetailSchema,
  NotificationEvent: schemas.workspaceNotificationEventSchema,
  NotificationFacts: notificationFactsSchema,
  NotificationKind: notificationKindSchema,
  NotificationPage: schemas.workspaceNotificationPageSchema,
  NotificationSubject: notificationSubjectSchema,
  NotificationView: notificationViewSchema,
  Problem: problemSchema.extend({ code: schemas.solusApiErrorCodeSchema.meta({ description: problemCodeSchema.description }) })
    .meta({ description: problemSchema.description }),
  ProblemFieldError: problemFieldErrorSchema,
  PullRequestIdentity: schemas.workspacePullRequestIdentitySchema,
  RecordHome: schemas.workspaceRecordHomeSchema,
  RequestWorkReview: schemas.workspaceRequestWorkReviewSchema,
  Run: hostRunSchema,
  RunNotificationAction: schemas.workspaceRunNotificationActionSchema,
  RunPage: hostRunPageSchema,
  Session: schemas.workspaceSessionSchema,
  SessionAdmission: schemas.workspaceSessionAdmissionSchema,
  SessionCompletion: schemas.workspaceSessionCompletionSchema,
  SessionExecution: schemas.workspaceSessionExecutionSchema,
  SessionInclude: workspaceSessionIncludeSchema,
  SessionIssue: schemas.workspaceSessionIssueSchema,
  SessionLink: schemas.workspaceSessionLinkSchema,
  SessionLinkPage: schemas.workspaceSessionLinkPageSchema,
  SessionListAction: schemas.workspaceSessionListActionSchema,
  SessionListResult: schemas.workspaceSessionListResultSchema,
  SessionPage: schemas.workspaceSessionPageSchema,
  SessionPullRequest: schemas.workspaceSessionPullRequestSchema,
  SessionReference: schemas.workspaceSessionReferenceSchema,
  SessionSearchHit: schemas.workspaceSessionSearchHitSchema,
  SessionSearchMatch: schemas.workspaceSessionSearchMatchSchema,
  SessionSearchPage: schemas.workspaceSessionSearchPageSchema,
  SessionState: schemas.workspaceSessionStateSchema,
  SessionTurnDiff: sessionTurnDiffSchema,
  SessionView: schemas.workspaceSessionViewSchema,
  StartRun: hostRunRequestSchema,
  UpdateNotification: schemas.workspaceUpdateNotificationSchema,
  UpdateSession: schemas.workspaceUpdateSessionSchema,
  UpdateWork: schemas.workspaceUpdateWorkSchema,
  User: schemas.workspaceUserSchema,
  Work: schemas.workspaceWorkSchema,
  WorkPage: schemas.workspaceWorkPageSchema,
  WorkReview: schemas.workspaceWorkReviewSchema,
  WorkSearchHit: schemas.workspaceWorkSearchHitSchema,
  WorkSearchPage: schemas.workspaceWorkSearchPageSchema,
  WorkShare: schemas.workspaceWorkShareSchema,
  WorkSummary: schemas.workspaceWorkSummarySchema,
  WorkType: schemas.workspaceWorkTypeSchema,
}

export function solusApiOpenApi(): OpenApiDocument {
  return apiOpenApiDocument({
    info: {
      title: 'Solus API', version: '1.0.0',
      description: 'Read and change the works, sessions, links, notifications, runs, and insights of a person or an organization. Solus Cloud serves this API for an organization. A Solus host serves it for its own records.',
    },
    servers: [
      { url: 'https://app.solus.sh', description: 'Solus Cloud' },
      { url: '{hostUrl}', description: 'A Solus host', variables: { hostUrl: { default: 'http://localhost:3000', description: 'The address of the host.' } } },
    ],
    tags: [
      { name: 'Works', description: 'Documents, slide decks, and artifacts.' },
      { name: 'Sessions', description: 'Conversations with an agent.' },
      { name: 'Links', description: 'Links from an issue or a session to works, pull requests, files, and other items.' },
      { name: 'Notifications', description: 'What happened to the sessions, works, issues, pull requests, automations, and apps of the caller.' },
      { name: 'Insights', description: 'Measurements of agent turns. Only the Solus API of an organization has them.' },
      { name: 'Runs', description: 'Agent work that a program starts on a host and reads until it ends. Only a host has them.' },
      { name: 'Session admissions', description: 'What a host sends before and while it runs a session of an organization.' },
      { name: 'Meta', description: 'The description of this API.' },
    ],
    pathPrefix: '/v1',
    operations: solusApiOperations,
    components,
    pathParameters: {
      workId: schemas.workspaceIdSchema,
      sessionId: schemas.workspaceIdSchema,
      turnIndex: schemas.workspaceTurnIndexSchema.meta({ description: 'The number of the turn. The first turn is 0.' }),
      linkId: schemas.workspaceLinkIdSchema,
      insightId: schemas.workspaceInsightIdSchema,
      notificationId: schemas.workspaceIdSchema,
      runId: runIdSchema,
    },
    queryParameters: { Limit: pageLimitSchema, Cursor: pageCursorSchema },
    headerParameters: {
      SolusOrganization: {
        name: SOLUS_API_ORGANIZATION_HEADER, required: false, schema: { type: 'string', minLength: 1, maxLength: 256 },
        description: 'The id of the organization that the request works in. Send it when the access token has more than one organization.',
      },
    },
    securitySchemes: {
      oauth: {
        type: 'oauth2',
        description: 'OAuth 2.1 at Solus Cloud with PKCE. Ask for the resource `urn:solus:api`. The access token has the organizations of the person. The role of the person in the organization and the sharing of each record decide what the caller can do.',
        flows: {
          authorizationCode: {
            authorizationUrl: 'https://app.solus.sh/api/auth/oauth2/authorize',
            tokenUrl: 'https://app.solus.sh/api/auth/oauth2/token',
            refreshUrl: 'https://app.solus.sh/api/auth/oauth2/token',
            scopes: { openid: 'Identify the person.', profile: 'Read the name and the picture of the person.', email: 'Read the email address of the person.', offline_access: 'Get a refresh token.' },
          },
        },
      },
      bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'An access token of Solus Cloud for the resource `urn:solus:api`, or the session token of a device that is paired with a host.' },
    },
    defaultSecurity: ['oauth', 'bearer'],
  })
}
