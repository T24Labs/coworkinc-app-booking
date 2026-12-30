import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const migrations = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The same column, defaulting off, in every dialect Mailflare runs on.
for (const dialect of ["sqlite", "pg", "mysql"]) {
	test(`${dialect} migration adds booking_events.video_call defaulting off`, () => {
		const sql = readFileSync(join(migrations, dialect, "0002_video_call.sql"), "utf8");
		assert.match(sql, /ALTER TABLE [`"]booking_events[`"] ADD( COLUMN)? [`"]video_call[`"]/);
		assert.match(sql, /DEFAULT (0|false)/i);
		assert.match(sql, /NOT NULL/i);
	});
}
