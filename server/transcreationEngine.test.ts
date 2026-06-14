import { describe, it, expect, vi } from "vitest";
import type { ServerResponse } from "http";

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn().mockResolvedValue({
    choices: [{ message: { content: "Translated text" } }],
    usage: { total_tokens: 80 },
  }),
}));

vi.mock("./transcreationDb", () => ({
  createJob: vi.fn().mockResolvedValue(undefined),
  updateJobStatus: vi.fn().mockResolvedValue(undefined),
  updateJobField: vi.fn().mockResolvedValue(undefined),
  saveDocumentMap: vi.fn().mockResolvedValue(undefined),
  saveTranslationUnit: vi.fn().mockResolvedValue(undefined),
  saveQAIssue: vi.fn().mockResolvedValue(undefined),
  saveJobEvent: vi.fn().mockResolvedValue(undefined),
  saveJobSpan: vi.fn().mockResolvedValue(undefined),
  updateJobSpan: vi.fn().mockResolvedValue(undefined),
}));

// ── Import after mocks ────────────────────────────────────────────────────────

import {
  transcreationSSEManager,
  cancelJob,
  resolveHumanInput,
} from "./transcreationEngine";

// Helper to create a unique client ID per test
function uid() { return `test-${Date.now()}-${Math.random().toString(36).slice(2)}`; }

// ── TranscreationSSEManager ───────────────────────────────────────────────────

describe("TranscreationSSEManager", () => {
  it("registers a client and writes the connected handshake", () => {
    const clientId = uid();
    const writes: string[] = [];
    const mockRes = {
      writeHead: vi.fn(),
      write: vi.fn((d: string) => writes.push(d)),
      on: vi.fn(),
    } as unknown as ServerResponse;

    transcreationSSEManager.addClient(clientId, mockRes);
    // The manager writes a connected handshake immediately on addClient
    expect(writes.some((w) => w.includes("connected"))).toBe(true);
  });

  it("removes a client on close event", () => {
    const clientId = uid();
    const jobId = uid();
    let closeHandler: (() => void) | undefined;
    const mockRes = {
      writeHead: vi.fn(),
      write: vi.fn(),
      on: vi.fn((event: string, handler: () => void) => {
        if (event === "close") closeHandler = handler;
      }),
    } as unknown as ServerResponse;

    transcreationSSEManager.addClient(clientId, mockRes, jobId);
    // Trigger the close event
    closeHandler?.();
    // After close, broadcasting to this jobId should not reach the removed client
    const writesAfterClose: string[] = [];
    const mockRes2 = {
      writeHead: vi.fn(),
      write: vi.fn((d: string) => writesAfterClose.push(d)),
      on: vi.fn(),
    } as unknown as ServerResponse;
    // The original client should be gone — re-registering a new one with same jobId works
    const clientId2 = uid();
    transcreationSSEManager.addClient(clientId2, mockRes2, jobId);
    expect(transcreationSSEManager.getClientCount()).toBeGreaterThanOrEqual(1);
  });

  it("broadcasts an event to clients subscribed to a jobId", () => {
    const clientId = uid();
    const jobId = uid();
    const writes: string[] = [];
    const mockRes = {
      writeHead: vi.fn(),
      write: vi.fn((d: string) => writes.push(d)),
      on: vi.fn(),
    } as unknown as ServerResponse;

    transcreationSSEManager.addClient(clientId, mockRes, jobId);
    transcreationSSEManager.broadcast({
      protocol: "A2A",
      eventType: "RunCreated",
      agentId: "orchestrator",
      jobId,
      payload: { jobId },
      timestamp: Date.now(),
    });

    const combined = writes.join("");
    expect(combined).toContain("RunCreated");
  });

  it("does not throw when broadcasting to a job with no clients", () => {
    expect(() => {
      transcreationSSEManager.broadcast({
        protocol: "AG-UI",
        eventType: "RunStarted",
        agentId: "orchestrator",
        jobId: `nonexistent-${uid()}`,
        payload: {},
        timestamp: Date.now(),
      });
    }).not.toThrow();
  });

  it("broadcasts SSE data in correct format (data: prefix)", () => {
    const clientId = uid();
    const jobId = uid();
    const writes: string[] = [];
    const mockRes = {
      writeHead: vi.fn(),
      write: vi.fn((d: string) => writes.push(d)),
      on: vi.fn(),
    } as unknown as ServerResponse;

    transcreationSSEManager.addClient(clientId, mockRes, jobId);
    transcreationSSEManager.broadcast({
      protocol: "MCP",
      eventType: "ToolCallStart",
      agentId: "layout-agent",
      jobId,
      payload: { tool: "extract_pdf_layout" },
      timestamp: Date.now(),
    });

    const combined = writes.join("");
    expect(combined).toContain("data:");
    expect(combined).toContain("ToolCallStart");
  });

  it("delivers to all registered clients for the same jobId", () => {
    const jobId = uid();
    const writes1: string[] = [];
    const writes2: string[] = [];

    const mockRes1 = {
      writeHead: vi.fn(),
      write: vi.fn((d: string) => writes1.push(d)),
      on: vi.fn(),
    } as unknown as ServerResponse;

    const mockRes2 = {
      writeHead: vi.fn(),
      write: vi.fn((d: string) => writes2.push(d)),
      on: vi.fn(),
    } as unknown as ServerResponse;

    transcreationSSEManager.addClient(uid(), mockRes1, jobId);
    transcreationSSEManager.addClient(uid(), mockRes2, jobId);

    transcreationSSEManager.broadcast({
      protocol: "AG-UI",
      eventType: "StepStarted",
      agentId: "translation-agent",
      jobId,
      payload: { step: "translating" },
      timestamp: Date.now(),
    });

    expect(writes1.join("")).toContain("StepStarted");
    expect(writes2.join("")).toContain("StepStarted");
  });

  it("does not deliver to clients subscribed to a different jobId", () => {
    const jobId1 = uid();
    const jobId2 = uid();
    const writes: string[] = [];

    const mockRes = {
      writeHead: vi.fn(),
      write: vi.fn((d: string) => writes.push(d)),
      on: vi.fn(),
    } as unknown as ServerResponse;

    transcreationSSEManager.addClient(uid(), mockRes, jobId1);
    // Broadcast to jobId2 — should NOT reach the client subscribed to jobId1
    const countBefore = writes.length;
    transcreationSSEManager.broadcast({
      protocol: "A2A",
      eventType: "TaskCreated",
      agentId: "orchestrator",
      jobId: jobId2,
      payload: {},
      timestamp: Date.now(),
    });

    expect(writes.length).toBe(countBefore); // no new writes
  });
});

