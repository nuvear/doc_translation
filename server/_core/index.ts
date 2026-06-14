import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { sseManager } from "../agentEngine";
import { transcreationSSEManager } from "../transcreationEngine";
import multer from "multer";
import { storagePut } from "../storage";
import { nanoid } from "nanoid";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);

  // SSE endpoint for transcreation jobs
  app.get("/api/sse/transcreation", (req, res) => {
    const clientId = nanoid();
    const jobId = typeof req.query.jobId === "string" ? req.query.jobId : undefined;
    transcreationSSEManager.addClient(clientId, res, jobId);
    req.on("close", () => transcreationSSEManager.removeClient(clientId));
  });

  // File upload endpoint for transcreation
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
  app.post("/api/upload", upload.single("file"), async (req: express.Request & { file?: Express.Multer.File }, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: "No file provided" });
        return;
      }
      const baseKey = `uploads/${nanoid(16)}_${file.originalname}`;
      const { key, url } = await storagePut(baseKey, file.buffer, file.mimetype);
      res.json({ key, url, fileName: file.originalname, mimeType: file.mimetype, size: file.size });
    } catch (err) {
      console.error("Upload error:", err);
      res.status(500).json({ error: "Upload failed" });
    }
  });

  // SSE endpoint for AG-UI event streaming
  app.get("/api/sse/stream", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.flushHeaders();

    const clientId = nanoid();
    const runId = typeof req.query.runId === "string" ? req.query.runId : undefined;
    sseManager.addClient(clientId, res, runId);

    // Send initial connection event
    res.write(`data: ${JSON.stringify({ protocol: "AG-UI", eventType: "Connected", clientId, timestamp: Date.now() })}\n\n`);

    req.on("close", () => {
      sseManager.removeClient(clientId);
    });
  });

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
