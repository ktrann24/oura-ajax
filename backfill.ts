// One-time script to backfill 31 days of Oura data
// Run with: npx tsx --env-file=.env backfill.ts

async function backfill() {
	const token = process.env.OURA_ACCESS_TOKEN;
	if (!token) {
		throw new Error("OURA_ACCESS_TOKEN not set");
	}

	console.log("Starting backfill of 31 days of Oura data...\n");

	for (let dayOffset = 31; dayOffset >= 1; dayOffset--) {
		const targetDate = new Date();
		targetDate.setDate(targetDate.getDate() - dayOffset);
		const dateStr = targetDate.toISOString().split("T")[0];

		console.log(`Processing ${dateStr} (day ${32 - dayOffset}/31)...`);

		try {
			// Fetch data from Oura API for this specific date
			const dailySleepUrl = new URL("https://api.ouraring.com/v2/usercollection/daily_sleep");
			dailySleepUrl.searchParams.set("start_date", dateStr);
			dailySleepUrl.searchParams.set("end_date", dateStr);

			const sleepSessionsUrl = new URL("https://api.ouraring.com/v2/usercollection/sleep");
			const previousDay = new Date(targetDate);
			previousDay.setDate(previousDay.getDate() - 1);
			sleepSessionsUrl.searchParams.set("start_date", previousDay.toISOString().split("T")[0]);
			sleepSessionsUrl.searchParams.set("end_date", dateStr);

			const readinessUrl = new URL("https://api.ouraring.com/v2/usercollection/daily_readiness");
			readinessUrl.searchParams.set("start_date", dateStr);
			readinessUrl.searchParams.set("end_date", dateStr);

			const activityUrl = new URL("https://api.ouraring.com/v2/usercollection/daily_activity");
			const activityEndDate = new Date(targetDate);
			activityEndDate.setDate(activityEndDate.getDate() + 1);
			activityUrl.searchParams.set("start_date", dateStr);
			activityUrl.searchParams.set("end_date", activityEndDate.toISOString().split("T")[0]);

			// Fetch all data in parallel
			const [dailySleepRes, sleepSessionsRes, readinessRes, activityRes] = await Promise.all([
				fetch(dailySleepUrl.toString(), { headers: { Authorization: `Bearer ${token}` } }),
				fetch(sleepSessionsUrl.toString(), { headers: { Authorization: `Bearer ${token}` } }),
				fetch(readinessUrl.toString(), { headers: { Authorization: `Bearer ${token}` } }),
				fetch(activityUrl.toString(), { headers: { Authorization: `Bearer ${token}` } }),
			]);

			const dailySleep = dailySleepRes.ok ? (await dailySleepRes.json()).data[0] : null;
			const sleepSessions = sleepSessionsRes.ok ? (await sleepSessionsRes.json()).data : [];
			const readiness = readinessRes.ok ? (await readinessRes.json()).data[0] : null;
			const activity = activityRes.ok ? (await activityRes.json()).data[0] : null;

			// Find relevant sleep session
			const relevantSession = sleepSessions.find((s: any) => s.day === dateStr);

			let bedtime = "";
			let wakeTime = "";
			let totalSleep = "";
			let heartRate = 0;
			let ringWorn = false;

			if (relevantSession) {
				if (relevantSession.bedtime_start) {
					bedtime = new Date(relevantSession.bedtime_start).toLocaleTimeString("en-US", {
						hour: "numeric",
						minute: "2-digit",
						hour12: true,
						timeZone: "America/Los_Angeles"
					});
				}
				if (relevantSession.bedtime_end) {
					wakeTime = new Date(relevantSession.bedtime_end).toLocaleTimeString("en-US", {
						hour: "numeric",
						minute: "2-digit",
						hour12: true,
						timeZone: "America/Los_Angeles"
					});
				}
				if (relevantSession.total_sleep_duration) {
					const hours = Math.floor(relevantSession.total_sleep_duration / 3600);
					const minutes = Math.floor((relevantSession.total_sleep_duration % 3600) / 60);
					totalSleep = `${hours} hrs ${minutes} min`;
				}
				if (relevantSession.lowest_heart_rate) {
					heartRate = relevantSession.lowest_heart_rate;
				}
			}

			ringWorn = (dailySleep?.score > 0) || (readiness?.score > 0) || (relevantSession?.total_sleep_duration > 0);

			console.log(`  Sleep: ${dailySleep?.score || 0}, Readiness: ${readiness?.score || 0}, Activity: ${activity?.score || 0}`);
			console.log(`  Bedtime: ${bedtime || "N/A"}, Wake: ${wakeTime || "N/A"}, Total: ${totalSleep || "N/A"}`);
			console.log(`  Heart Rate: ${heartRate || 0}, Ring Worn: ${ringWorn ? "Yes" : "No"}\n`);

		} catch (error) {
			console.error(`  Error processing ${dateStr}:`, error);
		}

		// Small delay to avoid rate limiting
		await new Promise(resolve => setTimeout(resolve, 200));
	}

	console.log("Backfill complete! Now deploy the worker to sync this data to Notion.");
	console.log("Run: npm run build && npx workers deploy && npx workers exec ouraDailySync");
}

backfill().catch(console.error);
