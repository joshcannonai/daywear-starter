import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { firestoreOAuthStore } from "../cloud/google";
import { createCloudHandler } from "../cloud/handler";
import {
	createOAuthService,
	tokenHash,
	validateOAuthConfig,
} from "../cloud/oauth";
import { memoryOAuthStore } from "../cloud/oauth-store";
import { createRemoteRoutes } from "../cloud/remote-routes";

const issuer = "https://api.example.test";
const consentOrigin = "https://daywear.example.test";
const redirect = "https://agent.example.test/callback";
const principal = {
	uid: "owner1",
	email: "owner@example.test",
	emailVerified: true,
};
export function fixture() {
	let time = 1_800_000_000_000;
	let enabled = true;
	const store = memoryOAuthStore();
	const oauth = createOAuthService(
		{
			issuer,
			consentOrigin,
			ownerEmail: principal.email,
			clients: [{ id: "agent", name: "Owner agent", redirectUris: [redirect] }],
		},
		{
			store,
			now: () => time,
			async verifyToken(token) {
				if (token !== "firebase-owner")
					throw new Error("Invalid Firebase token");
				return principal;
			},
			async verifyPrincipal() {
				if (!enabled) throw new Error("Disabled identity");
				return principal;
			},
			async entitled() {
				return enabled;
			},
		},
	);
	const verifier = "v".repeat(64);
	const challenge = createHash("sha256").update(verifier).digest("base64url");
	const parameters = () =>
		new URLSearchParams({
			client_id: "agent",
			response_type: "code",
			redirect_uri: redirect,
			resource: oauth.resource,
			scope: "daywear.read daywear.fits.write",
			state: "unpredictable-client-state",
			code_challenge: challenge,
			code_challenge_method: "S256",
		});
	const begin = async (params = parameters()) =>
		new URL(await oauth.authorize(params)).searchParams.get("request")!;
	const approve = async (requestToken: string) =>
		new URL(
			(await oauth.approve(requestToken, "firebase-owner", true)).redirect,
		);
	const exchangeParameters = (code: string) =>
		new URLSearchParams({
			client_id: "agent",
			resource: oauth.resource,
			grant_type: "authorization_code",
			code,
			code_verifier: verifier,
			redirect_uri: redirect,
		});
	const connect = async () => {
		const requestToken = await begin();
		const target = await approve(requestToken);
		return oauth.exchange(exchangeParameters(target.searchParams.get("code")!));
	};
	return {
		oauth,
		store,
		parameters,
		begin,
		approve,
		exchangeParameters,
		connect,
		advance: (ms: number) => {
			time += ms;
		},
		disable: () => {
			enabled = false;
		},
		now: () => time,
	};
}
describe("owner agent OAuth", () => {
	test("full request, explicit consent and PKCE exchange stores only hashes of credentials", async () => {
		const f = fixture();
		const request = await f.begin();
		expect((await f.oauth.request(request)).client.name).toBe("Owner agent");
		const callback = await f.approve(request);
		expect(callback.origin + callback.pathname).toBe(redirect);
		expect(callback.searchParams.get("state")).toBe(
			"unpredictable-client-state",
		);
		expect(callback.searchParams.get("iss")).toBe(issuer);
		const code = callback.searchParams.get("code")!;
		const tokens = await f.oauth.exchange(f.exchangeParameters(code));
		expect(
			(await f.oauth.authenticate(tokens.access_token, ["daywear.read"])).uid,
		).toBe("owner1");
		const persisted = JSON.stringify([...f.store.records]);
		for (const secret of [
			request,
			code,
			tokens.access_token,
			tokens.refresh_token,
		])
			expect(persisted).not.toContain(secret);
		expect(
			f.store.records.has(`access_${tokenHash(tokens.access_token)}`),
		).toBe(true);
		await expect(
			f.oauth.exchange(f.exchangeParameters(code)),
		).rejects.toThrow();
		await expect(f.approve(request)).rejects.toThrow();
	});
	test("unknown client, redirects, resources, scope, duplicate parameters and missing state fail closed", async () => {
		const f = fixture();
		for (const [key, value] of [
			["client_id", "other"],
			["redirect_uri", "https://evil.test"],
			["resource", "https://other.test/mcp"],
			["code_challenge_method", "plain"],
			["scope", "admin"],
			["state", ""],
		]) {
			const p = f.parameters();
			p.set(key, value);
			await expect(f.begin(p)).rejects.toThrow();
		}
		const p = f.parameters();
		p.append("client_id", "agent");
		await expect(f.begin(p)).rejects.toThrow();
		expect(() =>
			validateOAuthConfig({
				issuer,
				consentOrigin,
				ownerEmail: principal.email,
				clients: [
					{ id: "x", name: "X", redirectUris: ["http://evil.test/callback"] },
				],
			}),
		).toThrow();
	});
	test("optional ui_locales accepts bounded language preferences without changing authorization", async () => {
		for (const locales of [
			"en-US",
			"en-US fr-CA zh-Hant",
			"de-DE-u-co-phonebk",
			"x-private i-klingon",
		]) {
			const f = fixture();
			const params = f.parameters();
			params.set("ui_locales", locales);
			const callback = await f.approve(await f.begin(params));
			const tokens = await f.oauth.exchange(
				f.exchangeParameters(callback.searchParams.get("code")!),
			);
			expect(
				(await f.oauth.authenticate(tokens.access_token, ["daywear.read"])).uid,
			).toBe("owner1");
			expect(tokens.scope).toBe("daywear.read daywear.fits.write");
			expect(JSON.stringify([...f.store.records])).not.toContain("ui_locales");
			expect(callback.searchParams.has("ui_locales")).toBe(false);
		}
	});
	test("ui_locales rejects malformed, excessive and duplicate hints while unknown parameters remain denied", async () => {
		const f = fixture();
		for (const locales of [
			"",
			"en_US",
			"en-US,fr",
			" en",
			"en  fr",
			"en\tfr",
			"en\nfr",
			"<script>",
			"a".repeat(257),
			"en-" + "a".repeat(64),
			Array(9).fill("en").join(" "),
		]) {
			const params = f.parameters();
			params.set("ui_locales", locales);
			await expect(f.begin(params)).rejects.toMatchObject({ status: 400 });
		}
		const duplicate = f.parameters();
		duplicate.append("ui_locales", "en-US");
		duplicate.append("ui_locales", "fr");
		await expect(f.begin(duplicate)).rejects.toThrow();
		const unknown = f.parameters();
		unknown.set("unexpected_hint", "en-US");
		await expect(f.begin(unknown)).rejects.toThrow();
		const wrongClient = f.parameters();
		wrongClient.set("ui_locales", "en-US");
		wrongClient.set("client_id", "other");
		await expect(f.begin(wrongClient)).rejects.toThrow();
		const wrongResource = f.parameters();
		wrongResource.set("ui_locales", "en-US");
		wrongResource.set("resource", "https://evil.test/mcp");
		await expect(f.begin(wrongResource)).rejects.toThrow();
		expect(f.store.records.size).toBe(0);
	});

	test("wrong verifier cannot redeem code and correct proof can still finish", async () => {
		const f = fixture();
		const callback = await f.approve(await f.begin());
		const p = f.exchangeParameters(callback.searchParams.get("code")!);
		p.set("code_verifier", "w".repeat(64));
		await expect(f.oauth.exchange(p)).rejects.toThrow();
		p.set("code_verifier", "v".repeat(64));
		expect((await f.oauth.exchange(p)).token_type).toBe("Bearer");
	});
	test("cancel is one use and returns no code", async () => {
		const f = fixture();
		const request = await f.begin();
		const canceled = new URL(
			(await f.oauth.approve(request, "", false)).redirect,
		);
		expect(canceled.searchParams.get("error")).toBe("access_denied");
		expect(canceled.searchParams.get("iss")).toBe(issuer);
		expect(canceled.searchParams.get("state")).toBe(
			"unpredictable-client-state",
		);
		expect(
			f.oauth.metadata.authorization_response_iss_parameter_supported,
		).toBe(true);
		expect(canceled.searchParams.has("code")).toBe(false);
		await expect(f.approve(request)).rejects.toThrow();
	});
	test("expired request and code deny redemption", async () => {
		const f = fixture();
		const request = await f.begin();
		f.advance(600001);
		await expect(f.approve(request)).rejects.toThrow();
		const callback = await f.approve(await f.begin());
		f.advance(60001);
		await expect(
			f.oauth.exchange(
				f.exchangeParameters(callback.searchParams.get("code")!),
			),
		).rejects.toThrow();
	});
	test("concurrent code redemption yields one token pair", async () => {
		const f = fixture();
		const callback = await f.approve(await f.begin());
		const p = f.exchangeParameters(callback.searchParams.get("code")!);
		const results = await Promise.allSettled([
			f.oauth.exchange(p),
			f.oauth.exchange(p),
		]);
		expect(
			results.filter((result) => result.status === "fulfilled"),
		).toHaveLength(1);
	});
	test("rotation detects old refresh replay and revokes the whole family", async () => {
		const f = fixture();
		const initial = await f.connect();
		const params = new URLSearchParams({
			client_id: "agent",
			resource: f.oauth.resource,
			grant_type: "refresh_token",
			refresh_token: initial.refresh_token,
		});
		const rotated = await f.oauth.exchange(params);
		expect(
			(await f.oauth.authenticate(rotated.access_token, ["daywear.read"])).uid,
		).toBe("owner1");
		await expect(f.oauth.exchange(params)).rejects.toThrow("replay");
		await expect(
			f.oauth.authenticate(rotated.access_token, ["daywear.read"]),
		).rejects.toThrow("revoked");
	});
	test("expired tokens, disabled owners, and revoked grants are denied", async () => {
		const f = fixture();
		const initial = await f.connect();
		f.advance(900001);
		await expect(
			f.oauth.authenticate(initial.access_token, ["daywear.read"]),
		).rejects.toThrow("expired");
		const other = fixture();
		const tokens = await other.connect();
		await other.oauth.revoke(
			new URLSearchParams({ client_id: "agent", token: tokens.access_token }),
		);
		await expect(
			other.oauth.authenticate(tokens.access_token, ["daywear.read"]),
		).rejects.toThrow();
		const disabled = fixture();
		const active = await disabled.connect();
		disabled.disable();
		await expect(
			disabled.oauth.authenticate(active.access_token, ["daywear.read"]),
		).rejects.toThrow();
	});
	test("read-only grant cannot write or escalate on refresh", async () => {
		const f = fixture();
		const p = f.parameters();
		p.set("scope", "daywear.read");
		const callback = await f.approve(await f.begin(p));
		const tokens = await f.oauth.exchange(
			f.exchangeParameters(callback.searchParams.get("code")!),
		);
		await expect(
			f.oauth.authenticate(tokens.access_token, ["daywear.fits.write"]),
		).rejects.toThrow();
		await expect(
			f.oauth.exchange(
				new URLSearchParams({
					client_id: "agent",
					resource: f.oauth.resource,
					grant_type: "refresh_token",
					refresh_token: tokens.refresh_token,
					scope: "daywear.read daywear.fits.write",
				}),
			),
		).rejects.toThrow();
	});
	test("Firebase ID tokens are not accepted as MCP tokens", async () => {
		const f = fixture();
		await expect(
			f.oauth.authenticate("firebase-owner", ["daywear.read"]),
		).rejects.toThrow();
	});
	test("discovery is public while consent approval requires correct Origin and identity", async () => {
		const f = fixture();
		const store = {
			async entitled() {
				return true;
			},
			async read() {
				return { revision: 0, document: null };
			},
			async write() {
				return null;
			},
		};
		const handler = createCloudHandler({
			store,
			media: {} as never,
			verifyToken: async () => principal,
			origins: [consentOrigin],
			signingSecret: "s".repeat(64),
			remote: createRemoteRoutes({
				oauth: f.oauth,
				store,
				signingSecret: "s".repeat(64),
			}),
		});
		const discovery = await handler(
			new Request(`${issuer}/.well-known/oauth-protected-resource/mcp`),
		);
		expect(discovery.status).toBe(200);
		expect((await discovery.json()).resource).toBe(f.oauth.resource);
		const requestToken = await f.begin();
		const approveRequest = (origin?: string, token?: string) =>
			handler(
				new Request(`${issuer}/oauth/approve`, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						...(origin ? { Origin: origin } : {}),
						...(token ? { Authorization: `Bearer ${token}` } : {}),
					},
					body: JSON.stringify({ requestToken, approve: true }),
				}),
			);
		expect((await approveRequest()).status).toBe(403);
		expect((await approveRequest(consentOrigin)).status).toBe(401);
		expect((await approveRequest(consentOrigin, "firebase-owner")).status).toBe(
			200,
		);
	});
	test("Firestore adapter buffers writes until all reads finish and stores hashed record keys", async () => {
		const records = new Map<string, Record<string, unknown>>();
		let writing = false;
		const database = {
			doc(path: string) {
				return { path };
			},
			async runTransaction(action: (transaction: unknown) => Promise<unknown>) {
				writing = false;
				const writes: [string, Record<string, unknown>][] = [];
				const result = await action({
					async get(reference: { path: string }) {
						if (writing) throw new Error("Read after Firestore write");
						return {
							exists: records.has(reference.path),
							data: () => records.get(reference.path),
						};
					},
					set(reference: { path: string }, value: Record<string, unknown>) {
						writing = true;
						writes.push([reference.path, value]);
					},
				});
				for (const [key, value] of writes) records.set(key, value);
				return result;
			},
		};
		const adapter = firestoreOAuthStore(database as never);
		await adapter.transaction(async (tx) => {
			tx.put("access_abcdef", { expiresAt: 123 });
			expect(await tx.get("access_abcdef")).toEqual({ expiresAt: 123 });
			expect(await tx.get("other")).toBeNull();
		});
		expect(records.get("daywearOAuth/access_abcdef")).toEqual({
			expiresAt: 123,
		});
		await expect(
			adapter.transaction(async (tx) => {
				tx.put("invalid/path", {});
			}),
		).rejects.toThrow();
	});
	test("persistent client request quota prevents allocation and resets after its window", async () => {
		const f = fixture();
		for (let i = 0; i < 20; i++) await f.begin();
		const before = f.store.records.size;
		await expect(f.begin()).rejects.toMatchObject({ status: 429 });
		expect(f.store.records.size).toBe(before);
		f.advance(600001);
		await f.begin();
		expect(f.store.records.size).toBe(before + 1);
	});
	test("public route token buckets return429 without storage allocation and refill by fake time", async () => {
		const f = fixture();
		const store = {
			async entitled() {
				return true;
			},
			async read() {
				return { revision: 0, document: null };
			},
			async write() {
				return null;
			},
		};
		const routes = createRemoteRoutes({
			oauth: f.oauth,
			store,
			signingSecret: "s".repeat(64),
			now: f.now,
		});
		const invalid = () =>
			new Request(`https://api.example.test/oauth/request`, {
				method: "POST",
				headers: { "X-Forwarded-For": crypto.randomUUID() },
			});
		for (let i = 0; i < 120; i++)
			expect((await routes(invalid()))?.status).toBe(415);
		const limited = await routes(invalid());
		expect(limited?.status).toBe(429);
		expect(limited?.headers.get("Retry-After")).toBe("60");
		expect(f.store.records.size).toBe(0);
		f.advance(1000);
		expect((await routes(invalid()))?.status).toBe(415);
		const perClient = createRemoteRoutes({
			oauth: f.oauth,
			store,
			signingSecret: "s".repeat(64),
			now: f.now,
		});
		const badClientRequest = () =>
			new Request("https://api.example.test/oauth/authorize?client_id=agent");
		for (let i = 0; i < 30; i++)
			expect((await perClient(badClientRequest()))?.status).toBe(400);
		expect((await perClient(badClientRequest()))?.status).toBe(429);
		expect(f.store.records.size).toBe(0);
		f.advance(2000);
		expect((await perClient(badClientRequest()))?.status).toBe(400);
	});
	test("bounded Firestore cleanup preserves active grants, refresh replay markers and concurrently renewed quotas", async () => {
		const now = 1_800_000_000_000;
		const rows = new Map<string, Record<string, unknown>>();
		for (let i = 0; i < 12; i++)
			rows.set(`daywearOAuth/access_${i}`, { expiresAt: now - 1 });
		rows.set("daywearOAuth/grant_active", {
			expiresAt: now + 100000,
			revoked: false,
		});
		rows.set("daywearOAuth/refresh_replay", {
			expiresAt: now + 100000,
			used: true,
		});
		rows.set("daywearOAuth/quota_renewed", { expiresAt: now - 1 });
		let requestedLimit = 0;
		const reference = (path: string) => ({ path });
		const database = {
			doc: reference,
			collection(name: string) {
				expect(name).toBe("daywearOAuth");
				return {
					where(field: string, op: string, cutoff: number) {
						expect(field).toBe("expiresAt");
						expect(op).toBe("<=");
						return {
							limit(limit: number) {
								requestedLimit = limit;
								return {
									async get() {
										const docs = [...rows]
											.filter(([, value]) => Number(value.expiresAt) <= cutoff)
											.slice(0, limit)
											.map(([path]) => ({ ref: reference(path) }));
										if (
											docs.some((doc) => doc.ref.path.endsWith("quota_renewed"))
										)
											rows.set("daywearOAuth/quota_renewed", {
												expiresAt: now + 100000,
											});
										return { docs };
									},
								};
							},
						};
					},
				};
			},
			async runTransaction(action: (transaction: unknown) => Promise<unknown>) {
				return action({
					async get(ref: { path: string }) {
						return {
							exists: rows.has(ref.path),
							data: () => rows.get(ref.path),
						};
					},
					delete(ref: { path: string }) {
						rows.delete(ref.path);
					},
					set(ref: { path: string }, value: Record<string, unknown>) {
						rows.set(ref.path, value);
					},
				});
			},
		};
		const adapter = firestoreOAuthStore(database as never, () => now);
		expect(await adapter.cleanupExpired!(now)).toBe(10);
		expect(requestedLimit).toBe(10);
		expect(await adapter.cleanupExpired!(now)).toBe(2);
		expect(rows.has("daywearOAuth/grant_active")).toBe(true);
		expect(rows.has("daywearOAuth/refresh_replay")).toBe(true);
		expect(rows.has("daywearOAuth/quota_renewed")).toBe(true);
	});
	test("persistent token issuance quota bounds refresh allocations without consuming the retry token", async () => {
		const f = fixture();
		let tokens = await f.connect();
		const params = () =>
			new URLSearchParams({
				client_id: "agent",
				resource: f.oauth.resource,
				grant_type: "refresh_token",
				refresh_token: tokens.refresh_token,
			});
		for (let i = 1; i < 120; i++) tokens = await f.oauth.exchange(params());
		const before = f.store.records.size;
		const retry = params();
		await expect(f.oauth.exchange(retry)).rejects.toMatchObject({
			status: 429,
		});
		expect(f.store.records.size).toBe(before);
		f.advance(3600001);
		expect((await f.oauth.exchange(retry)).access_token).toBeTruthy();
	});
});
