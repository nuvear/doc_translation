CREATE TABLE `document_maps` (
	`id` varchar(64) NOT NULL,
	`jobId` varchar(64) NOT NULL,
	`totalPages` int NOT NULL DEFAULT 0,
	`totalRegions` int NOT NULL DEFAULT 0,
	`pages` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `document_maps_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`jobId` varchar(64) NOT NULL,
	`agentId` varchar(64),
	`protocol` enum('A2A','AG-UI','A2UI','OTel','MCP') NOT NULL,
	`eventType` varchar(64) NOT NULL,
	`payload` json NOT NULL,
	`timestamp` bigint NOT NULL,
	CONSTRAINT `job_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_spans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`jobId` varchar(64) NOT NULL,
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
	CONSTRAINT `job_spans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `qa_issues` (
	`id` varchar(64) NOT NULL,
	`jobId` varchar(64) NOT NULL,
	`unitId` varchar(64),
	`regionId` varchar(64),
	`pageNumber` int,
	`severity` enum('critical','high','medium','low') NOT NULL DEFAULT 'medium',
	`type` varchar(64) NOT NULL,
	`sourceText` text,
	`translatedText` text,
	`description` text,
	`suggestedFix` text,
	`resolved` int DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `qa_issues_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `transcreation_jobs` (
	`id` varchar(64) NOT NULL,
	`userId` varchar(64),
	`status` enum('UPLOADED','CLASSIFYING','EXTRACTING','ANALYZING','TRANSLATING','WORDSMITH','LAYOUT_FITTING','QA','RENDERING','COMPLETED','FAILED','CANCELLED','AWAITING_HUMAN') NOT NULL DEFAULT 'UPLOADED',
	`sourceLanguage` varchar(16) NOT NULL DEFAULT 'auto',
	`targetLanguage` varchar(16) NOT NULL,
	`inputFormat` varchar(32) NOT NULL,
	`outputFormat` varchar(32) NOT NULL,
	`inputType` enum('digital_pdf','scanned_pdf','image','mixed_pdf','unknown') DEFAULT 'unknown',
	`tone` varchar(64),
	`style` varchar(64),
	`audience` varchar(64),
	`domain` varchar(64),
	`sourceFileKey` varchar(256),
	`sourceFileUrl` text,
	`outputFileKey` varchar(256),
	`outputFileUrl` text,
	`totalPages` int DEFAULT 0,
	`currentPage` int DEFAULT 0,
	`totalRegions` int DEFAULT 0,
	`completedRegions` int DEFAULT 0,
	`overflowRegions` int DEFAULT 0,
	`qaIssueCount` int DEFAULT 0,
	`traceId` varchar(64) NOT NULL,
	`translationBrief` json,
	`requiresHumanReview` int DEFAULT 0,
	`errorMessage` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	CONSTRAINT `transcreation_jobs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `translation_units` (
	`id` varchar(64) NOT NULL,
	`jobId` varchar(64) NOT NULL,
	`pageNumber` int NOT NULL,
	`regionId` varchar(64) NOT NULL,
	`regionType` varchar(32) NOT NULL DEFAULT 'body',
	`sourceText` text NOT NULL,
	`firstTranslation` text,
	`wordsmitheRevision` text,
	`compressedVersion` text,
	`finalText` text,
	`status` enum('pending','translating','wordsmith','fitting','fitted','overflow','human_review','approved','failed') NOT NULL DEFAULT 'pending',
	`confidence` float,
	`fitScore` float,
	`semanticRisk` varchar(16),
	`bbox` json,
	`style` json,
	`layoutBudget` json,
	`notes` json,
	`humanEdited` int DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `translation_units_id` PRIMARY KEY(`id`)
);
