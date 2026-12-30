import { eq, inArray } from "drizzle-orm";
import type { getDb } from "@mailflare/plugin-sdk/host/db";
import { bookingEvents } from "@mailflare/plugin-sdk/host/db/schema";
import { isMissingColumnError } from "@mailflare/plugin-sdk/host/lib/database-errors";
import { ensureMeetingLink, cancelMeetingForEvent } from "@mailflare/plugin-sdk/host/lib/meetings/service";

type Db = ReturnType<typeof getDb>;

/**
 * Every `booking_events` column except `video_call`: whole-row selects would fail on installs where the
 * migration has not run yet, so reads name the columns and `withVideoCallFlags` adds the toggle back.
 */
export const bookingEventColumns = {
	id: bookingEvents.id,
	userId: bookingEvents.userId,
	name: bookingEvents.name,
	slug: bookingEvents.slug,
	description: bookingEvents.description,
	color: bookingEvents.color,
	hostIds: bookingEvents.hostIds,
	durationMinutes: bookingEvents.durationMinutes,
	location: bookingEvents.location,
	weekdays: bookingEvents.weekdays,
	startTime: bookingEvents.startTime,
	endTime: bookingEvents.endTime,
	timeRanges: bookingEvents.timeRanges,
	timeZone: bookingEvents.timeZone,
	enabled: bookingEvents.enabled,
	createdAt: bookingEvents.createdAt,
	updatedAt: bookingEvents.updatedAt,
};

/** Thrown when video is switched on before the migration that adds `video_call`. */
export class VideoCallUnavailableError extends Error {
	constructor() {
		super("Apply the pending database migration (Admin → Overview) before adding a video call to a booking page.");
	}
}

/**
 * Whether each event adds a video room per booking. Before the migration the column is absent and every
 * event reads as off, so existing pages keep working (the confirmation-templates precedent).
 */
export async function getVideoCallFlags(db: Db, eventIds: string[]): Promise<Map<string, boolean>> {
	if (!eventIds.length) return new Map();
	try {
		const rows = await db.select({ id: bookingEvents.id, videoCall: bookingEvents.videoCall }).from(bookingEvents).where(inArray(bookingEvents.id, eventIds));
		return new Map(rows.map((row) => [row.id, row.videoCall === true]));
	} catch (error) {
		if (isMissingColumnError(error)) return new Map();
		throw error;
	}
}

/** Adds `videoCall` to events read without the column, false where it is off or not migrated yet. */
export async function withVideoCallFlags<T extends { id: string }>(db: Db, events: T[]): Promise<(T & { videoCall: boolean })[]> {
	const flags = await getVideoCallFlags(db, events.map((event) => event.id));
	return events.map((event) => ({ ...event, videoCall: flags.get(event.id) ?? false }));
}

/** Saves the toggle separately from the event row, so saving an event still works before the migration. */
export async function saveVideoCallFlag(db: Db, eventId: string, videoCall: boolean): Promise<void> {
	try {
		await db.update(bookingEvents).set({ videoCall }).where(eq(bookingEvents.id, eventId));
	} catch (error) {
		if (!isMissingColumnError(error)) throw error;
		if (videoCall) throw new VideoCallUnavailableError();
	}
}

/**
 * The unique room for one booking, or null when it cannot be made. Never throws: the booking already
 * stands, and the guest still gets the static location (mirrors the confirmation email precedent).
 * `requestId`/`eventRef` are the booking group id, so a retry returns the same room and cancelling the
 * booking can find it again.
 */
export async function bookingMeetingUrl(
	env: CloudflareEnv,
	input: { userId: string; groupId: string; title: string; startsAt: string; endsAt: string },
	ensure: typeof ensureMeetingLink = ensureMeetingLink,
): Promise<string | null> {
	try {
		const link = await ensure(env, {
			userId: input.userId,
			eventRef: input.groupId,
			requestId: input.groupId,
			title: input.title,
			startsAt: new Date(input.startsAt),
			endsAt: new Date(input.endsAt),
			video: true,
		});
		return link.joinUrl || null;
	} catch (error) {
		console.error("Booking video room failed; keeping the static location", { groupId: input.groupId, error });
		return null;
	}
}

/** Cancels a booking's room. Never throws: freeing the time matters more than closing the room. */
export async function cancelBookingMeeting(env: CloudflareEnv, userId: string, groupId: string): Promise<void> {
	await cancelMeetingForEvent(env, userId, groupId).catch((error: unknown) => console.warn("Cancelling a booking video room failed", error));
}
