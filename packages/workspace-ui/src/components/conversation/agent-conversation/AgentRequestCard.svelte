<script lang="ts">
  import type { AgentConversationRef } from "@solus/contracts/types";
  import { planKey } from "@solus/contracts/types";
  import type { ExchangeRequest } from "@solus/contracts/session-exchange";
  import { visibleQuestions } from "../../../contexts/workspace/question-submissions";
  import { getWorkspaceContext } from "../../../contexts";
  import PlanMessageItem from "../../plan/PlanMessageItem.svelte";
  import PermissionCard from "../PermissionCard.svelte";
  import QuestionCard from "../QuestionCard.svelte";
  import SecretRequestCard from "../SecretRequestCard.svelte";
  import AddMachineCard from "../AddMachineCard.svelte";
  import HostProvidersCard from "../HostProvidersCard.svelte";
  import ContinueHostCard from "../ContinueHostCard.svelte";
  import ProductFeedbackCard from "../ProductFeedbackCard.svelte";
  import CloudMachineCard from "../CloudMachineCard.svelte";
  import AgentPlanDecision from "./AgentPlanDecision.svelte";
  import { toasts } from "../../../lib/toasts";

  interface Props {
    ref: AgentConversationRef;
    request: ExchangeRequest;
    tabId: string;
  }
  let { ref, request, tabId }: Props = $props();

  const session = getWorkspaceContext();
  const api = $derived(session.apiFor(tabId));
  const ctx = $derived(session.ctxFor(tabId));
  const sess = $derived(session.sessionFor(tabId));
  const shortcuts = $derived(
    !sess || (!visibleQuestions(sess).length && !sess.permissionQueue.length),
  );

  function answerRefused(error: unknown): false {
    toasts.error("This request is no longer open", { description: error instanceof Error ? error.message : String(error) });
    return false;
  }
</script>

{#if request.kind === "question" && request.question.kind === "secret"}
  {#key request.question.questionId}
    <SecretRequestCard
      {tabId}
      request={request.question}
      answer={(questionId, values) => api.secretRequestAnswer(ref.sessionId, questionId, values).catch(answerRefused)}
    />
  {/key}
{:else if request.kind === "question" && request.question.kind === "host-link"}
  {#key request.question.questionId}
    <AddMachineCard
      {tabId}
      request={request.question}
      answer={(questionId, answers) => api.respondQuestion(ctx, ref.sessionId, questionId, answers).catch(answerRefused)}
    />
  {/key}
{:else if request.kind === "question" && request.question.kind === "host-providers" && request.question.hostProviders}
  {#key request.question.questionId}
    <HostProvidersCard
      {tabId}
      request={request.question}
      ask={request.question.hostProviders}
      answer={(questionId, answers) => api.respondQuestion(ctx, ref.sessionId, questionId, answers).catch(answerRefused)}
    />
  {/key}
{:else if request.kind === "question" && request.question.kind === "continue-host" && request.question.continueHost}
  {#key request.question.questionId}
    <ContinueHostCard
      {tabId}
      request={request.question}
      ask={request.question.continueHost}
      answer={(questionId, answers) => api.respondQuestion(ctx, ref.sessionId, questionId, answers).catch(answerRefused)}
    />
  {/key}
{:else if request.kind === "question" && request.question.kind === "product-feedback" && request.question.productFeedback}
  {#key request.question.questionId}
    <ProductFeedbackCard
      {tabId}
      request={request.question}
      ask={request.question.productFeedback}
      answer={(questionId, answers) => api.respondQuestion(ctx, ref.sessionId, questionId, answers).catch(answerRefused)}
    />
  {/key}
{:else if request.kind === "question" && request.question.kind === "cloud-machine" && request.question.cloudMachine}
  {#key request.question.questionId}
    <CloudMachineCard
      {tabId}
      request={request.question}
      ask={request.question.cloudMachine}
      answer={(questionId, answers) => api.respondQuestion(ctx, ref.sessionId, questionId, answers).catch(answerRefused)}
    />
  {/key}
{:else if request.kind === "question"}
  <QuestionCard
    {tabId}
    request={request.question}
    provider={ref.provider}
    {shortcuts}
    respond={(questionId, answers) => api.respondQuestion(ctx, ref.sessionId, questionId, answers).catch(answerRefused)}
  />
{:else if request.kind === "permission"}
  <PermissionCard
    {tabId}
    permission={request.permission}
    provider={ref.provider}
    cwd={ref.cwd}
    {shortcuts}
    respond={(questionId, optionId) => void api.respondPermission(ctx, ref.sessionId, questionId, optionId).catch(answerRefused)}
  />
{:else}
  <div class="flex flex-col gap-2" data-testid="agent-plan-request">
    <PlanMessageItem
      ref={{
        kind: "plan",
        id: request.plan.planToolUseId ? planKey(ref.sessionId, request.plan.planToolUseId) : undefined,
        title: request.plan.title,
        content: request.plan.content,
        status: "pending",
      }}
    />
    <AgentPlanDecision {tabId} targetSessionId={ref.sessionId} />
  </div>
{/if}
