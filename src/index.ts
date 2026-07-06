import { Worker } from "@project-ajax/sdk";
import * as Builder from "@project-ajax/sdk/builder";
import * as Schema from "@project-ajax/sdk/schema";

const worker = new Worker();
export default worker;

const PACIFIC_TZ = "America/Los_Angeles";

// Format a Date as YYYY-MM-DD in Pacific time.
// toISOString() returns UTC, which can be a day ahead when running in the evening PT.
function toPacificDateStr(date: Date): string {
	return date.toLocaleDateString("en-CA", { timeZone: PACIFIC_TZ });
}

// Format an ISO timestamp as e.g. "10:32 PM" in Pacific time.
function formatPacificTime(isoTimestamp: string): string {
	return new Date(isoTimestamp).toLocaleTimeString("en-US", {
		hour: "numeric",
		minute: "2-digit",
		hour12: true,
		timeZone: PACIFIC_TZ,
	});
}

// Fetch one Oura API collection and return its `data` array.
// Throws on a failed response so the sync fails loudly and leaves existing
// Notion entries untouched, instead of upserting zeroed-out entries.
// Note: end_date is non-inclusive across all Oura endpoints.
async function fetchOura(
	endpoint: string,
	token: string,
	startDate: string,
	endDate: string,
): Promise<any[]> {
	const url = new URL(`https://api.ouraring.com/v2/usercollection/${endpoint}`);
	url.searchParams.set("start_date", startDate);
	url.searchParams.set("end_date", endDate);

	const response = await fetch(url.toString(), {
		headers: { Authorization: `Bearer ${token}` },
	});
	if (!response.ok) {
		throw new Error(
			`Oura API ${endpoint} request failed: ${response.status} ${response.statusText}`,
		);
	}
	const body = await response.json();
	return body.data ?? [];
}

type SessionStats = {
	wakeTime: string | null;
	totalSleepSeconds: number;
	deepSleepHours: number;
	remSleepHours: number;
	sleepEfficiency: number;
	hrv: number;
	lowestHeartRate: number | null;
};

const emptySessionStats: SessionStats = {
	wakeTime: null,
	totalSleepSeconds: 0,
	deepSleepHours: 0,
	remSleepHours: 0,
	sleepEfficiency: 0,
	hrv: 0,
	lowestHeartRate: null,
};

