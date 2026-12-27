import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Principal } from "./handler.js";
import type { OAuthRecord, OAuthStore, OAuthTransaction } from "./oauth-store.js";

export const MCP_SCOPES = ["daywear.read", "daywear.fits.write"] as const;
export type OAuthClient = { id: string; name: string; redirectUris: string[] };
export type OAuthConfig = {
	issuer: string;
	consentOrigin: string;
	clients: OAuthClient[];
	ownerEmail: string;
};
export type MCPPrincipal = Principal & {
	scopes: string[];
	grantId: string;
	clientId: string;
};
type Dependencies = {
	store: OAuthStore;
	verifyToken(token: string): Promise<Principal>;
	entitled(principal: Principal): Promise<boolean>;
	verifyPrincipal(uid: string, grantCreatedAt: number): Promise<Principal>;
	now?: () => number;
};
export class OAuthError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string,
	) {
		super(message);
	}
}
export const tokenHash = (value: string) =>
	createHash("sha256").update(value).digest("hex");
const opaque = () => randomBytes(32).toString("base64url");
const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
const hashKey = (kind: string, token: string) => `${kind}_${tokenHash(token)}`;
function fail(message = "The authorization request is invalid."): never {
	throw new OAuthError(400, "invalid_request", message);
}
const str = (item: unknown): item is string => typeof item === "string";
const equal = (left: string, right: string) =>
	left.length === right.length &&
	timingSafeEqual(Buffer.from(left), Buffer.from(right));
const valid = (row: OAuthRecord | null, now: number): row is OAuthRecord =>
	!!row && typeof row.expiresAt === "number" && row.expiresAt > now;
