import { grounding } from "../graph/service";
/** Govern deterministic simulated inference with current authorization and distinct human acceptance. */
import { AgentRun, Prisma } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { AppError } from "../../middleware/errors";
import { can } from "../identity/service";
import { config } from "../../config";
import * as r from "./repository";
import * as s from "./schema";
/** Require the exact permission in the application's current scope. */
function authorize(
  a: Actor,
  permission: string,
  app: { id: string; segmentId: string },
  resource = "agents",
) {
  if (!can(a, resource, permission, app.segmentId, app.id))
    throw new AppError(403, "FORBIDDEN", "Current scoped permission required");
}
/** Resolve a visible agent or conceal inaccessible records. */
async function find(tx: r.Transaction, a: Actor, id: string) {
  const row = await r.agent(tx, a, s.id.parse(id));
  if (!row) throw new AppError(404, "NOT_FOUND", "Agent not found");
  return row;
}
/** Read catalog, history, queue or prompts with actual scoped totals. */
export function list(
  a: Actor,
  kind: "agents" | "prompts" | "runs" | "recommendations",
  raw: unknown,
) {
  const q = s.filters.parse(raw);
  return r.transaction(async (tx) => {
    const actor = await r.current(tx, a);
    const result = await r.list(tx, actor, kind, q);
    return {
      ...result,
      items:
        kind === "agents"
          ? await Promise.all(
              result.items.map(async (row) => ({
                ...row,
                metrics: await r.metrics(tx, actor, {
                  agentId: row.id,
                  applicationId:
                    "applicationId" in row
                      ? (row.applicationId as string)
                      : undefined,
                }),
              })),
            )
          : await Promise.all(
              result.items.map(async (row) => {
                if (kind === "runs" && "applicationId" in row)
                  return r.projectHistory(
                    tx,
                    actor,
                    row,
                    row.applicationId as string,
                  );
                if (kind === "recommendations" && "run" in row) {
                  const run = row.run as { applicationId: string };
                  return r.projectHistory(tx, actor, row, run.applicationId);
                }
                return row;
              }),
            ),
      page: q.page,
      pageSize: q.pageSize,
      ...(kind === "agents"
        ? {
            catalog: s.catalog,
            capabilities: s.capabilities,
            metrics: await r.metrics(tx, actor, q),
          }
        : {}),
    };
  });
}
/** Read agent configuration, real metrics and immutable prompt versions. */
export function detail(a: Actor, id: string) {
  return r.transaction(async (tx) => {
    const actor = await r.current(tx, a),
      row = await find(tx, actor, id);
    return {
      ...row,
      metrics: await r.metrics(tx, actor, {
        agentId: row.id,
        applicationId: row.applicationId,
      }),
    };
  });
}
/** Create scoped configuration and its initial immutable prompt atomically. */
export function create(a: Actor, raw: unknown, requestId: string) {
  const input = s.agentCreate.parse(raw);
  return r.transaction(async (tx) => {
    const actor = await r.current(tx, a);
    const app = await r.application(tx, input.applicationId);
    if (!app) throw new AppError(404, "NOT_FOUND", "Application not found");
    authorize(actor, "Configure", app);
    const row = await r.insertAgent(tx, input);
    await r.insertPrompt(tx, {
      agentId: row.id,
      version: 1,
      content: "Analyze recorded scoped facts only. Human review required.",
      reason: "Initial safe template",
      actorId: actor.userId,
    });
    await r.record(
      tx,
      "AgentCreated",
      actor.userId,
      row.id,
      requestId,
      app.id,
      app.segmentId,
    );
    await r.checkSession(tx, actor.sessionId);
    return row;
  });
}
/** Version-fence policy edits; pending work cannot use changed configuration. */
export function patch(a: Actor, id: string, raw: unknown, requestId: string) {
  const { version, ...input } = s.agentPatch.parse(raw);
  return r.transaction(async (tx) => {
    const actor = await r.current(tx, a);
    await r.lockAgent(tx, s.id.parse(id));
    const row = await find(tx, actor, id);
    authorize(actor, "Configure", row.application);
    if (row.version !== version)
      throw new AppError(409, "STALE_VERSION", "Reload agent configuration");
    const result = await r.updateAgent(tx, id, version, input);
    await r.record(
      tx,
      "AgentConfigured",
      actor.userId,
      id,
      requestId,
      row.applicationId,
      row.application.segmentId,
    );
    await r.checkSession(tx, actor.sessionId);
    return result;
  });
}
/** Append a new prompt version; never update historical templates. */
export function createPrompt(a: Actor, raw: unknown, requestId: string) {
  const input = s.promptCreate.parse(raw);
  return r.transaction(async (tx) => {
    const actor = await r.current(tx, a);
    await r.lockAgent(tx, input.agentId);
    const row = await find(tx, actor, input.agentId);
    authorize(actor, "Configure", row.application);
    if (row.version !== input.version)
      throw new AppError(
        409,
        "STALE_VERSION",
        "Reload agent before adding prompt",
      );
    const result = await r.insertPrompt(tx, {
      agentId: row.id,
      version: (row.prompts[0]?.version ?? 0) + 1,
      content: input.content,
      reason: input.reason,
      actorId: actor.userId,
    });
    await r.updateAgent(tx, row.id, row.version, {});
    await r.record(
      tx,
      "PromptVersionCreated",
      actor.userId,
      result.id,
      requestId,
      row.applicationId,
      row.application.segmentId,
    );
    await r.checkSession(tx, actor.sessionId);
    return result;
  });
}
/** Persist a sanitized job snapshot; submission has no authoritative domain effect. */
export function submit(a: Actor, raw: unknown, requestId: string) {
  const input = s.runCreate.parse(raw);
  return r.transaction(async (tx) => {
    const actor = await r.current(tx, a);
    await r.lockAgent(tx, input.agentId);
    const agent = await find(tx, actor, input.agentId);
    authorize(actor, "Execute", agent.application);
    if (agent.applicationId !== input.applicationId)
      throw new AppError(
        422,
        "SCOPE_MISMATCH",
        "Agent and run application must match",
      );
    if (agent.version !== input.version)
      throw new AppError(
        409,
        "STALE_VERSION",
        "Reload agent before initiating",
      );
    if (agent.status === "Disabled" || agent.status === "Learning")
      throw new AppError(
        409,
        "AGENT_UNAVAILABLE",
        "Agent is not enabled for runs",
      );
    const template = input.promptVersionId
      ? agent.prompts.find((x) => x.id === input.promptVersionId)
      : agent.prompts[0];
    if (!template)
      throw new AppError(
        422,
        "INVALID_PROMPT",
        "Prompt must belong to this agent",
      );
    const row = await r.insertRun(tx, {
      agentId: agent.id,
      applicationId: agent.applicationId,
      actorId: actor.userId,
      sessionId: actor.sessionId,
      promptVersionId: template.id,
      agentVersion: agent.version,
      applicationVersion: agent.application.version,
      policyVersion: agent.policyVersion,
      confidenceThreshold: agent.confidenceThreshold,
      capability: input.capability,
      input: input.prompt,
      maxAttempts: config.JOB_MAX_ATTEMPTS,
    });
    await r.record(
      tx,
      "AgentRunQueued",
      actor.userId,
      row.id,
      requestId,
      agent.applicationId,
      agent.application.segmentId,
    );
    await r.checkSession(tx, actor.sessionId);
    return { jobId: row.id, runId: row.id, status: "Queued", simulated: true };
  });
}
/** Read persisted inference, proposal and actual policy critic results. */
export function runDetail(a: Actor, id: string) {
  return r.transaction(async (tx) => {
    const actor = await r.current(tx, a),
      row = await r.run(tx, actor, s.id.parse(id));
    if (!row) throw new AppError(404, "NOT_FOUND", "Run not found");
    return r.projectHistory(tx, actor, row, row.applicationId);
  });
}
/** Normalize inert record text for reproducible matching without evaluating instructions. */
function normalize(text: string) {
  return s
    .mask(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
/** Analyze actual relational evidence with distinct capability rules and retained reason codes.
 * Notes: Confidence is a policy heuristic, never a predicted probability or causal proof.
 */
export function infer(
  capability: string,
  facts: Awaited<ReturnType<typeof r.facts>>,
  e?: Awaited<ReturnType<typeof r.evidence>>,
  query = "",
) {
  const findings: {
    reasonCode: string;
    recordIds: string[];
    description: string;
  }[] = [];
  const add = (reasonCode: string, recordIds: string[], description: string) =>
    findings.push({ reasonCode, recordIds, description: s.mask(description) });
  const tests = e?.tests.filter((t) => t.status !== "Retired") ?? [],
    requirements = e?.requirements ?? [],
    defects =
      e?.defects.filter((d) => !["Closed", "Resolved"].includes(d.status)) ??
      [],
    results = e?.results ?? [],
    releases = e?.releases ?? [],
    deployments = e?.deployments ?? [],
    events = e?.events ?? [];
  const gaps = requirements.filter(
    (req) => !tests.some((t) => t.linkedRequirementId === req.id),
  );
  const failures = results.filter((x) =>
    ["FAILED", "ERROR"].includes(x.status),
  );
  const duplicates = new Map<string, typeof tests>();
  for (const test of tests) {
    const key = [
      normalize(test.name),
      normalize(test.testingType),
      normalize(test.coverageArea),
      test.linkedRequirementId ?? "",
    ].join("|");
    duplicates.set(key, [...(duplicates.get(key) ?? []), test]);
  }
  const duplicateGroups = [...duplicates.values()].filter(
    (group) => group.length > 1,
  );
  const flaky = tests.filter((t) => {
    const rows = results.filter((x) => x.testId === t.id);
    return (
      rows.some((x) => x.flaky) ||
      rows.some((x) =>
        rows.some(
          (y) =>
            x.testVersion === y.testVersion &&
            x.execution.environmentId === y.execution.environmentId &&
            x.execution.buildNumber === y.execution.buildNumber &&
            x.status === "PASSED" &&
            ["FAILED", "ERROR"].includes(y.status),
        ),
      )
    );
  });
  const high = defects.filter((x) =>
    ["Critical", "High", "Blocker"].includes(x.severity),
  );
  const productionAlerts = events.filter(
    (x) => x.status !== "Resolved" || x.validationStatus === "Failed",
  );
  const available = e
    ? !e.denied.length &&
      [
        tests,
        requirements,
        defects,
        results,
        releases,
        deployments,
        events,
      ].some((rows) => rows.length > 0)
    : Object.values(facts).some((x) => x > 0);
  if (e?.denied.length)
    add(
      "SOURCE_PERMISSION_DENIED",
      [],
      "Independent source View denied: " + e.denied.join(", "),
    );
  else if (!available)
    add("NO_EVIDENCE", [], "No scoped source records; no findings fabricated");
  else
    switch (capability) {
      case "Natural Language Search": {
        const tokens = normalize(query)
          .split(" ")
          .filter(
            (t) =>
              t.length > 2 &&
              ![
                "the",
                "for",
                "show",
                "find",
                "with",
                "and",
                "what",
                "are",
              ].includes(t),
          );
        const records = [
          ...tests,
          ...requirements,
          ...defects,
          ...releases,
        ].map((x) => ({
          id: x.id,
          text: x.name + " " + ("description" in x ? x.description : ""),
        }));
        const matches = records
          .map((x) => ({
            ...x,
            score: tokens.filter((t) => normalize(x.text).includes(t)).length,
          }))
          .filter((x) => x.score > 0)
          .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
          .slice(0, 20);
        for (const match of matches)
          add(
            "LEXICAL_MATCH",
            [match.id],
            `${match.score} query token matches: ${match.text.slice(0, 200)}`,
          );
        if (!matches.length)
          add(
            "NO_MATCH",
            [],
            "No normalized query tokens matched scoped names/descriptions",
          );
        break;
      }
      case "Ask EQIP":
        add(
          "SCOPED_ANSWER",
          [...requirements, ...tests, ...defects].map((x) => x.id),
          `${requirements.length} requirements; ${gaps.length} without non-retired linked tests; ${high.length} open high-severity defects; ${failures.length} failed/error results. Question: ${s.mask(query)}`,
        );
        break;
      case "Test Coverage Gap Detection":
        for (const gap of gaps)
          add(
            "REQUIREMENT_WITHOUT_TEST",
            [gap.id],
            `No non-retired test linked to ${gap.name}`,
          );
        break;
      case "Duplicate Test Detection":
        for (const group of duplicateGroups)
          add(
            "NORMALIZED_DUPLICATE",
            group.map((t) => t.id),
            "Same normalized name, type, coverage area and requirement; review before consolidation",
          );
        break;
      case "Flaky Test Detection":
        for (const test of flaky)
          add(
            "CORRELATED_INSTABILITY",
            [
              test.id,
              ...results.filter((x) => x.testId === test.id).map((x) => x.id),
            ],
            "Recorded flaky flag or mixed pass/fail on same version/build/environment; not proof of nondeterminism",
          );
        break;
      case "Release Risk Prediction":
        for (const release of releases) {
          if (
            ["Fail", "Warning", "Unavailable"].includes(
              release.qualityGateStatus,
            )
          )
            add(
              "RELEASE_GATE_UNREADY",
              [release.id],
              `Recorded gate status ${release.qualityGateStatus}; not live recertification`,
            );
          if (high.length)
            add(
              "OPEN_HIGH_DEFECTS",
              [release.id, ...high.map((x) => x.id)],
              "Application high defects; defect source lacks exact release attribution",
            );
        }
        break;
      case "Defect Escape Prediction":
        for (const defect of defects)
          if (!defect.testId || !tests.some((t) => t.id === defect.testId))
            add(
              "DEFECT_WITHOUT_ACTIVE_TEST",
              [defect.id],
              "Open defect has no non-retired linked test; escape risk reason, not probability",
            );
        for (const gap of gaps)
          add(
            "UNCOVERED_REQUIREMENT_ESCAPE_RISK",
            [gap.id],
            "Coverage absence warrants escape review",
          );
        break;
      case "Regression Risk Prediction":
        for (const result of failures)
          add(
            "REGRESSION_FAILURE_SIGNAL",
            [result.testId, result.id],
            `Recorded ${result.status} at test version ${result.testVersion}`,
          );
        for (const test of tests)
          if (
            !results.some(
              (x) =>
                x.testId === test.id &&
                x.testVersion === test.version &&
                x.status === "PASSED",
            )
          )
            add(
              "CURRENT_VERSION_NOT_PASSED",
              [test.id],
              "No persisted pass for current version",
            );
        break;
      case "Root Cause Analysis":
        for (const result of failures)
          if (result.defectId)
            add(
              "LINKED_DEFECT_CORRELATION",
              [result.id, result.defectId, result.testId],
              "Failure and defect explicitly linked; correlated evidence, not established causality",
            );
        for (const event of events)
          if (event.testId || event.executionId)
            add(
              "PRODUCTION_TRACE_CORRELATION",
              [
                event.id,
                ...(event.testId ? [event.testId] : []),
                ...(event.executionId ? [event.executionId] : []),
              ],
              "Recorded production/test/execution association; causal mechanism unproven",
            );
        break;
      case "Executive Summary Generation":
        add(
          "EXECUTIVE_BRIEF",
          [...releases, ...deployments].map((x) => x.id),
          `${releases.length} releases, ${deployments.length} deployments, ${high.length} unresolved high defects, ${productionAlerts.length} production signals. Prioritize ${gaps.length} uncovered requirements and ${failures.length} failed results; no release approval implied.`,
        );
        break;
      case "Recommended Next Actions":
        for (const defect of high)
          add(
            "TRIAGE_HIGH_DEFECT",
            [defect.id],
            "Assign human triage and validate resolution",
          );
        for (const gap of gaps)
          add(
            "DESIGN_COVERAGE",
            [gap.id],
            "Design a reviewed test from acceptance criteria",
          );
        for (const result of failures)
          add(
            "REVIEW_FAILURE",
            [result.id],
            "Inspect stored failure evidence before rerun",
          );
        break;
      case "Test Optimization Recommendations":
        for (const group of duplicateGroups)
          add(
            "REVIEW_REDUNDANT_TESTS",
            group.map((t) => t.id),
            "Compare assertions before consolidating normalized duplicate candidates",
          );
        for (const test of flaky)
          add(
            "STABILIZE_BEFORE_OPTIMIZING",
            [test.id],
            "Review unstable outcomes before removing coverage",
          );
        break;
      case "Automation Candidate Recommendations":
        for (const test of tests)
          if (
            test.automationStatus === "Manual" &&
            test.status === "Active" &&
            !flaky.some((x) => x.id === test.id)
          )
            add(
              "ACTIVE_MANUAL_CANDIDATE",
              [test.id],
              `Consider automation for ${test.name}; feasibility and effort need human assessment`,
            );
        break;
      case "Production Risk Forecasting":
        for (const deployment of deployments)
          if (
            deployment.changeFailure ||
            deployment.rollback ||
            deployment.validationStatus !== "Passed"
          )
            add(
              "DEPLOYMENT_RISK_SIGNAL",
              [deployment.id],
              `Recorded changeFailure=${deployment.changeFailure}, rollback=${deployment.rollback}, validation=${deployment.validationStatus}; no future probability`,
            );
        for (const event of productionAlerts)
          add(
            "PRODUCTION_EVENT_REVIEW",
            [event.id],
            `Stored ${event.kind} ${event.severity}; not live telemetry`,
          );
        break;
      default:
        throw new AppError(422, "INVALID_CAPABILITY", "Unsupported capability");
    }
  if (available && !findings.length)
    add(
      "NO_RULE_FINDING",
      [],
      "No configured capability rule found adverse or actionable evidence; absence is not safety certification",
    );
  return {
    label: "SIMULATED",
    algorithmVersion: 1,
    capability,
    facts,
    findings,
    confidence: available ? 0.8 : 0.4,
    summary:
      `SIMULATED ${capability}: ` +
      findings
        .map((x) => x.description)
        .join("; ")
        .slice(0, 1800),
    limitations: [
      "Graph context is bounded, permission-filtered persisted association evidence; not proof of causality",
      "Demand context unavailable until later slice",
      "Deterministic rules; confidence uncalibrated; correlations are not causality; no browser or live inference",
    ],
  };
}
/** Process one fenced job, rechecking version, session and scope before inference. */
export async function process(job: AgentRun) {
  return r.transaction(async (tx) => {
    await r.fence(tx, job);
    await r.lockAgent(tx, job.agentId);
    if (job.attempts > job.maxAttempts)
      throw new AppError(
        409,
        "ATTEMPTS_EXHAUSTED",
        "Run retry attempts exhausted",
      );
    if (!job.sessionId)
      throw new AppError(
        401,
        "SESSION_EXPIRED",
        "Initiator session unavailable",
      );
    const actor = await r.current(tx, {
      userId: job.actorId,
      sessionId: job.sessionId,
    });
    const agent = await find(tx, actor, job.agentId);
    authorize(actor, "Execute", agent.application);
    if (
      agent.version !== job.agentVersion ||
      agent.policyVersion !== job.policyVersion ||
      agent.application.version !== job.applicationVersion ||
      ["Disabled", "Learning"].includes(agent.status)
    )
      throw new AppError(
        409,
        "STALE_VERSION",
        "Run context changed; initiate again",
      );
    const evidence = await r.evidence(tx, actor, agent.application);
    const facts = evidence.denied.length
      ? {
          tests: 0,
          requirements: 0,
          defects: 0,
          executions: 0,
          releases: 0,
          datasets: 0,
          deployments: 0,
        }
      : await r.facts(tx, job.applicationId);
    const graphContext = await grounding(
      tx,
      actor,
      job.applicationId,
      job.input,
    );
    const byId = new Map(graphContext.nodes.map((node) => [node.id, node]));
    const graphFindings = graphContext.edges.map((edge) => ({
      reasonCode: "VISIBLE_GRAPH_ASSOCIATION",
      nodeIds: [edge.sourceId, edge.targetId],
      edgeIds: [edge.id],
      description: s.mask(
        `SIMULATED: ${byId.get(edge.sourceId)?.kind} ${byId.get(edge.sourceId)?.label} --${edge.kind}--> ${byId.get(edge.targetId)?.kind} ${byId.get(edge.targetId)?.label}; recorded association, not proven causality`,
      ),
    }));
    const inference = infer(job.capability, facts, evidence, job.input);
    const output = {
      ...inference,
      summary:
        inference.summary +
        (graphFindings.length
          ? "\nSIMULATED graph evidence: " +
            graphFindings.map((finding) => finding.description).join("; ")
          : ""),
      graphContext: {
        ...graphContext,
        label: "SIMULATED",
        findings: graphFindings,
        narrative: graphFindings.length
          ? graphFindings.map((finding) => finding.description).join("; ")
          : "SIMULATED: no visible traversed graph relationship evidence; no relationship finding inferred",
      },
    };
    const low = output.confidence < job.confidenceThreshold;
    const missing = output.findings.some((x) =>
      ["NO_EVIDENCE", "SOURCE_PERMISSION_DENIED"].includes(x.reasonCode),
    );
    await r.insertCriticRun(tx, {
      runId: job.id,
      policyVersion: job.policyVersion,
      result: {
        label: "SIMULATED",
        policy: "mandatory-distinct-human-v1",
        engineVersion: 1,
        sourcePermissionCompliant: !evidence.denied.length,
        evidenceAvailable: !missing,
        thresholdPassed: !low,
        blocking: low || missing,
      },
    });
    await r.insertCritic(tx, {
      runId: job.id,
      kind: "HumanReview",
      severity: "Info",
      message:
        "SIMULATED inference requires distinct authorized human review; no prompt instructions executed.",
      blocking: false,
    });
    if (low)
      await r.insertCritic(tx, {
        runId: job.id,
        kind: "Confidence",
        severity: "High",
        message: "Uncalibrated simulated confidence below configured threshold",
        blocking: true,
      });
    if (missing)
      await r.insertCritic(tx, {
        runId: job.id,
        kind: "Evidence",
        severity: "High",
        message: "No recorded source facts; no findings fabricated",
        blocking: true,
      });
    const candidate = evidence.requirements.find(
      (req) =>
        !evidence.tests.some(
          (t) => t.status !== "Retired" && t.linkedRequirementId === req.id,
        ),
    );
    const discovery =
      agent.type === "Autonomous Exploration Test Agent" && !!candidate;
    const draft =
      !!candidate &&
      [
        "Test Case Generation Agent",
        "Autonomous Exploration Test Agent",
      ].includes(agent.type);
    const rec = await r.insertRecommendation(tx, {
      runId: job.id,
      summary: output.summary,
      proposal: {
        action: draft ? "CreateDraftTest" : "AdviceOnly",
        applicationVersion: job.applicationVersion,
        discovery,
        ...(candidate
          ? {
              requirementId: candidate.id,
              requirementVersion: candidate.version,
              name: s
                .mask(`SIMULATED candidate: ${candidate.name}`)
                .slice(0, 100),
              candidateStatus: "Unreviewed",
              method:
                "Deterministic synthetic acceptance-criteria coverage candidate; no browser exploration",
              acceptanceCriteria: s
                .mask(candidate.acceptanceCriteria)
                .slice(0, 1000),
            }
          : {}),
      },
      escalated: low || missing,
    });
    await r.updateRun(tx, job.id, {
      status: "Completed",
      confidence: output.confidence,
      policyCompliant: !evidence.denied.length,
      output: output as unknown as Prisma.InputJsonValue,
      endedAt: new Date(),
      leaseUntil: null,
      workerId: null,
    });
    await r.record(
      tx,
      "AgentRunCompleted",
      actor.userId,
      rec.id,
      job.id,
      job.applicationId,
      agent.application.segmentId,
      low || missing ? "AI Risk Alert" : "Approval Required",
    );
    await r.checkSession(tx, actor.sessionId);
    return rec;
  });
}
/** Retain bounded retry failure without outputs or partial mutations. */
export function fail(job: AgentRun, error: unknown) {
  return r.transaction(async (tx) => {
    await r.fence(tx, job);
    const permanent = error instanceof AppError;
    const retry = !permanent && job.attempts < job.maxAttempts;
    const message = permanent
      ? error.message
      : "Simulation transaction failed; retry eligible";
    await r.updateRun(tx, job.id, {
      status: retry ? "Queued" : "Failed",
      lastError: message,
      leaseUntil: null,
      workerId: null,
      availableAt: new Date(Date.now() + config.JOB_RETRY_MS * job.attempts),
      endedAt: retry ? null : new Date(),
    });
    const app = await r.application(tx, job.applicationId);
    if (!app) throw new AppError(404, "NOT_FOUND", "Application missing");
    await r.record(
      tx,
      retry ? "AgentRunRetryQueued" : "AgentRunFailed",
      job.actorId,
      job.id,
      job.id,
      job.applicationId,
      app.segmentId,
      "AI Risk Alert",
    );
  });
}
/** Claim and process persisted simulation work without a third-party inference call. */
export async function tick(workerId: string) {
  const job = await r.claim(workerId, config.JOB_LEASE_MS);
  if (!job) return false;
  try {
    await process(job);
  } catch (e) {
    if (e instanceof AppError && e.code === "LEASE_LOST") return true;
    await fail(job, e);
  }
  return true;
}
/** Accept or reject exactly once; recheck all human and proposal policy before mutation. */
export function review(a: Actor, id: string, raw: unknown, requestId: string) {
  const input = s.review.parse(raw);
  return r.transaction(async (tx) => {
    const actor = await r.current(tx, a);
    await r.lockRecommendation(tx, s.id.parse(id));
    const rec = await r.recommendation(tx, id);
    if (!rec) throw new AppError(404, "NOT_FOUND", "Recommendation not found");
    const run = await r.run(tx, actor, rec.runId);
    if (!run) throw new AppError(404, "NOT_FOUND", "Recommendation not found");
    authorize(actor, "Approve", run.application);
    if (actor.userId === run.actorId)
      throw new AppError(
        403,
        "SELF_REVIEW",
        "A distinct authorized human must review",
      );
    if (rec.status === "Accepted" || rec.status === "Rejected") {
      if (
        rec.status === input.decision &&
        rec.reviewerId === actor.userId &&
        rec.reviewReason === input.reason
      ) {
        const { run: _run, ...response } = rec;
        return r.projectHistory(tx, actor, response, run.applicationId);
      }
      throw new AppError(
        409,
        "ALREADY_REVIEWED",
        "Recommendation already reviewed",
      );
    }
    if (rec.version !== input.version)
      throw new AppError(
        409,
        "STALE_VERSION",
        "Reload recommendation before review",
      );
    let appliedEntityId: string | null = null;
    if (input.decision === "Accepted") {
      if (!r.sourceVisible(actor, run.application))
        throw new AppError(
          403,
          "SOURCE_FORBIDDEN",
          "Current independent source View grants required for acceptance",
        );
      await r.lockAgent(tx, run.agentId);
      const agent = await find(tx, actor, run.agentId);
      if (
        ["Disabled", "Learning"].includes(agent.status) ||
        agent.version !== run.agentVersion ||
        agent.policyVersion !== run.policyVersion ||
        agent.application.version !== run.applicationVersion
      )
        throw new AppError(
          409,
          "STALE_VERSION",
          "Proposal context changed; initiate again",
        );
      if (
        !run.policyCompliant ||
        run.confidence === null ||
        run.confidence < agent.confidenceThreshold ||
        !run.criticRun ||
        !run.critics.some((x) => x.kind === "HumanReview") ||
        run.critics.some((x) => x.blocking)
      )
        throw new AppError(
          409,
          "CRITIC_BLOCKED",
          "Confidence, evidence or policy critic blocks acceptance; escalate or reject",
        );
      const proposal = rec.proposal as { action: string };
      if (proposal.action === "CreateDraftTest") {
        authorize(actor, "Create", run.application, "repository");
        appliedEntityId = await r.applyDraft(tx, run, actor.userId);
      } else if (proposal.action !== "AdviceOnly")
        throw new AppError(409, "INVALID_PROPOSAL", "Unknown proposal action");
    }
    const result = await r.updateRecommendation(tx, id, input.version, {
      status: input.decision,
      reviewerId: actor.userId,
      reviewReason: input.reason,
      reviewedAt: new Date(),
      appliedEntityId,
      escalated: input.decision === "Escalated" || rec.escalated,
    });
    await r.record(
      tx,
      `AgentRecommendation${input.decision}`,
      actor.userId,
      id,
      requestId,
      run.applicationId,
      run.application.segmentId,
      input.decision === "Escalated" ? "AI Risk Alert" : "AI Review Decision",
    );
    await r.checkSession(tx, actor.sessionId);
    return r.projectHistory(tx, actor, result, run.applicationId);
  });
}
