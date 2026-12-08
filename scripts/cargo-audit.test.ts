// node --test scripts/cargo-audit.test.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	ACCEPTED,
	type Accepted,
	type Finding,
	findings,
	judge,
	LOCKS,
	type Report,
} from "./cargo-audit.ts";

const pkg = (name: string, version: string) => ({ name, version });
const advisory = (id: string, title = `${id} title`) => ({ id, title });

const report: Report = {
	vulnerabilities: {
		list: [
			{ advisory: advisory("RUSTSEC-2026-0001", "Timing leak"), package: pkg("leaky", "1.0.0") },
		],
	},
	warnings: {
		unmaintained: [
			{
				kind: "unmaintained",
				advisory: advisory("RUSTSEC-2026-0002"),
				package: pkg("old", "0.1.0"),
			},
		],
		unsound: [
			{ kind: "unsound", advisory: advisory("RUSTSEC-2026-0003"), package: pkg("shaky", "2.0.0") },
		],
		yanked: [{ kind: "yanked", advisory: null, package: pkg("pulled", "3.0.0") }],
	},
};

const finding = (id: string, kind = "vulnerability"): Finding => ({
	id,
	kind,
	crate: "c 1.0.0",
	title: "t",
});
const accept = (id: string, locks: Accepted["locks"]): Accepted => ({ id, locks, why: "because" });

describe("findings", () => {
	it("lists vulnerabilities and every kind of warning, a yanked crate without an id", () => {
		assert.deepEqual(findings(report), [
			{
				id: "RUSTSEC-2026-0001",
				kind: "vulnerability",
				crate: "leaky 1.0.0",
				title: "Timing leak",
			},
			{
				id: "RUSTSEC-2026-0002",
				kind: "unmaintained",
				crate: "old 0.1.0",
				title: "RUSTSEC-2026-0002 title",
			},
			{
				id: "RUSTSEC-2026-0003",
				kind: "unsound",
				crate: "shaky 2.0.0",
				title: "RUSTSEC-2026-0003 title",
			},
			{ id: "", kind: "yanked", crate: "pulled 3.0.0", title: "yanked" },
		]);
	});

	it("reads a clean report as nothing found", () => {
		assert.deepEqual(findings({ vulnerabilities: { list: [] }, warnings: {} }), []);
	});
});

describe("judge", () => {
	it("fails on a vulnerability nobody accepted", () => {
		const v = judge({ core: [finding("RUSTSEC-2026-0001")], desktop: [] }, []);
		assert.equal(v.failures.length, 1);
		assert.match(v.failures[0] ?? "", /^core: RUSTSEC-2026-0001 /);
	});

	it("fails on an unsound crate too", () => {
		const v = judge({ core: [], desktop: [finding("RUSTSEC-2026-0003", "unsound")] }, []);
		assert.match(v.failures[0] ?? "", /^desktop: RUSTSEC-2026-0003 .*unsound/);
	});

	it("passes an advisory accepted for that lockfile", () => {
		const v = judge(
			{ core: [finding("RUSTSEC-2026-0001")], desktop: [finding("RUSTSEC-2026-0001")] },
			[accept("RUSTSEC-2026-0001", ["core", "desktop"])],
		);
		assert.deepEqual(v.failures, []);
		assert.equal(v.accepted.length, 2);
	});

	it("doesn't let an advisory accepted for one lockfile pass in the other", () => {
		const v = judge(
			{ core: [finding("RUSTSEC-2026-0001")], desktop: [finding("RUSTSEC-2026-0001")] },
			[accept("RUSTSEC-2026-0001", ["core"])],
		);
		assert.equal(v.failures.length, 1);
		assert.match(v.failures[0] ?? "", /^desktop: /);
	});

	it("only notes unmaintained and yanked crates", () => {
		const v = judge(
			{ core: [finding("RUSTSEC-2026-0002", "unmaintained"), finding("", "yanked")], desktop: [] },
			[],
		);
		assert.deepEqual(v.failures, []);
		assert.equal(v.notes.length, 2);
	});

	it("fails on an accepted advisory a lockfile no longer has, so the list can't go stale", () => {
		const v = judge({ core: [finding("RUSTSEC-2026-0001")], desktop: [] }, [
			accept("RUSTSEC-2026-0001", ["core", "desktop"]),
		]);
		assert.deepEqual(v.failures, [
			"desktop: RUSTSEC-2026-0001 is accepted but no longer found; take it out of ACCEPTED",
		]);
	});
});

describe("ACCEPTED", () => {
	it("gives each advisory once, with a reason and the lockfiles it covers", () => {
		const ids = ACCEPTED.map((a) => a.id);
		assert.equal(new Set(ids).size, ids.length);
		for (const a of ACCEPTED) {
			assert.match(a.id, /^RUSTSEC-\d{4}-\d{4}$/);
			assert.ok(a.why.length > 20, `${a.id} needs a reason`);
			assert.ok(a.locks.length > 0 && a.locks.every((l) => l in LOCKS), `${a.id} lockfiles`);
		}
	});
});
