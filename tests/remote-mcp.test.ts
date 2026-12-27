import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { CloudDocument, CloudStore } from "../cloud/handler";
import { createPrivateMcp } from "../cloud/mcp";
import { fixture } from "./mcp-oauth.test";

const piece = (id: string) => ({
	id,
	name: `Piece ${id}`,
	category: "Tops",
	subtype: "Tee",
	color: "black",
	material: "cotton",
	image: `asset:${"a".repeat(64)}`,
	source: "photo",
	wardrobeStatus: "owned",
	privateUnpublishedField: "keep me",
});
async function setup(scope?: string) {
	const f = fixture();
	let tokens: Awaited<ReturnType<typeof f.connect>>;
	if (scope) {
		const p = f.parameters();
		p.set("scope", scope);
		const callback = await f.approve(await f.begin(p));
		tokens = await f.oauth.exchange(
			f.exchangeParameters(callback.searchParams.get("code")!),
		);
	} else tokens = await f.connect();
	let document: CloudDocument = {
		garments: [piece("one"), { ...piece("two"), wardrobeStatus: "wishlist" }],
		looks: [
			{
				id: "existing",
				name: "Original",
				itemIds: ["one"],
				createdAt: "2026-01-01",
				angle: 4,
				note: "Keep original note",
				favorite: true,
				frames: [],
				pieces: [piece("one")],
				arbitraryPreserved: { nested: 12 },
			},
		],
	};
	let revision = 4;
	let writes = 0;
	const store: CloudStore = {
		async entitled() {
			return true;
		},
		async read(uid) {
			expect(uid).toBe("owner1");
			return { revision, document: structuredClone(document) };
		},
		async write(uid, expected, next) {
			expect(uid).toBe("owner1");
			if (revision !== expected) return null;
			document = structuredClone(next);
			revision++;
			writes++;
			return { revision, document };
		},
	};
	const mcp = createPrivateMcp({
		oauth: f.oauth,
		store,
		signingSecret: "s".repeat(64),
		now: f.now,
	});
	const rpc = async (
		method: string,
		params: Record<string, unknown> = {},
		token = tokens.access_token,
	) => {
		const response = await mcp(
			new Request("https://api.example.test/mcp", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...(token ? { Authorization: `Bearer ${token}` } : {}),
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
			}),
		);
		return { response, body: await response.json() };
	};
	return {
		...f,
		rpc,
		document: () => document,
		revision: () => revision,
		writes: () => writes,
	};
}
describe("private remote wardrobe tools", () => {
	test("advertises the DayWear mark and styling instructions on initialization", async () => {
		const f = await setup();
		const modern = await f.rpc("initialize", { protocolVersion: "2025-11-25" });
		expect(modern.body.result.serverInfo).toMatchObject({ name: "daywear-private", title: "DayWear Agent" });
		const [icon] = modern.body.result.serverInfo.icons;
		expect(icon.mimeType).toBe("image/png");
		expect(Buffer.from(icon.src.split(",")[1], "base64").subarray(1, 4).toString()).toBe("PNG");
		expect(modern.body.result.instructions).toContain("Search owned pieces");
		const legacy = await f.rpc("initialize", { protocolVersion: "2025-06-18" });
		expect(legacy.body.result.serverInfo.icons).toBeUndefined();
	});

	test("finds curated descriptions and keeps fit observations and source evidence distinct", async () => {
		const f = await setup("daywear.read");
		const imported = {
			...piece("shirt"), name: "Shirt", color: "white", material: "Not confirmed",
			catalogDescription: "Roomy popover with a French placket.",
			catalogFitNote: "The owner finds the sleeves long.",
			videoEvidence: { notes: "Raw recording context stays private." },
		};
		f.document().garments.push(imported);
		f.document().fitData = { pieces: { shirt: { description: "White weekend shirt", score: 4 } } };
		const call = (name: string, argumentsValue: Record<string, unknown>) => f.rpc("tools/call", { name, arguments: argumentsValue });
		const get = await call("get_piece", { id: "shirt", includeImages: false });
		expect(get.body.result.structuredContent.piece).toMatchObject({
			description: "White weekend shirt", descriptionSource: "owner",
			catalogFitNote: imported.catalogFitNote, pieceFit: { score: 4 },
		});
		expect(JSON.stringify(get.body)).not.toContain("Raw recording context");
		const list = await call("list_pieces", { query: "French placket" });
		expect(list.body.result.structuredContent.pieces).toEqual([expect.objectContaining({ id: "shirt" })]);
		const compose = await call("compose_fit", { itemIds: ["one", "shirt"] });
		expect(compose.body.result.structuredContent.pieces).toEqual([
			expect.objectContaining({ id: "one", description: "Black Tee. Recorded material is cotton.", descriptionSource: "recorded-fields" }),
			expect.objectContaining({ id: "shirt", fitScore: 4, catalogFitNote: imported.catalogFitNote }),
		]);
		delete f.document().fitData!.pieces.shirt;
		const withoutOverride = await call("get_piece", { id: "shirt", includeImages: false });
		expect(withoutOverride.body.result.structuredContent.piece).toMatchObject({
			description: imported.catalogDescription, descriptionSource: "catalog",
		});
		expect(f.writes()).toBe(0);
	});

	test("advertises eight bounded tools and OAuth auth policies without data", async () => {
		const f = await setup();
		const { body } = await f.rpc("tools/list");
		expect(body.result.tools).toHaveLength(8);
		expect(
			body.result.tools.every(
				(tool: {
					securitySchemes: unknown;
					inputSchema: { additionalProperties: boolean };
				}) =>
					tool.securitySchemes &&
					tool.inputSchema.additionalProperties === false,
			),
		).toBe(true);
		expect(JSON.stringify(body)).not.toContain("Piece one");
	});
	test("finds owned khaki trousers and reads fit details without any media", async () => {
		const f = await setup("daywear.read");
		f.document().garments.push({
			...piece("khaki"), name: "Pleated trousers", category: "Bottoms", subtype: "Trousers",
			color: "Light khaki", brand: "Example A", size: "36 × 32",
		});
		f.document().fitData = {
			profile: { allowAgentSizing: false, bodyMeasurements: { waistCircumference: 89.2 } },
			pieces: { khaki: { description: "High rise and roomy leg", score: 5, fitsWell: "Seat and thighs", fitIssues: "Extra room at waist",
				garmentMeasurements: { waistCircumference: 95.25, inseam: 81.28 }, measurementSource: { kind: "measured" } } },
		};
		const search = await f.rpc("tools/call", { name: "list_pieces", arguments: { query: "khaki pants", status: "owned" } });
		expect(search.body.result.structuredContent.pieces).toEqual([
			expect.objectContaining({ id: "khaki", size: "36 × 32", fitScore: 5, hasGarmentMeasurements: true }),
		]);
		const record = await f.rpc("tools/call", { name: "get_piece", arguments: { id: "khaki", includeImages: false } });
		const value = record.body.result.structuredContent.piece;
		expect(value.pieceFit).toEqual(f.document().fitData!.pieces.khaki);
		expect(value.garmentMeasurementUnit).toBe("cm");
		expect(value.images).toBeUndefined();
		expect(JSON.stringify(record.body)).not.toContain("89.2");
	});

	test("compares a candidate chart without exposing private body profile", async () => {
		const f = await setup("daywear.read");
		const garment = { ...piece("anchor"), name: "Worn khaki trousers", category: "Bottoms", subtype: "Trousers", size: "36 × 32" };
		f.document().garments.push(garment);
		f.document().fitData = {
			profile: { allowAgentSizing: false, bodyMeasurements: { waistCircumference: 89.2, inseam: 80.7 } },
			pieces: { anchor: { score: 5, garmentMeasurements: { waistCircumference: 91.44, inseam: 81.28 }, measurementSource: { kind: "measured" } } },
		};
		const candidate = { name: "Candidate chinos", category: "Bottoms", subtype: "Chinos", unit: "in", basis: "garment",
			sourceUrl: "https://retailer.example/exact-size-chart", sizes: [
				{ size: "34 × 32", measurements: { waistCircumference: 36, inseam: 32 } },
				{ size: "36 × 32", measurements: { waistCircumference: 38, inseam: 32 } },
			] };
		const run = (value: unknown, token?: string) => f.rpc("tools/call", { name: "compare_sizing", arguments: { candidate: value, referencePieceIds: ["anchor"] } }, token);
		const comparison = await run(candidate);
		expect(comparison.body.result.structuredContent).toMatchObject({ status: "closest_match", sourceUrl: candidate.sourceUrl, rankings: [expect.objectContaining({size: "34 × 32"}), expect.objectContaining({size: "36 × 32"})] });
		const bodyCandidate = { ...candidate, basis: "body", sizes: [
			{ size: "34", measurements: { waistCircumference: { min: 34, max: 36 }, inseam: { min: 31, max: 33 } } },
			{ size: "36", measurements: { waistCircumference: { min: 36, max: 38 }, inseam: { min: 31, max: 33 } } },
		] };
		const deniedBody = await run(bodyCandidate);
		expect(deniedBody.body.result.structuredContent.status).toBe("insufficient_evidence");
		f.document().fitData!.profile!.allowAgentSizing = true;
		const allowedBody = await run(bodyCandidate);
		expect(allowedBody.body.result.structuredContent.rankings[0].size).toBe("34");
		expect(JSON.stringify(allowedBody.body)).not.toContain("89.2");
		expect(JSON.stringify(allowedBody.body)).not.toContain("80.7");
		expect((await run({ ...candidate, sourceUrl: "javascript:alert(1)" })).body.error.code).toBe(-32602);
		expect((await run(candidate, "")).response.status).toBe(401);
		expect(f.writes()).toBe(0);
	});

	test("missing credentials produce an auth challenge and no private data", async () => {
		const f = await setup();
		const { body, response } = await f.rpc(
			"tools/call",
			{ name: "list_pieces" },
			"",
		);
		expect(response.status).toBe(401);
		expect(body.result.isError).toBe(true);
		expect(body.result._meta["mcp/www_authenticate"][0]).toContain(
			"resource_metadata",
		);
		expect(response.headers.get("WWW-Authenticate")).toContain("invalid_token");
		expect(JSON.stringify(body)).not.toContain("Piece one");
	});
	test("generic clients get HTTP401 and discovery before content negotiation", async () => {
		const f = fixture();
		const store: CloudStore = {
			async entitled() {
				return true;
			},
			async read() {
				throw new Error("must not read");
			},
			async write() {
				throw new Error("must not write");
			},
		};
		const handler = createPrivateMcp({
			oauth: f.oauth,
			store,
			signingSecret: "s".repeat(64),
		});
		for (const method of ["GET", "POST"]) {
			const response = await handler(
				new Request("https://api.example.test/mcp", { method }),
			);
			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toContain(
				"/.well-known/oauth-protected-resource",
			);
		}
		const tokens = await f.connect();
		const row = f.store.records.get(
			`access_${createHash("sha256").update(tokens.access_token).digest("hex")}`,
		)!;
		row.resource = "https://other.test/mcp";
		const response = await handler(
			new Request("https://api.example.test/mcp", {
				method: "POST",
				headers: { Authorization: `Bearer ${tokens.access_token}` },
			}),
		);
		expect(response.status).toBe(401);
		expect(JSON.stringify(await response.json())).not.toContain("Piece one");
	});
	test("search filters and pagination are backed by owner records", async () => {
		const f = await setup();
		const { body } = await f.rpc("tools/call", {
			name: "list_pieces",
			arguments: { status: "wishlist", query: "two", limit: 1 },
		});
		expect(
			body.result.structuredContent.pieces.map((p: { id: string }) => p.id),
		).toEqual(["two"]);
		expect(body.result.structuredContent.revision).toBe(4);
		expect(JSON.stringify(body)).not.toContain("privateUnpublishedField");
		const empty = await f.rpc("tools/call", {
			name: "list_pieces",
			arguments: { query: "missing" },
		});
		expect(empty.body.result.structuredContent.note).toContain("No wardrobe");
	});
	test("piece details issue only requested account-scoped media and exclude source recordings", async () => {
		const f = await setup();
		const { body } = await f.rpc("tools/call", {
			name: "get_piece",
			arguments: { id: "one" },
		});
		expect(body.result.structuredContent.piece.images.front.full).toContain(
			"/v1/media/owner1/",
		);
		expect(body.result.structuredContent.piece.images.front.full).toContain(
			"sig=",
		);
		expect(JSON.stringify(body)).not.toContain("privateUnpublishedField");
	});
	test("compose validates exact IDs without mutation", async () => {
		const f = await setup();
		const { body } = await f.rpc("tools/call", {
			name: "compose_fit",
			arguments: { itemIds: ["one", "two"] },
		});
		expect(body.result.structuredContent.saved).toBe(false);
		expect(f.writes()).toBe(0);
		const missing = await f.rpc("tools/call", {
			name: "compose_fit",
			arguments: { itemIds: ["unknown"] },
		});
		expect(missing.body.result.isError).toBe(true);
	});
	test("save and identical replay preserve every original field and create one fit", async () => {
		const f = await setup();
		const before = structuredClone(f.document());
		const args = {
			name: "Agent fit",
			itemIds: ["one", "two"],
			expectedRevision: 4,
			requestId: "request-1234567890",
		};
		const first = await f.rpc("tools/call", {
			name: "save_fit",
			arguments: args,
		});
		expect(first.body.result.structuredContent.revision).toBe(5);
		expect(f.document().garments).toEqual(before.garments);
		expect(f.document().looks[0]).toEqual(before.looks[0]);
		expect(f.document().looks).toHaveLength(2);
		const retry = await f.rpc("tools/call", {
			name: "save_fit",
			arguments: args,
		});
		expect(retry.body.result.structuredContent.alreadySaved).toBe(true);
		expect(f.writes()).toBe(1);
		const altered = await f.rpc("tools/call", {
			name: "save_fit",
			arguments: { ...args, name: "Other" },
		});
		expect(altered.body.result.isError).toBe(true);
		expect(f.writes()).toBe(1);
	});
	test("saved fit snapshots preserve composition order after wardrobe edits and removals", async () => {
		const f = await setup();
		const original = structuredClone(f.document().garments);
		const saved = await f.rpc("tools/call", {
			name: "save_fit",
			arguments: {
				name: "Snapshot fit",
				itemIds: ["two", "one"],
				expectedRevision: 4,
				requestId: "snapshot-request-123",
			},
		});
		const fitId = saved.body.result.structuredContent.fit.id;
		const fit = f.document().looks.find((look) => look.id === fitId)!;
		expect(fit.pieces).toEqual([original[1], original[0]]);
		f.document().garments[1].name = "Changed later";
		f.document().garments[1].image = `asset:${"b".repeat(64)}`;
		f.document().garments.splice(0, 1);
		expect(fit.pieces).toEqual([original[1], original[0]]);
		const read = await f.rpc("tools/call", {
			name: "get_saved_fit",
			arguments: { id: fitId },
		});
		expect(
			read.body.result.structuredContent.pieces.map(
				(entry: { id: string }) => entry.id,
			),
		).toEqual(["two", "one"]);
		expect(read.body.result.structuredContent.pieces[0].name).toBe(
			original[1].name,
		);
		expect(
			read.body.result.structuredContent.pieces[0].images.front.full,
		).toContain("a".repeat(64));
		expect(
			read.body.result.structuredContent.pieces.every(
				(entry: { pieceSource: string }) =>
					entry.pieceSource === "saved-snapshot",
			),
		).toBe(true);
		expect(read.body.result.structuredContent.missingCurrentPieceIds).toEqual([
			"one",
		]);
		expect(read.body.result.structuredContent.missingPieceIds).toEqual([]);
		const retry = await f.rpc("tools/call", {
			name: "save_fit",
			arguments: {
				name: "Snapshot fit",
				itemIds: ["two", "one"],
				expectedRevision: 4,
				requestId: "snapshot-request-123",
			},
		});
		expect(retry.body.result.structuredContent.alreadySaved).toBe(true);
		expect(fit.pieces).toEqual([original[1], original[0]]);
	});

	test("stale revision cannot overwrite current data", async () => {
		const f = await setup();
		const before = structuredClone(f.document());
		const { body } = await f.rpc("tools/call", {
			name: "save_fit",
			arguments: {
				name: "No",
				itemIds: ["one"],
				expectedRevision: 3,
				requestId: "stale-request-1234",
			},
		});
		expect(body.result.isError).toBe(true);
		expect(f.document()).toEqual(before);
		expect(f.writes()).toBe(0);
	});
	test("updating fit changes only explicitly whitelisted fields", async () => {
		const f = await setup();
		const before = structuredClone(f.document());
		const { body } = await f.rpc("tools/call", {
			name: "update_fit",
			arguments: {
				id: "existing",
				expectedRevision: 4,
				patch: { name: "Renamed", note: "" },
			},
		});
		expect(body.result.structuredContent.fit.name).toBe("Renamed");
		expect(f.document().looks[0]).toEqual({
			...before.looks[0],
			name: "Renamed",
			note: "",
		});
		expect(f.document().garments).toEqual(before.garments);
	});
	test("UID injection, oversized input, arbitrary patch fields and duplicate IDs fail before state access", async () => {
		const f = await setup();
		for (const [name, args] of [
			["list_pieces", { uid: "other" }],
			["list_pieces", { limit: 51 }],
			["compose_fit", { itemIds: ["one", "one"] }],
			[
				"update_fit",
				{ id: "existing", expectedRevision: 4, patch: { itemIds: ["two"] } },
			],
		] as const) {
			const { body } = await f.rpc("tools/call", { name, arguments: args });
			expect(body.error.code).toBe(-32602);
		}
		expect(f.writes()).toBe(0);
	});
	test("read grant cannot save even if valid data supplied", async () => {
		const f = await setup("daywear.read");
		const { body } = await f.rpc("tools/call", {
			name: "save_fit",
			arguments: {
				name: "No",
				itemIds: ["one"],
				expectedRevision: 4,
				requestId: "readonly-request123",
			},
		});
		expect(body.result.isError).toBe(true);
		expect(body.result._meta["mcp/www_authenticate"][0]).toContain(
			"insufficient_scope",
		);
		expect(f.writes()).toBe(0);
	});
	test("saved fit inspection uses current pieces and returns no raw arbitrary payload", async () => {
		const f = await setup();
		const { body } = await f.rpc("tools/call", {
			name: "get_saved_fit",
			arguments: { id: "existing" },
		});
		expect(body.result.structuredContent.fit.name).toBe("Original");
		expect(body.result.structuredContent.pieces[0].id).toBe("one");
		expect(JSON.stringify(body)).not.toContain("arbitraryPreserved");
	});
});
