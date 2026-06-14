CREATE TABLE `job_checkpoints` (
	`id` varchar(64) NOT NULL,
	`jobId` varchar(64) NOT NULL,
	`pageId` varchar(64),
	`regionId` varchar(64),
	`step` varchar(64) NOT NULL,
	`status` enum('completed','failed','skipped') NOT NULL DEFAULT 'completed',
	`idempotencyKey` varchar(256) NOT NULL,
	`inputHash` varchar(64),
	`outputArtifact` json,
	`traceId` varchar(64),
	`attempt` int NOT NULL DEFAULT 1,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `job_checkpoints_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `recovery_history` (
	`id` int AUTO_INCREMENT NOT NULL,
	`jobId` varchar(64) NOT NULL,
	`pageId` varchar(64),
	`regionId` varchar(64),
	`step` varchar(64) NOT NULL,
	`failureType` varchar(64) NOT NULL,
	`failureReason` text,
	`recoveryAction` varchar(64) NOT NULL,
	`attempt` int NOT NULL DEFAULT 1,
	`outcome` enum('success','failed','escalated') NOT NULL,
	`durationMs` float,
	`traceId` varchar(64),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `recovery_history_id` PRIMARY KEY(`id`)
);
