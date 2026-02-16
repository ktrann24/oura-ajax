import { Worker } from "@project-ajax/sdk";
import * as Builder from "@project-ajax/sdk/builder";
import * as Schema from "@project-ajax/sdk/schema";

const worker = new Worker();
export default worker;

const PACIFIC_TIME_ZONE = "America/Los_Angeles";

function formatTagName(tag: any): string {
	if (typeof tag?.custom_name === "string" && tag.custom_name.trim()) {
		return tag.custom_name.trim();
	}

	if (typeof tag?.tag_type_code === "string" && tag.tag_type_code.trim()) {
		const code = tag.tag_type_code.trim();
		if (code === "custom") {
			return "Custom";
		}
		return code
			.replace(/^tag_generic_/, "")
			.replace(/_/g, " ")
			.replace(/\b\w/g, (c: string) => c.toUpperCase());
	}

	return "Tag";
}

function formatPacificTime(isoTime: string | null | undefined): string {
	if (!isoTime) return "";
	const parsedTime = new Date(isoTime);
	if (Number.isNaN(parsedTime.getTime())) return "";

	return parsedTime
		.toLocaleTimeString("en-US", {
			hour: "numeric",
			minute: "2-digit",
			hour12: true,
			timeZone: PACIFIC_TIME_ZONE,
		})
		.toLowerCase()
		.replace(/\s/g, "");
}

function getPacificTimeSortValue(isoTime: string | null | undefined): number {
	if (!isoTime) return Number.POSITIVE_INFINITY;
	const parsedTime = new Date(isoTime);
	if (Number.isNaN(parsedTime.getTime())) return Number.POSITIVE_INFINITY;

	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: PACIFIC_TIME_ZONE,
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).formatToParts(parsedTime);

	const hourPart = parts.find((part) => part.type === "hour")?.value;
	const minutePart = parts.find((part) => part.type === "minute")?.value;
	const hour = Number(hourPart);
	const minute = Number(minutePart);

	if (Number.isNaN(hour) || Number.isNaN(minute)) {
		return Number.POSITIVE_INFINITY;
	}

	return hour * 60 + minute;
}

function formatTagDisplay(tag: any): string {
	const name = formatTagName(tag);
	const startTime = formatPacificTime(tag?.start_time);
	const endTime = formatPacificTime(tag?.end_time);

	let timePart = "";
	if (startTime && endTime) {
		timePart = `${startTime}-${endTime} PST`;
	} else if (startTime) {
		timePart = `${startTime} PST`;
	}

	if (!timePart) {
		return name;
	}

	return `${name}: ${timePart}`;
}

function formatEntryDate(isoDate: string): string {
	const [year, month, day] = isoDate.split("-");
	if (!year || !month || !day) return isoDate;

	const shortYear = year.slice(-2);
	const monthNumber = Number(month);
	const dayNumber = Number(day);
	if (Number.isNaN(monthNumber) || Number.isNaN(dayNumber)) return isoDate;

	return `${monthNumber}/${dayNumber}/${shortYear}`;
}

const projectId = "project-123";
const projectName = "Project 1";

// Sample data for demonstration
const sampleTasks = [
	{
		id: "task-1",
		title: "Welcome to Project Ajax",
		status: "Completed",
		description: "This is a simple hello world example",
		projectId,
	},
	{
		id: "task-2",
		title: "Build your first worker",
		status: "In Progress",
		description: "Create a sync or tool worker",
		projectId,
	},
	{
		id: "task-3",
		title: "Deploy to production",
		status: "Todo",
		description: "Share your worker with your team",
		projectId,
	},
];

