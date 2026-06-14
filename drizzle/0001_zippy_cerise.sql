CREATE TABLE `agent_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`runId` varchar(64) NOT NULL,
	`taskId` varchar(64),
	`agentId` varchar(64),
	`protocol` enum('A2A','AG-UI','A2UI','OTel') NOT NULL,
	`eventType` varchar(64) NOT NULL,
	`payload` json NOT NULL,
	`timestamp` bigint NOT NULL,
	CONSTRAINT `agent_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `agent_runs` (
	`id` varchar(64) NOT NULL,
	`status` enum('submitted','working','completed','failed','cancelled') NOT NULL DEFAULT 'submitted',
	`traceId` varchar(64) NOT NULL,
	`startedAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	`totalTokens` int DEFAULT 0,
	`errorMessage` text,
	`metadata` json,
	CONSTRAINT `agent_runs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `agent_tasks` (
	`id` varchar(64) NOT NULL,
	`runId` varchar(64) NOT NULL,
	`agentId` enum('planner-agent','research-agent','writer-agent') NOT NULL,
	`status` enum('submitted','working','completed','failed','cancelled') NOT NULL DEFAULT 'submitted',
	`currentStep` text,
	`startedAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	`latencyMs` int,
	`tokenCount` int DEFAULT 0,
	`artifact` json,
	`a2aPayload` json,
	CONSTRAINT `agent_tasks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `otel_spans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`runId` varchar(64) NOT NULL,
	`traceId` varchar(64) NOT NULL,
	`spanId` varchar(64) NOT NULL,
	`parentSpanId` varchar(64),
	`agentId` varchar(64) NOT NULL,
	`operationName` varchar(128) NOT NULL,
	`status` enum('ok','error','unset') NOT NULL DEFAULT 'unset',
	`startTimeMs` bigint NOT NULL,
	`endTimeMs` bigint,
	`durationMs` float,
	`attributes` json,
	`logs` json,
	CONSTRAINT `otel_spans_id` PRIMARY KEY(`id`)
);