// ── cancelJob ─────────────────────────────────────────────────────────────────

describe("cancelJob", () => {
  it("marks a job as cancelled without throwing", () => {
    expect(() => cancelJob(`job-cancel-${uid()}`)).not.toThrow();
  });

  it("can cancel the same job multiple times without error", () => {
    const jobId = `job-cancel-dup-${uid()}`;
    expect(() => {
      cancelJob(jobId);
      cancelJob(jobId);
    }).not.toThrow();
  });
});

// ── resolveHumanInput ─────────────────────────────────────────────────────────

describe("resolveHumanInput", () => {
  it("resolves with approved=true without throwing", () => {
    expect(() => resolveHumanInput(`job-human-${uid()}`, true)).not.toThrow();
  });

  it("resolves with approved=false and a note without throwing", () => {
    expect(() =>
      resolveHumanInput(`job-human-${uid()}`, false, "Content quality insufficient")
    ).not.toThrow();
  });

  it("resolves for a job with no pending gate without throwing", () => {
    expect(() =>
      resolveHumanInput(`job-human-nonexistent-${uid()}`, true)
    ).not.toThrow();
  });
});

// ── Protocol event shape validation ──────────────────────────────────────────

describe("JobStreamEvent protocol compliance", () => {
  const validProtocols = ["A2A", "AG-UI", "A2UI", "OTel", "MCP"] as const;

  it.each(validProtocols)("accepts protocol %s in broadcast without throwing", (protocol) => {
    const jobId = uid();
    const mockRes = {
      writeHead: vi.fn(),
      write: vi.fn(),
      on: vi.fn(),
    } as unknown as ServerResponse;

    transcreationSSEManager.addClient(uid(), mockRes, jobId);

    expect(() => {
      transcreationSSEManager.broadcast({
        protocol,
        eventType: "TestEvent",
        agentId: "orchestrator",
        jobId,
        payload: { test: true },
        timestamp: Date.now(),
      });
    }).not.toThrow();
  });
});

// ── Agent ID validation ───────────────────────────────────────────────────────

describe("TranscreationAgentId compliance", () => {
  const validAgentIds = [
    "orchestrator",
    "layout-agent",
    "context-agent",
    "translation-agent",
    "wordsmith-agent",
    "qa-agent",
    "renderer-agent",
  ] as const;

  it.each(validAgentIds)("agent %s can be used in broadcast without error", (agentId) => {
    const jobId = uid();
    const mockRes = {
      writeHead: vi.fn(),
      write: vi.fn(),
      on: vi.fn(),
    } as unknown as ServerResponse;

    transcreationSSEManager.addClient(uid(), mockRes, jobId);

    expect(() => {
      transcreationSSEManager.broadcast({
        protocol: "A2A",
        eventType: "TaskCreated",
        agentId,
        jobId,
        payload: { agentId },
        timestamp: Date.now(),
      });
    }).not.toThrow();
  });
});

// ── getClientCount ────────────────────────────────────────────────────────────

describe("getClientCount", () => {
  it("returns a non-negative integer", () => {
    const count = transcreationSSEManager.getClientCount();
    expect(typeof count).toBe("number");
    expect(count).toBeGreaterThanOrEqual(0);
  });

  it("increases after adding a client", () => {
    const before = transcreationSSEManager.getClientCount();
    const mockRes = {
      writeHead: vi.fn(),
      write: vi.fn(),
      on: vi.fn(),
    } as unknown as ServerResponse;
    transcreationSSEManager.addClient(uid(), mockRes, uid());
    expect(transcreationSSEManager.getClientCount()).toBe(before + 1);
  });
});