worker.sync("projectsSync", {
	primaryKeyProperty: "Project ID",
	schema: {
		defaultName: "Projects",
		databaseIcon: Builder.notionIcon("activity"),
		properties: {
			"Project Name": Schema.title(),
			"Project ID": Schema.richText(),
		},
	},
	execute: async () => {
		return {
			changes: [
				{
					type: "upsert" as const,
					key: projectId,
					icon: Builder.notionIcon("activity"),
					properties: {
						"Project Name": Builder.title(projectName),
						"Project ID": Builder.richText(projectId),
					},
				},
			],
			hasMore: false,
		};
	},
});

// Example sync worker that syncs sample tasks to a database
worker.sync("tasksSync", {
	primaryKeyProperty: "Task ID",

	// Optional: How often the sync should run. Defaults to "continuous".
	// Use intervals like "30m", "1h", "1d" (min: 1m, max: 7d)
	schedule: "continuous",

	// Sync mode:
	// - "replace": Each sync cycle returns the complete dataset. After hasMore:false,
	//              pages not seen in this sync run are deleted.
	// - "incremental": Each sync cycle returns a subset of the complete dataset. Use delete markers
	//                  (e.g., { type: "delete", key: "task-1" }) to remove pages.
	// Defaults to "replace".
	// mode: "replace",

	schema: {
		defaultName: "Sample Tasks",
		databaseIcon: Builder.notionIcon("checklist"),
		properties: {
			"Ticket Title": Schema.title(),
			"Task ID": Schema.richText(),
			Description: Schema.richText(),
			Status: Schema.select([
				{ name: "Completed", color: "green" },
				{ name: "In Progress", color: "blue" },
				{ name: "Todo", color: "default" },
			]),
			Project: Schema.relation("projectsSync"),
		},
	},

	execute: async (_state, { notion: _notion }) => {
		const emojiForStatus = (status: string) => {
			switch (status) {
				case "Completed":
					return Builder.notionIcon("checkmark", "green");
				case "In Progress":
					return Builder.notionIcon("arrow-right", "blue");
				case "Todo":
					return Builder.notionIcon("clock", "lightgray");
				default:
					return Builder.notionIcon("question-mark", "lightgray");
			}
		};
		// Return sample tasks as database entries
		const changes = sampleTasks.map((task) => ({
			type: "upsert" as const,
			key: task.id,
			icon: emojiForStatus(task.status),
			properties: {
				"Ticket Title": Builder.title(task.title),
				"Task ID": Builder.richText(task.id),
				Description: Builder.richText(task.description),
				Status: Builder.select(task.status),
				Project: [Builder.relation(projectId)],
			},
			pageContentMarkdown: `## ${task.title}\n\n${task.description}`,
		}));

		return {
			// List of changes to apply to the Notion database.
			changes,
			// Indicates whether there is more data to fetch this sync cycle. If true, the runtime will call `execute` again with the nextState.
			hasMore: false,
			// Optional state data Notion will pass back as `state`
			// in the next execution.
			// This can be any type of data (cursor, page number, timestamp, etc.).
			nextState: undefined,
		};
	},
});

type TaskSearchInput = {
	taskId?: string | null;
	query?: string | null;
};

type TaskSearchOutput = {
	count: number;
	tasks: {
		id: string;
		title: string;
		status: string;
		description: string;
	}[];
};