// Extract wake time, sleep durations, efficiency, HRV, and lowest heart rate
// from a single Oura sleep session.
function extractSessionStats(session: any): SessionStats {
	return {
		wakeTime: session.bedtime_end ? formatPacificTime(session.bedtime_end) : null,
		totalSleepSeconds: session.total_sleep_duration ?? 0,
		deepSleepHours:
			session.deep_sleep_duration != null
				? Math.round((session.deep_sleep_duration / 3600) * 10) / 10
				: 0,
		remSleepHours:
			session.rem_sleep_duration != null
				? Math.round((session.rem_sleep_duration / 3600) * 10) / 10
				: 0,
		sleepEfficiency: session.efficiency ?? 0,
		hrv: session.average_hrv ?? 0,
		lowestHeartRate: session.lowest_heart_rate ?? null,
	};
}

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
			// All days processed (0-30 days ago)
			return { changes: [], hasMore: false };
		}

		const changes: any[] = [];
		const endOffset = Math.min(30, currentOffset + batchSize - 1);

		// Process days in this batch (from recent to older)
		for (let dayOffset = currentOffset; dayOffset <= endOffset; dayOffset++) {
			const targetDate = new Date();
			targetDate.setDate(targetDate.getDate() - dayOffset);
			const dateStr = toPacificDateStr(targetDate);

			const nextDay = new Date(targetDate);
			nextDay.setDate(nextDay.getDate() + 1);
			const nextDayStr = toPacificDateStr(nextDay);

			// Sleep sessions need two days of data:
			// - day === dateStr: for wake time, sleep duration, heart rate
			// - day === nextDayStr: for bedtime (bedtime_start of next session)
			// end_date is non-inclusive, so add one more day to include nextDayStr
			const sleepQueryEndDay = new Date(nextDay);
			sleepQueryEndDay.setDate(sleepQueryEndDay.getDate() + 1);
			const sleepQueryEndStr = toPacificDateStr(sleepQueryEndDay);

			// end_date is non-inclusive in the Oura API, so use nextDayStr to include dateStr
			const dailySleepData = await fetchOura("daily_sleep", token, dateStr, nextDayStr);
			const sleepSessions = await fetchOura("sleep", token, dateStr, sleepQueryEndStr);
			const readinessData = await fetchOura("daily_readiness", token, dateStr, nextDayStr);
			const activityData = await fetchOura("daily_activity", token, dateStr, nextDayStr);
			const tagsData = await fetchOura("enhanced_tag", token, dateStr, nextDayStr);

			// Format tags: custom tags use custom_name, built-in tags use tag_type_code
			const tagsList = tagsData.map((tag: any) => {
				let name = "";
				if (tag.tag_type_code === "custom" && tag.custom_name) {
					// Custom tags: use the user-defined name directly
					name = tag.custom_name;
				} else if (tag.tag_type_code) {
					// Built-in Oura tags: clean up the code to a readable name
					name = tag.tag_type_code
						.replace(/^tag_generic_/, "")
						.replace(/_/g, " ")
						.replace(/\b\w/g, (c: string) => c.toUpperCase());
				}
				if (!name) return "";
				// Include time of tag for context
				const timeStr = tag.start_time ? formatPacificTime(tag.start_time) : "";
				const parts = [name];
				if (tag.comment) parts.push(tag.comment);
				if (timeStr) parts.push(timeStr);
				return parts.length > 1 ? `${parts[0]} (${parts.slice(1).join(", ")})` : parts[0];
			}).filter(Boolean);
			const tagsFormatted = tagsList.length > 0 ? tagsList.join(", ") : "";

			// Combine data for this date
			const dailySleep = dailySleepData[0];
			const readiness = readinessData[0];
			const activity = activityData[0];

			// Find the main (long) sleep session for this day, falling back to any session
			const relevantSession =
				sleepSessions.find((session: any) => session.day === dateStr && session.type === "long_sleep") ??
				sleepSessions.find((session: any) => session.day === dateStr);

			let stats: SessionStats;
			if (relevantSession) {
				stats = extractSessionStats(relevantSession);
			} else {
				// Fallback: use the longest session if we can't find one matching the day,
				// but take the lowest heart rate seen across all sessions
				console.log("No session found for day", dateStr, ", falling back to longest session");
				let longestSession: any = null;
				let lowestHeartRate: number | null = null;

				for (const session of sleepSessions) {
					if (
						session.total_sleep_duration != null &&
						session.total_sleep_duration > (longestSession?.total_sleep_duration ?? 0)
					) {
						longestSession = session;
					}
					if (session.lowest_heart_rate != null) {
						if (lowestHeartRate === null || session.lowest_heart_rate < lowestHeartRate) {
							lowestHeartRate = session.lowest_heart_rate;
						}
					}
				}

				stats = longestSession ? extractSessionStats(longestSession) : { ...emptySessionStats };
				stats.lowestHeartRate = lowestHeartRate;
			}

			// Bedtime comes from the NEXT day's session (day === nextDayStr),
			// because that session's bedtime_start is when you went to bed tonight.
			const nextSession = sleepSessions.find(
				(session: any) => session.day === nextDayStr && session.type === "long_sleep",
			);
			const bedtime = nextSession?.bedtime_start
				? formatPacificTime(nextSession.bedtime_start)
				: null;

			// Format total sleep as "X hrs Y min"
			let totalSleepFormatted = "";
			if (stats.totalSleepSeconds > 0) {
				const hours = Math.floor(stats.totalSleepSeconds / 3600);
				const minutes = Math.floor((stats.totalSleepSeconds % 3600) / 60);
				totalSleepFormatted = `${hours} hrs ${minutes} min`;
			}

			// Determine if ring was worn - if sleep score and readiness score are both 0 or null, ring wasn't worn
			const ringWorn = (dailySleep?.score != null && dailySleep.score > 0) ||
			                 (readiness?.score != null && readiness.score > 0) ||
			                 stats.totalSleepSeconds > 0;

			// Calculate total sleep in hours (decimal) for charts
			const totalSleepHours =
				stats.totalSleepSeconds > 0 ? Math.round((stats.totalSleepSeconds / 3600) * 10) / 10 : 0;

			// Format entry as M/D/YY (e.g., "2/15/26")
			const [yr, mo, dy] = dateStr.split("-");
			const entryLabel = `${Number(mo)}/${Number(dy)}/${yr.slice(-2)}`;

			changes.push({
				type: "upsert" as const,
				key: entryLabel,
				icon: Builder.notionIcon("calendar", "blue"),
				properties: {
					Entry: Builder.title(entryLabel),
					Date: Builder.date(dateStr),
					"Sleep Score": Builder.number(dailySleep?.score ?? 0),
					"Readiness Score": Builder.number(readiness?.score ?? 0),
					"Activity Score": Builder.number(activity?.score ?? 0),
					"Total Sleep": Builder.richText(totalSleepFormatted),
					"Total Sleep (Hours)": Builder.number(totalSleepHours),
					"Resting Heart Rate": Builder.number(stats.lowestHeartRate ?? 0),
					"Bedtime": Builder.richText(bedtime ?? ""),
					"Wake Time": Builder.richText(stats.wakeTime ?? ""),
					"Deep Sleep (Hours)": Builder.number(stats.deepSleepHours),
					"REM Sleep (Hours)": Builder.number(stats.remSleepHours),
					"Sleep Efficiency": Builder.number(stats.sleepEfficiency),
					"HRV": Builder.number(stats.hrv),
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
			nextState: nextOffset <= 30 ? { currentDayOffset: nextOffset } : undefined,
		};
	},
});