function exactUrl(value: string, allowLoopback = false) {
	const url = new URL(value);
	if (
		url.username ||
		url.password ||
		url.hash ||
		(url.protocol !== "https:" &&
			!(
				allowLoopback &&
				url.protocol === "http:" &&
				["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
			))
	)
		fail("Use an exact HTTPS URL or a registered loopback callback.");
	return url;
}
export function validateOAuthConfig(config: OAuthConfig): OAuthConfig {
	if (
		exactUrl(config.issuer).origin !== config.issuer ||
		exactUrl(config.consentOrigin).origin !== config.consentOrigin ||
		!config.ownerEmail ||
		!config.clients.length
	)
		fail(
			"Remote MCP needs its exact issuer, consent origin, owner and registered clients.",
		);
	const ids = new Set<string>();
	for (const client of config.clients) {
		if (
			!client.id ||
			client.id.length > 200 ||
			ids.has(client.id) ||
			!client.name ||
			client.name.length > 100 ||
			!client.redirectUris?.length ||
			new Set(client.redirectUris).size !== client.redirectUris.length
		)
			fail("Invalid registered OAuth client.");
		ids.add(client.id);
		for (const redirect of client.redirectUris) exactUrl(redirect, true);
	}
	return structuredClone(config);
}
export function createOAuthService(
	configuration: OAuthConfig,
	deps: Dependencies,
) {
	const config = validateOAuthConfig(configuration);
	const resource = `${config.issuer}/mcp`;
	const now = () => deps.now?.() ?? Date.now();
	const client = (id: unknown) => {
		const result = config.clients.find((item) => item.id === id);
		if (!result) fail("This OAuth client is not registered.");
		return result;
	};
	const owner = async (principal: Principal) => {
		if (
			!principal.emailVerified ||
			principal.email?.toLowerCase() !== config.ownerEmail.toLowerCase() ||
			!/^[A-Za-z0-9_-]{1,128}$/.test(principal.uid) ||
			!(await deps.entitled(principal))
		)
			throw new OAuthError(
				403,
				"access_denied",
				"This account does not have owner access to DayWear.",
			);
		return principal;
	};
	const scopes = (value: unknown) => {
		if (!str(value) || !value || value.length > 100)
			fail("Choose a supported DayWear scope.");
		const result = [...new Set(value.split(" "))];
		if (
			result.some((scope) => !(MCP_SCOPES as readonly string[]).includes(scope))
		)
			fail("Unsupported DayWear scope.");
		return result;
	};
	const grantCheck = async (grant: OAuthRecord | null) => {
		if (
			!grant ||
			grant.revoked ||
			!str(grant.uid) ||
			typeof grant.expiresAt !== "number" ||
			grant.expiresAt <= now()
		)
			throw new OAuthError(
				401,
				"invalid_token",
				"This agent connection is revoked.",
			);
		try {
			return await owner(
				await deps.verifyPrincipal(grant.uid, Number(grant.createdAt)),
			);
		} catch {
			throw new OAuthError(
				401,
				"invalid_token",
				"This owner identity is disabled, revoked or no longer entitled.",
			);
		}
	};
	const claimQuota = async (
		tx: OAuthTransaction,
		clientId: string,
		kind: string,
		limit: number,
		windowMs: number,
	) => {
		const key = `quota_${kind}_${tokenHash(clientId)}`;
		const previous = await tx.get(key);
		const active = previous && Number(previous.expiresAt) > now();
		const count = active ? Number(previous.count) : 0;
		if (count >= limit)
			throw new OAuthError(
				429,
				"slow_down",
				"Too many connection requests. Wait before trying again.",
			);
		tx.put(key, {
			count: count + 1,
			expiresAt: active ? previous.expiresAt : now() + windowMs,
		});
	};
	const pair = async (
		tx: import("./oauth-store.js").OAuthTransaction,
		grantId: string,
		grant: OAuthRecord,
	) => {
		const access = opaque(),
			refresh = opaque();
		const common = {
			grantId,
			clientId: grant.clientId,
			resource,
			scopes: grant.scopes,
		};
		tx.put(hashKey("access", access), {
			...common,
			expiresAt: now() + 15 * 60_000,
		});
		tx.put(hashKey("refresh", refresh), {
			...common,
			expiresAt: Math.min(Number(grant.expiresAt), now() + 30 * 86400_000),
			used: false,
		});
		return {
			access_token: access,
			token_type: "Bearer",
			expires_in: 900,
			refresh_token: refresh,
			scope: (grant.scopes as string[]).join(" "),
		};
	};
	return {
		config,
		resource,
		metadata: {
			issuer: config.issuer,
			authorization_endpoint: `${config.issuer}/oauth/authorize`,
			token_endpoint: `${config.issuer}/oauth/token`,
			revocation_endpoint: `${config.issuer}/oauth/revoke`,
			response_types_supported: ["code"],
			authorization_response_iss_parameter_supported: true,
			grant_types_supported: ["authorization_code", "refresh_token"],
			code_challenge_methods_supported: ["S256"],
			token_endpoint_auth_methods_supported: ["none"],
			scopes_supported: [...MCP_SCOPES],
		},
		resourceMetadata: {
			resource,
			authorization_servers: [config.issuer],
			scopes_supported: [...MCP_SCOPES],
			bearer_methods_supported: ["header"],
		},
		async authorize(params: URLSearchParams) {
			const allowed = new Set([
				"response_type",
				"client_id",
				"redirect_uri",
				"resource",
				"scope",
				"state",
				"code_challenge",
				"code_challenge_method",
				"ui_locales",
			]);
			for (const key of params.keys())
				if (!allowed.has(key) || params.getAll(key).length !== 1) fail();
			const locales = params.get("ui_locales");
			if (locales !== null) {
				const tags = locales.split(" ");
				if (
					!locales ||
					locales.length > 256 ||
					tags.length > 8 ||
					tags.some(
						(tag) =>
							tag.length > 63 ||
							!/^(?:[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*|[iIxX](?:-[A-Za-z0-9]{1,8})+)$/.test(
								tag,
							),
					)
				)
					fail("Use bounded, space-separated language tags for ui_locales.");
			}
			const selected = client(params.get("client_id"));
			const redirect = params.get("redirect_uri");
			const state = params.get("state");
			const challenge = params.get("code_challenge");
			if (
				params.get("response_type") !== "code" ||
				!redirect ||
				!selected.redirectUris.includes(redirect) ||
				params.get("resource") !== resource ||
				params.get("code_challenge_method") !== "S256" ||
				!challenge ||
				!challengePattern.test(challenge) ||
				!state ||
				state.length > 1024
			)
				fail();
			const selectedScopes = scopes(params.get("scope"));
			const requestToken = opaque();
			await deps.store.transaction(async (tx) => {
				await claimQuota(tx, selected.id, "requests", 20, 10 * 60_000);
				tx.put(hashKey("request", requestToken), {
					clientId: selected.id,
					redirect,
					resource,
					scopes: selectedScopes,
					state,
					challenge,
					expiresAt: now() + 10 * 60_000,
					used: false,
				});
			});
			return `${config.consentOrigin}/agent-connect?request=${encodeURIComponent(requestToken)}`;
		},
		async request(requestToken: unknown) {
			if (!str(requestToken) || !challengePattern.test(requestToken)) fail();
			const row = await deps.store.transaction((tx) =>
				tx.get(hashKey("request", requestToken)),
			);
			if (!valid(row, now()) || row.used)
				fail("This connection request expired. Restart from your agent.");
			return {
				client: { id: row.clientId, name: client(row.clientId).name },
				scopes: row.scopes,
				expiresAt: row.expiresAt,
				ownerEmail: config.ownerEmail,
			};
		},
		async approve(
			requestToken: unknown,
			firebaseToken: string,
			approved: unknown,
		) {
			if (
				!str(requestToken) ||
				!challengePattern.test(requestToken) ||
				typeof approved !== "boolean"
			)
				fail();
			let principal: Principal | undefined;
			if (approved) {
				try {
					principal = await owner(await deps.verifyToken(firebaseToken));
				} catch (error) {
					if (error instanceof OAuthError) throw error;
					throw new OAuthError(
						401,
						"invalid_token",
						"Sign in to approve this connection.",
					);
				}
			}
			return deps.store.transaction(async (tx) => {
				const key = hashKey("request", requestToken);
				const row = await tx.get(key);
				if (!valid(row, now()) || row.used)
					fail("This connection request expired or was already used.");
				const code = opaque();
				const grantId = opaque();
				if (approved) {
					tx.put(hashKey("code", code), {
						...row,
						uid: principal!.uid,
						grantId,
						expiresAt: now() + 60_000,
						used: false,
					});
					tx.put(`grant_${grantId}`, {
						uid: principal!.uid,
						clientId: row.clientId,
						scopes: row.scopes,
						resource,
						revoked: false,
						createdAt: now(),
						expiresAt: now() + 90 * 86400_000,
					});
				}
				tx.put(key, { ...row, used: true });
				const target = new URL(String(row.redirect));
				target.searchParams.set("state", String(row.state));
				target.searchParams.set("iss", config.issuer);
				if (approved) {
					target.searchParams.set("code", code);
				} else target.searchParams.set("error", "access_denied");
				return { redirect: target.href };
			});
		},
		async exchange(params: URLSearchParams) {
			const selected = client(params.get("client_id"));
			const grantType = params.get("grant_type");
			for (const key of params.keys())
				if (params.getAll(key).length !== 1) fail();
			if (params.get("resource") !== resource)
				fail("The requested resource does not match DayWear MCP.");
			if (grantType === "authorization_code") {
				const code = params.get("code"),
					verifier = params.get("code_verifier"),
					redirect = params.get("redirect_uri");
				if (
					!code ||
					!challengePattern.test(code) ||
					!verifier ||
					!verifierPattern.test(verifier) ||
					!redirect
				)
					fail();
				return deps.store.transaction(async (tx) => {
					const key = hashKey("code", code);
					const row = await tx.get(key);
					if (
						!valid(row, now()) ||
						row.used ||
						row.clientId !== selected.id ||
						row.redirect !== redirect ||
						row.resource !== resource ||
						!equal(
							createHash("sha256").update(verifier).digest("base64url"),
							String(row.challenge),
						)
					)
						throw new OAuthError(
							400,
							"invalid_grant",
							"The authorization code or proof is invalid.",
						);
					const grant = await tx.get(`grant_${row.grantId}`);
					await grantCheck(grant);
					await claimQuota(tx, selected.id, "tokens", 120, 60 * 60_000);
					tx.put(key, { ...row, used: true });
					return pair(tx, String(row.grantId), grant!);
				});
			}
			if (grantType === "refresh_token") {
				const refresh = params.get("refresh_token");
				if (!refresh || !challengePattern.test(refresh)) fail();
				const result = await deps.store.transaction(async (tx) => {
					const key = hashKey("refresh", refresh);
					const row = await tx.get(key);
					if (!row || row.clientId !== selected.id || row.resource !== resource)
						throw new OAuthError(
							400,
							"invalid_grant",
							"Invalid refresh token.",
						);
					const grant = await tx.get(`grant_${row.grantId}`);
					if (row.used) {
						if (grant)
							tx.put(`grant_${row.grantId}`, { ...grant, revoked: true });
						return null;
					}
					if (!valid(row, now()))
						throw new OAuthError(
							400,
							"invalid_grant",
							"Expired refresh token.",
						);
					await grantCheck(grant);
					if (
						params.has("scope") &&
						params.get("scope") !== (grant!.scopes as string[]).join(" ")
					)
						fail("Refresh cannot change this grant scope.");
					await claimQuota(tx, selected.id, "tokens", 120, 60 * 60_000);
					tx.put(key, { ...row, used: true });
					return pair(tx, String(row.grantId), grant!);
				});
				if (!result)
					throw new OAuthError(
						400,
						"invalid_grant",
						"Refresh replay revoked this agent connection.",
					);
				return result;
			}
			throw new OAuthError(
				400,
				"unsupported_grant_type",
				"Use an authorization code or refresh token.",
			);
		},
		async authenticate(
			token: string,
			requiredScopes: string[],
		): Promise<MCPPrincipal> {
			if (!challengePattern.test(token))
				throw new OAuthError(
					401,
					"invalid_token",
					"Connect your DayWear account.",
				);
			const data = await deps.store.transaction(async (tx) => {
				const row = await tx.get(hashKey("access", token));
				return {
					row,
					grant: row ? await tx.get(`grant_${row.grantId}`) : null,
				};
			});
			if (!valid(data.row, now()) || data.row.resource !== resource)
				throw new OAuthError(
					401,
					"invalid_token",
					"The agent token is invalid or expired.",
				);
			const principal = await grantCheck(data.grant);
			const granted = data.row.scopes as string[];
			if (requiredScopes.some((scope) => !granted.includes(scope)))
				throw new OAuthError(
					403,
					"insufficient_scope",
					"Reconnect with the requested DayWear permission.",
				);
			return {
				...principal,
				scopes: granted,
				grantId: String(data.row.grantId),
				clientId: String(data.row.clientId),
			};
		},
		async revoke(params: URLSearchParams) {
			const selected = client(params.get("client_id"));
			const token = params.get("token");
			if (!token || !challengePattern.test(token)) return;
			await deps.store.transaction(async (tx) => {
				const access = await tx.get(hashKey("access", token));
				const refresh = await tx.get(hashKey("refresh", token));
				const row = access ?? refresh;
				const grant = row ? await tx.get(`grant_${row.grantId}`) : null;
				if (row?.clientId === selected.id && grant)
					tx.put(`grant_${row.grantId}`, { ...grant, revoked: true });
			});
		},
	};
}
export type OAuthService = ReturnType<typeof createOAuthService>;