// Example agent tool for retrieving task information
worker.tool<TaskSearchInput, TaskSearchOutput>("taskSearchTool", {
	title: "Task Search",
	description:
		"Look up sample tasks by ID or keyword. Helpful for demonstrating agent tool calls.",
	schema: {
		type: "object",
		properties: {
			taskId: {
				type: "string",
				nullable: true,
				description: "Return a single task that matches the given task ID.",
			},
			query: {
				type: "string",
				nullable: true,
				description:
					"Match search terms against words in the task title or description.",
			},
		},
		required: [],
		additionalProperties: false,
	},
	execute: async (input: TaskSearchInput, { notion: _notion }) => {
		const { taskId, query } = input;

		let matchingTasks = sampleTasks;

		if (taskId) {
			matchingTasks = sampleTasks.filter((task) => task.id === taskId);
		} else if (query) {
			const normalizedQuery = query.trim().toLowerCase();

			const terms = normalizedQuery.split(/\s+/).filter(Boolean);

			if (terms.length > 0) {
				const scoredTasks = sampleTasks
					.map((task) => {
						const title = task.title.toLowerCase();
						const description = task.description.toLowerCase();
						const matches = terms.reduce((count, term) => {
							return title.includes(term) || description.includes(term)
								? count + 1
								: count;
						}, 0);

						return { task, matches };
					})
					.filter(({ matches }) => matches > 0)
					.sort((a, b) => b.matches - a.matches);

				matchingTasks = scoredTasks.map(({ task }) => task);
			} else {
				matchingTasks = [];
			}
		}

		return {
			count: matchingTasks.length,
			tasks: matchingTasks.map((task) => ({
				id: task.id,
				title: task.title,
				status: task.status,
				description: task.description,
			})),
		} satisfies TaskSearchOutput;
	},
});

// Example automation that runs when triggered from a database automation
worker.automation("completeTaskAutomation", {
	title: "Mark Task Complete",
	description: "Automatically marks a task as complete when triggered",
	execute: async (event, { notion: _notion }) => {
		const { pageId, actionType, pageData } = event;
		// The pageData parameter contains the full page object from Notion's Public API
		// with all the database properties already encoded and ready to use.

		console.log(`Automation triggered for page: ${pageId}`);
		console.log(`Action type: ${actionType}`);

		if (pageData) {
			// Access all page properties directly
			console.log("Page properties:", pageData.properties);

			// Example: Access specific properties by their name
			// const taskName = pageData.properties.Name;
			// const status = pageData.properties.Status;
			// const assignee = pageData.properties.Assignee;

			// The properties are in Notion's Public API format
			// See: https://developers.notion.com/reference/property-value-object
		}

		// In a real implementation, you would:
		// 1. Use the page properties to determine what action to take
		// 2. Update the task status in your system
		// 3. Call external APIs, send notifications, etc.

		// Example: You could call an external API, update a database, send notifications, etc.
		// For this demo, we just log the execution
		console.log("Task marked as complete!");
	},
});

