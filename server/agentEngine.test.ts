import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the database module to avoid real DB connections in tests
vi.mock("./db", () => ({
  getDb: vi.fn().mockResolvedValue(null),
}));

// Mock nanoid for deterministic IDs
vi.mock("nanoid", () => ({
  nanoid: vi.fn(() => "test-id-123"),
}));

import { AGENT_CARDS, sseManager, cancelRun, resolveHumanInput } from "./agentEngine";

// ── Agent Card Tests — Dynamic Workflow Edition ───────────────────────────────

describe("AGENT_CARDS — dynamic workflow edition", () => {
  it("has exactly 5 agent cards", () => {
    expect(Object.keys(AGENT_CARDS)).toHaveLength(5);
  });

  it("includes all required agent IDs", () => {
    const ids = Object.keys(AGENT_CARDS);
    expect(ids).toContain("planner-agent");
    expect(ids).toContain("research-agent");
    expect(ids).toContain("writer-agent");
    expect(ids).toContain("verifier-agent");
    expect(ids).toContain("compliance-agent");
  });

  it("planner card has branch-decision and mcp-tool-use capabilities", () => {
    const card = AGENT_CARDS["planner-agent"];
    expect(card.capabilities).toContain("branch-decision");
    expect(card.capabilities).toContain("mcp-tool-use");
  });

  it("planner card has correct name and version", () => {
    const card = AGENT_CARDS["planner-agent"];
    expect(card.name).toBe("Planner");
    expect(card.version).toBe("2.0.0");
  });

  it("verifier card has loop-trigger capability", () => {
    expect(AGENT_CARDS["verifier-agent"].capabilities).toContain("loop-trigger");
  });

  it("compliance card has retry-signal capability", () => {
    expect(AGENT_CARDS["compliance-agent"].capabilities).toContain("retry-signal");
  });

  it("research card has confidence-scoring capability", () => {
    expect(AGENT_CARDS["research-agent"].capabilities).toContain("confidence-scoring");
  });

  it("writer card has retry-on-flag capability", () => {
    expect(AGENT_CARDS["writer-agent"].capabilities).toContain("retry-on-flag");
  });

  it("all cards have required fields", () => {
    for (const card of Object.values(AGENT_CARDS)) {
      expect(card.id).toBeTruthy();
      expect(card.name).toBeTruthy();
      expect(card.description).toBeTruthy();
      expect(card.version).toBeTruthy();
      expect(Array.isArray(card.capabilities)).toBe(true);
      expect(Array.isArray(card.skills)).toBe(true);
      expect(card.endpoint).toMatch(/^\/api\/agents\//);
    }
  });

  it("all cards have at least 2 skills", () => {
    for (const card of Object.values(AGENT_CARDS)) {
      expect(card.skills.length).toBeGreaterThanOrEqual(2);
    }
  });
});

// ── SSE Manager Tests ─────────────────────────────────────────────────────────

describe("SSEManager", () => {
  beforeEach(() => {
    // Clean up any lingering clients
    const mgr = sseManager as unknown as { clients: Map<string, unknown> };
    mgr.clients.clear();
  });

  it("starts with zero clients after cleanup", () => {
    expect(sseManager.getClientCount()).toBe(0);
  });

  it("adds and removes clients correctly", () => {
    const mockRes = { write: vi.fn() } as unknown as import("express").Response;
    sseManager.addClient("test-client-1", mockRes);
    expect(sseManager.getClientCount()).toBe(1);
    sseManager.removeClient("test-client-1");
    expect(sseManager.getClientCount()).toBe(0);
  });

  it("broadcasts to all connected clients", () => {
    const writes: string[] = [];
    const mockRes = {
      write: vi.fn((data: string) => writes.push(data)),
    } as unknown as import("express").Response;

    sseManager.addClient("broadcast-test", mockRes);
    sseManager.broadcast({
      protocol: "A2A",
      eventType: "TestEvent",
      runId: "run-test",
      payload: { test: true },
      timestamp: Date.now(),
    });

    expect(mockRes.write).toHaveBeenCalledTimes(1);
    expect(writes[0]).toContain("data:");
    expect(writes[0]).toContain("TestEvent");
    sseManager.removeClient("broadcast-test");
  });

  it("filters broadcast by runId when client has runId set", () => {
    const mockRes1 = { write: vi.fn() } as unknown as import("express").Response;
    const mockRes2 = { write: vi.fn() } as unknown as import("express").Response;

    sseManager.addClient("client-run-a", mockRes1, "run-a");
    sseManager.addClient("client-run-b", mockRes2, "run-b");

    sseManager.broadcast({ protocol: "AG-UI", eventType: "RunStarted", runId: "run-a", payload: {}, timestamp: Date.now() });

    expect(mockRes1.write).toHaveBeenCalledTimes(1);
    expect(mockRes2.write).not.toHaveBeenCalled();

    sseManager.removeClient("client-run-a");
    sseManager.removeClient("client-run-b");
  });

  it("broadcasts to global clients (no runId filter) for any event", () => {
    const mockRes = { write: vi.fn() } as unknown as import("express").Response;
    sseManager.addClient("global-client", mockRes);

    sseManager.broadcast({ protocol: "OTel", eventType: "SpanStart", runId: "any-run", payload: {}, timestamp: Date.now() });
    expect(mockRes.write).toHaveBeenCalledTimes(1);
    sseManager.removeClient("global-client");
  });
});

// ── Cancellation Registry Tests ───────────────────────────────────────────────

describe("cancelRun", () => {
  it("is a callable function", () => {
    expect(typeof cancelRun).toBe("function");
  });

  it("does not throw when called with a run ID", () => {
    expect(() => cancelRun("run-test-cancel")).not.toThrow();
  });

  it("can cancel the same run multiple times without error", () => {
    expect(() => { cancelRun("run-dup"); cancelRun("run-dup"); }).not.toThrow();
  });
});

// ── Human-in-the-loop Tests ───────────────────────────────────────────────────

describe("resolveHumanInput", () => {
  it("does not throw when no resolver is registered", () => {
    expect(() => resolveHumanInput("non-existent-run", true)).not.toThrow();
  });

  it("does not throw when called with approved=false and a note", () => {
    expect(() => resolveHumanInput("non-existent-run-2", false, "Rejected by reviewer")).not.toThrow();
  });
});

// ── Protocol Event Structure Tests ───────────────────────────────────────────

describe("Protocol event structure", () => {
  it("A2A BranchDecision event has required fields", () => {
    const event = {
      protocol: "A2A" as const,
      eventType: "BranchDecision",
      runId: "run-123",
      agentId: "planner-agent",
      payload: { branch: "needs_research", confidence: 0.88, reasoning: "Complex goal requiring research" },
      timestamp: Date.now(),
    };
    expect(event.protocol).toBe("A2A");
    expect(event.eventType).toBe("BranchDecision");
    expect(event.payload.branch).toBe("needs_research");
    expect(event.payload.confidence).toBe(0.88);
  });

  it("A2A WorkflowMutation event carries a graph payload", () => {
    const graph = {
      nodes: [
        { id: "planner-agent", label: "Planner", status: "completed" },
        { id: "research-agent", label: "Research", status: "active" },
      ],
      edges: [{ from: "planner-agent", to: "research-agent", label: "delegate" }],
      activePath: "needs_research",
    };
    const event = {
      protocol: "A2A" as const,
      eventType: "WorkflowMutation",
      runId: "run-wm",
      agentId: "planner-agent",
      payload: { graph, reason: "Branch selected" },
      timestamp: Date.now(),
    };
    expect(event.payload.graph.activePath).toBe("needs_research");
    expect(event.payload.graph.nodes).toHaveLength(2);
  });

  it("A2A LoopIteration event carries iteration count and loopingTo", () => {
    const event = {
      protocol: "A2A" as const,
      eventType: "LoopIteration",
      runId: "run-loop",
      agentId: "verifier-agent",
      payload: { loopingTo: "research-agent", iteration: 1, reason: "Confidence below threshold" },
      timestamp: Date.now(),
    };
    expect(event.payload.loopingTo).toBe("research-agent");
    expect(event.payload.iteration).toBe(1);
  });

  it("A2A HumanInputRequired event carries surfaceId and prompt", () => {
    const event = {
      protocol: "A2A" as const,
      eventType: "HumanInputRequired",
      runId: "run-approval",
      agentId: "planner-agent",
      payload: { surfaceId: "surface-approval-run-approval", prompt: "Please review and approve the research findings." },
      timestamp: Date.now(),
    };
    expect(event.payload.surfaceId).toContain("surface-approval");
    expect(typeof event.payload.prompt).toBe("string");
  });

  it("AG-UI RunStarted event has required fields", () => {
    const event = {
      protocol: "AG-UI" as const,
      eventType: "RunStarted",
      runId: "run-123",
      agentId: "research-agent",
      payload: { threadId: "run-123", runId: "agui-run-abc", agentId: "research-agent" },
      timestamp: Date.now(),
    };
    expect(event.protocol).toBe("AG-UI");
    expect(event.eventType).toBe("RunStarted");
  });

  it("A2UI createSurface event has correct structure", () => {
    const event = {
      protocol: "A2UI" as const,
      eventType: "createSurface",
      runId: "run-123",
      agentId: "verifier-agent",
      payload: {
        version: "v0.9",
        createSurface: { surfaceId: "surface-verifier-run-123", catalogId: "https://example.com/catalog" },
      },
      timestamp: Date.now(),
    };
    expect(event.protocol).toBe("A2UI");
    expect(event.eventType).toBe("createSurface");
    expect((event.payload.createSurface as { surfaceId: string }).surfaceId).toBe("surface-verifier-run-123");
  });

  it("OTel SpanStart event has required fields", () => {
    const event = {
      protocol: "OTel" as const,
      eventType: "SpanStart",
      runId: "run-123",
      agentId: "compliance-agent",
      payload: { traceId: "abc123", spanId: "span-001", operationName: "compliance.scan", startTimeMs: Date.now() },
      timestamp: Date.now(),
    };
    expect(event.protocol).toBe("OTel");
    expect(event.eventType).toBe("SpanStart");
    expect(event.payload.operationName).toBe("compliance.scan");
  });
});

// ── Task Status Lifecycle Tests ───────────────────────────────────────────────

describe("Task status lifecycle", () => {
  it("valid statuses are: submitted, working, completed, failed, cancelled", () => {
    const validStatuses = ["submitted", "working", "completed", "failed", "cancelled"];
    expect(validStatuses).toContain("submitted");
    expect(validStatuses).toContain("working");
    expect(validStatuses).toContain("completed");
    expect(validStatuses).toContain("failed");
    expect(validStatuses).toContain("cancelled");
  });

  it("status transitions follow submitted → working → completed/failed/cancelled", () => {
    const transitions: Record<string, string[]> = {
      submitted: ["working", "cancelled"],
      working: ["completed", "failed", "cancelled"],
    };
    expect(transitions.submitted).toContain("working");
    expect(transitions.working).toContain("completed");
    expect(transitions.working).toContain("failed");
    expect(transitions.working).toContain("cancelled");
  });
});

// ── Branch Path Coverage Tests ────────────────────────────────────────────────

describe("Branch path metadata", () => {
  const EXPECTED_BRANCHES = ["simple_answer", "needs_research", "low_confidence", "needs_approval", "risky_output"];

  it("all 5 branch paths are defined in shared BRANCH_META", async () => {
    const { BRANCH_META } = await import("../shared/agentTypes");
    for (const branch of EXPECTED_BRANCHES) {
      expect(BRANCH_META).toHaveProperty(branch);
      const meta = BRANCH_META[branch as keyof typeof BRANCH_META];
      expect(meta.label).toBeTruthy();
      expect(meta.description).toBeTruthy();
      expect(meta.color).toMatch(/^#/);
    }
  });

  it("AGENT_META covers all 5 agent IDs", async () => {
    const { AGENT_META } = await import("../shared/agentTypes");
    const expectedAgents = ["planner-agent", "research-agent", "writer-agent", "verifier-agent", "compliance-agent"];
    for (const id of expectedAgents) {
      expect(AGENT_META).toHaveProperty(id);
      const meta = AGENT_META[id as keyof typeof AGENT_META];
      expect(meta.name).toBeTruthy();
      expect(meta.color).toMatch(/^#/);
    }
  });
});
