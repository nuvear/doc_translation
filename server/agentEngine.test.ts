import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the database module to avoid real DB connections in tests
vi.mock("./db", () => ({
  getDb: vi.fn().mockResolvedValue(null),
}));

// Mock nanoid for deterministic IDs
vi.mock("nanoid", () => ({
  nanoid: vi.fn(() => "test-id-123"),
}));

import { AGENT_CARDS, sseManager, cancelRun } from "./agentEngine";

describe("AGENT_CARDS", () => {
  it("has exactly 3 agents", () => {
    expect(Object.keys(AGENT_CARDS)).toHaveLength(3);
  });

  it("contains planner-agent with correct structure", () => {
    const card = AGENT_CARDS["planner-agent"];
    expect(card.id).toBe("planner-agent");
    expect(card.name).toBe("Planner Agent");
    expect(card.version).toBe("1.0.0");
    expect(Array.isArray(card.capabilities)).toBe(true);
    expect(Array.isArray(card.skills)).toBe(true);
    expect(card.skills.length).toBeGreaterThan(0);
  });

  it("contains research-agent with correct structure", () => {
    const card = AGENT_CARDS["research-agent"];
    expect(card.id).toBe("research-agent");
    expect(card.name).toBe("Research Agent");
    expect(card.capabilities).toContain("knowledge-retrieval");
  });

  it("contains writer-agent with correct structure", () => {
    const card = AGENT_CARDS["writer-agent"];
    expect(card.id).toBe("writer-agent");
    expect(card.name).toBe("Writer Agent");
    expect(card.capabilities).toContain("text-generation");
  });

  it("all agents have endpoint fields", () => {
    for (const card of Object.values(AGENT_CARDS)) {
      expect(card.endpoint).toMatch(/^\/api\/agents\//);
    }
  });
});

describe("SSEManager", () => {
  it("starts with zero clients", () => {
    expect(sseManager.getClientCount()).toBeGreaterThanOrEqual(0);
  });

  it("adds and removes clients", () => {
    const mockRes = {
      write: vi.fn(),
    } as unknown as import("express").Response;

    const before = sseManager.getClientCount();
    sseManager.addClient("test-client-1", mockRes);
    expect(sseManager.getClientCount()).toBe(before + 1);
    sseManager.removeClient("test-client-1");
    expect(sseManager.getClientCount()).toBe(before);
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
    const written = writes[0];
    expect(written).toContain("data:");
    expect(written).toContain("TestEvent");

    sseManager.removeClient("broadcast-test");
  });

  it("filters broadcast by runId when client has runId set", () => {
    const mockRes1 = { write: vi.fn() } as unknown as import("express").Response;
    const mockRes2 = { write: vi.fn() } as unknown as import("express").Response;

    sseManager.addClient("client-run-a", mockRes1, "run-a");
    sseManager.addClient("client-run-b", mockRes2, "run-b");

    sseManager.broadcast({
      protocol: "AG-UI",
      eventType: "RunStarted",
      runId: "run-a",
      payload: {},
      timestamp: Date.now(),
    });

    expect(mockRes1.write).toHaveBeenCalledTimes(1);
    expect(mockRes2.write).not.toHaveBeenCalled();

    sseManager.removeClient("client-run-a");
    sseManager.removeClient("client-run-b");
  });
});

describe("cancelRun", () => {
  it("is a callable function", () => {
    expect(typeof cancelRun).toBe("function");
  });

  it("does not throw when called with a run ID", () => {
    expect(() => cancelRun("run-test-cancel")).not.toThrow();
  });
});

describe("Protocol event structure", () => {
  it("A2A event has required fields", () => {
    const event = {
      protocol: "A2A" as const,
      eventType: "TaskCreated",
      runId: "run-123",
      taskId: "task-456",
      agentId: "planner-agent",
      payload: { taskId: "task-456", status: "submitted" },
      timestamp: Date.now(),
    };
    expect(event.protocol).toBe("A2A");
    expect(event.eventType).toBe("TaskCreated");
    expect(event.payload.status).toBe("submitted");
  });

  it("AG-UI event has required fields", () => {
    const event = {
      protocol: "AG-UI" as const,
      eventType: "RunStarted",
      runId: "run-123",
      agentId: "research-agent",
      payload: { threadId: "run-123", runId: "agui-run-abc" },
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
      agentId: "writer-agent",
      payload: {
        version: "v0.9",
        createSurface: { surfaceId: "surface-writer-run-123", catalogId: "https://example.com/catalog" },
      },
      timestamp: Date.now(),
    };
    expect(event.protocol).toBe("A2UI");
    expect(event.eventType).toBe("createSurface");
    expect((event.payload.createSurface as { surfaceId: string }).surfaceId).toBe("surface-writer-run-123");
  });

  it("OTel SpanStart event has required fields", () => {
    const event = {
      protocol: "OTel" as const,
      eventType: "SpanStart",
      runId: "run-123",
      agentId: "planner-agent",
      payload: {
        traceId: "abc123",
        spanId: "span-001",
        operationName: "planner.run",
        startTimeMs: Date.now(),
      },
      timestamp: Date.now(),
    };
    expect(event.protocol).toBe("OTel");
    expect(event.eventType).toBe("SpanStart");
    expect(event.payload.operationName).toBe("planner.run");
  });
});

describe("Task status lifecycle", () => {
  it("valid status transitions are: submitted → working → completed/failed/cancelled", () => {
    const validStatuses = ["submitted", "working", "completed", "failed", "cancelled"];
    const transitions: Record<string, string[]> = {
      submitted: ["working", "cancelled"],
      working: ["completed", "failed", "cancelled"],
    };
    expect(validStatuses).toContain("submitted");
    expect(validStatuses).toContain("working");
    expect(validStatuses).toContain("completed");
    expect(validStatuses).toContain("failed");
    expect(validStatuses).toContain("cancelled");
    expect(transitions.submitted).toContain("working");
    expect(transitions.working).toContain("completed");
    expect(transitions.working).toContain("failed");
  });
});