// Combined Oura Daily Sync - runs once daily
worker.sync("ouraDailySync", {
	primaryKeyProperty: "Entry",
	mode: "incremental",
	schedule: "1d",
	schema: {
		defaultName: "Oura Daily Stats",
		databaseIcon: Builder.notionIcon("activity"),
		properties: {
			Entry: Schema.title(),
			Date: Schema.date(),
			"Sleep Score": Schema.number(),
			"Readiness Score": Schema.number(),
			"Activity Score": Schema.number(),
			"Total Sleep": Schema.richText(),
			"Total Sleep (Hours)": Schema.number(),
			"Resting Heart Rate": Schema.number(),
			"Bedtime": Schema.richText(),
			"Wake Time": Schema.richText(),
			"Deep Sleep (Hours)": Schema.number(),
			"REM Sleep (Hours)": Schema.number(),
			"Sleep Efficiency": Schema.number(),
			"HRV": Schema.number(),
			"Steps": Schema.number(),
			"Tags": Schema.richText(),
			"Ring Worn": Schema.checkbox(),
		},
	},
	execute: async (state: { currentDayOffset?: number } | undefined, { notion: _notion }) => {
		const token = process.env.OURA_ACCESS_TOKEN;
		if (!token) {
			throw new Error("OURA_ACCESS_TOKEN not set");
		}

		// Batch processing: fetch 5 days at a time
		const batchSize = 5;
		// Start from today (offset 0) and work backward to cover last 30 days
		const currentOffset = state?.currentDayOffset ?? 0;

		if (currentOffset > 30) {
			// All days processed (1-30 days ago)
			return { changes: [], hasMore: false };
		}

		const changes: any[] = [];
		const endOffset = Math.min(30, currentOffset + batchSize - 1);

		// Process days in this batch (from recent to older)
		for (let dayOffset = currentOffset; dayOffset <= endOffset; dayOffset++) {
			// Use Pacific time for date calculation to avoid UTC offset issues.
			// toISOString() returns UTC, which can be a day ahead when running in the evening PT.
			const targetDate = new Date();
			targetDate.setDate(targetDate.getDate() - dayOffset);
			const dateStr = targetDate.toLocaleDateString("en-CA", { timeZone: PACIFIC_TIME_ZONE });

			const nextDay = new Date(targetDate);
			nextDay.setDate(nextDay.getDate() + 1);
			const nextDayStr = nextDay.toLocaleDateString("en-CA", { timeZone: PACIFIC_TIME_ZONE });


			// Fetch daily sleep data (for sleep score)
			// end_date is non-inclusive in the Oura API, so use nextDayStr to include dateStr
			const dailySleepUrl = new URL("https://api.ouraring.com/v2/usercollection/daily_sleep");
			dailySleepUrl.searchParams.set("start_date", dateStr);
			dailySleepUrl.searchParams.set("end_date", nextDayStr);

			const dailySleepResponse = await fetch(dailySleepUrl.toString(), {
				headers: { Authorization: `Bearer ${token}` },
			});
			const dailySleepData = dailySleepResponse.ok
				? await dailySleepResponse.json()
				: { data: [] };

			// Fetch sleep sessions (for total sleep duration and bedtime)
			// We need two days of sessions:
			// - day === dateStr: for wake time, sleep duration, heart rate
			// - day === nextDayStr: for bedtime (bedtime_start of next session)
			// end_date is non-inclusive, so add one more day to include nextDayStr
			const sleepQueryEndDay = new Date(nextDay);
			sleepQueryEndDay.setDate(sleepQueryEndDay.getDate() + 1);
			const sleepQueryEndStr = sleepQueryEndDay.toLocaleDateString("en-CA", { timeZone: PACIFIC_TIME_ZONE });

			const sleepSessionsUrl = new URL("https://api.ouraring.com/v2/usercollection/sleep");
			sleepSessionsUrl.searchParams.set("start_date", dateStr);
			sleepSessionsUrl.searchParams.set("end_date", sleepQueryEndStr);

			const sleepSessionsResponse = await fetch(sleepSessionsUrl.toString(), {
				headers: { Authorization: `Bearer ${token}` },
			});
			const sleepSessionsData = sleepSessionsResponse.ok
				? await sleepSessionsResponse.json()
				: { data: [] };

			// Fetch readiness data
			// end_date is non-inclusive in the Oura API, so use nextDayStr to include dateStr
			const readinessUrl = new URL("https://api.ouraring.com/v2/usercollection/daily_readiness");
			readinessUrl.searchParams.set("start_date", dateStr);
			readinessUrl.searchParams.set("end_date", nextDayStr);

			const readinessResponse = await fetch(readinessUrl.toString(), {
				headers: { Authorization: `Bearer ${token}` },
			});
			const readinessData = readinessResponse.ok ? await readinessResponse.json() : { data: [] };

			// Fetch activity data
			// Note: The Oura API end_date is NOT inclusive, so we need to query the next day
			const activityEndDate = new Date(targetDate);
			activityEndDate.setDate(activityEndDate.getDate() + 1);
			const activityEndDateStr = activityEndDate.toLocaleDateString("en-CA", { timeZone: PACIFIC_TIME_ZONE });

			const activityUrl = new URL("https://api.ouraring.com/v2/usercollection/daily_activity");
			activityUrl.searchParams.set("start_date", dateStr);
			activityUrl.searchParams.set("end_date", activityEndDateStr);

			const activityResponse = await fetch(activityUrl.toString(), {
				headers: { Authorization: `Bearer ${token}` },
			});
			const activityData = activityResponse.ok ? await activityResponse.json() : { data: [] };

			// Fetch tags for this day
			const tagsUrl = new URL("https://api.ouraring.com/v2/usercollection/enhanced_tag");
			tagsUrl.searchParams.set("start_date", dateStr);
			tagsUrl.searchParams.set("end_date", nextDayStr);

			const tagsResponse = await fetch(tagsUrl.toString(), {
				headers: { Authorization: `Bearer ${token}` },
			});
			const tagsData = tagsResponse.ok ? await tagsResponse.json() : { data: [] };

			// Format tags to readable strings (for example "THC: 7:00pm PST" or "Jacuzzi: 6:00pm-6:55pm PST")
			const tagsList = (tagsData.data || [])
				.sort((a: any, b: any) => {
					const aTime = getPacificTimeSortValue(a?.start_time);
					const bTime = getPacificTimeSortValue(b?.start_time);
					return aTime - bTime;
				})
				.map((tag: any) => formatTagDisplay(tag))
				.filter(Boolean);
			const tagsFormatted = tagsList.length > 0 ? tagsList.join("\n") : "";

			// Combine data for this date
			const dailySleep = dailySleepData.data[0];
			const readiness = readinessData.data[0];
			const activity = activityData.data[0];

			// Calculate total sleep and find lowest heart rate from sleep sessions
			// Also extract bedtime and wake time from the daily sleep data
			let totalSleepSeconds = 0;
			let lowestHeartRate: number | null = null;
			let bedtime: string | null = null;
			let wakeTime: string | null = null;
			let totalSleepFormatted = "";
			let deepSleepHours = 0;
			let remSleepHours = 0;
			let sleepEfficiency = 0;
			let hrv = 0;

			// Find the sleep session that corresponds to this day
			const relevantSession = sleepSessionsData.data.find((session: any) => session.day === dateStr);

			if (relevantSession) {
				if (relevantSession.bedtime_end) {
					const wakeTimeDate = new Date(relevantSession.bedtime_end);
					wakeTime = wakeTimeDate.toLocaleTimeString("en-US", {
						hour: "numeric",
						minute: "2-digit",
						hour12: true,
						timeZone: "America/Los_Angeles"
					});
				}

				// Get total sleep duration from the session
				if (relevantSession.total_sleep_duration != null) {
					totalSleepSeconds = relevantSession.total_sleep_duration;
				}

				// Get lowest heart rate
				if (relevantSession.lowest_heart_rate != null) {
					lowestHeartRate = relevantSession.lowest_heart_rate;
				}

				// Get sleep stages, efficiency, and HRV
				if (relevantSession.deep_sleep_duration != null) {
					deepSleepHours = Math.round((relevantSession.deep_sleep_duration / 3600) * 10) / 10;
				}
				if (relevantSession.rem_sleep_duration != null) {
					remSleepHours = Math.round((relevantSession.rem_sleep_duration / 3600) * 10) / 10;
				}
				if (relevantSession.efficiency != null) {
					sleepEfficiency = relevantSession.efficiency;
				}
				if (relevantSession.average_hrv != null) {
					hrv = relevantSession.average_hrv;
				}
			} else {
				// Fallback: use the longest session if we can't find one matching the day
				console.log("No session found for day", dateStr, ", falling back to longest session");
				let longestSession = null;
				let longestDuration = 0;

				for (const session of sleepSessionsData.data) {
					if (session.total_sleep_duration != null && session.total_sleep_duration > longestDuration) {
						longestDuration = session.total_sleep_duration;
						longestSession = session;
					}
					if (session.lowest_heart_rate != null) {
						if (lowestHeartRate === null || session.lowest_heart_rate < lowestHeartRate) {
							lowestHeartRate = session.lowest_heart_rate;
						}
					}
				}

				if (longestSession) {
					if (longestSession.bedtime_end) {
						const wakeTimeDate = new Date(longestSession.bedtime_end);
						wakeTime = wakeTimeDate.toLocaleTimeString("en-US", {
							hour: "numeric",
							minute: "2-digit",
							hour12: true,
							timeZone: "America/Los_Angeles"
						});
					}

					if (longestSession.total_sleep_duration != null) {
						totalSleepSeconds = longestSession.total_sleep_duration;
					}
					if (longestSession.deep_sleep_duration != null) {
						deepSleepHours = Math.round((longestSession.deep_sleep_duration / 3600) * 10) / 10;
					}
					if (longestSession.rem_sleep_duration != null) {
						remSleepHours = Math.round((longestSession.rem_sleep_duration / 3600) * 10) / 10;
					}
					if (longestSession.efficiency != null) {
						sleepEfficiency = longestSession.efficiency;
					}
					if (longestSession.average_hrv != null) {
						hrv = longestSession.average_hrv;
					}
				}
			}

			// Bedtime comes from the NEXT day's session (day === nextDayStr),
			// because that session's bedtime_start is when you went to bed tonight.
			const nextSession = sleepSessionsData.data.find(
				(session: any) => session.day === nextDayStr && session.type === "long_sleep"
			);
			if (nextSession?.bedtime_start) {
				const bedtimeDate = new Date(nextSession.bedtime_start);
				bedtime = bedtimeDate.toLocaleTimeString("en-US", {
					hour: "numeric",
					minute: "2-digit",
					hour12: true,
					timeZone: PACIFIC_TIME_ZONE
				});
			}

			// Format total sleep as "X hrs Y min"
			if (totalSleepSeconds > 0) {
				const hours = Math.floor(totalSleepSeconds / 3600);
				const minutes = Math.floor((totalSleepSeconds % 3600) / 60);
				totalSleepFormatted = `${hours} hrs ${minutes} min`;
			}

			// Determine if ring was worn - if sleep score and readiness score are both 0 or null, ring wasn't worn
			const ringWorn = (dailySleep?.score != null && dailySleep.score > 0) ||
			                 (readiness?.score != null && readiness.score > 0) ||
			                 totalSleepSeconds > 0;

			// Calculate total sleep in hours (decimal) for charts
			const totalSleepHours = totalSleepSeconds > 0 ? Math.round((totalSleepSeconds / 3600) * 10) / 10 : 0;

			changes.push({
				type: "upsert" as const,
				key: dateStr,
				icon: Builder.notionIcon("calendar", "blue"),
				properties: {
					Entry: Builder.title(formatEntryDate(dateStr)),
					Date: Builder.date(dateStr),
					"Sleep Score": dailySleep?.score != null ? Builder.number(dailySleep.score) : Builder.number(0),
					"Readiness Score": readiness?.score != null ? Builder.number(readiness.score) : Builder.number(0),
					"Activity Score": activity?.score != null ? Builder.number(activity.score) : Builder.number(0),
					"Total Sleep": Builder.richText(totalSleepFormatted),
					"Total Sleep (Hours)": Builder.number(totalSleepHours),
					"Resting Heart Rate": lowestHeartRate != null ? Builder.number(lowestHeartRate) : Builder.number(0),
					"Bedtime": bedtime ? Builder.richText(bedtime) : Builder.richText(""),
					"Wake Time": wakeTime ? Builder.richText(wakeTime) : Builder.richText(""),
					"Deep Sleep (Hours)": Builder.number(deepSleepHours),
					"REM Sleep (Hours)": Builder.number(remSleepHours),
					"Sleep Efficiency": Builder.number(sleepEfficiency),
					"HRV": Builder.number(hrv),
					"Steps": Builder.number(activity?.steps ?? 0),
					"Tags": Builder.richText(tagsFormatted),
					"Ring Worn": Builder.checkbox(ringWorn),
				},
			});
		}

		// Continue to next batch
		const nextOffset = endOffset + 1;

		return {
			changes,
			hasMore: nextOffset <= 30,
			nextState: { currentDayOffset: nextOffset },
		};
	},
});
