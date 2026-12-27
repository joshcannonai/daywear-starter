import type { CloudStore } from "./handler.js";
import { createPrivateMcp } from "./mcp.js";
import { OAuthError, type OAuthService } from "./oauth.js";
import type { DaywearPlatformService } from "../platform/service.js";

export const REMOTE_RATE_LIMITS = {
	globalCapacity: 120,
	globalPerSecond: 2,
	clientCapacity: 30,
	clientPerSecond: 0.5,
} as const;
function tokenBucket(capacity: number, perSecond: number, clock: () => number) {
	let available = capacity;
	let at = clock();
	return () => {
		const current = clock();
		available = Math.min(
			capacity,
			available + (Math.max(0, current - at) * perSecond) / 1000,
		);
		at = current;
		if (available < 1)
			throw new OAuthError(
				429,
				"slow_down",
				"Too many connection requests. Wait before trying again.",
			);
		available--;
	};
}
export function createRemoteRoutes(options: {
	oauth: OAuthService;
	store: CloudStore;
	signingSecret: string;
	now?: () => number;
	platform?: DaywearPlatformService;
	enablePlatformTools?: boolean;
}) {
	const { oauth } = options;
	const mcp = createPrivateMcp(options);
	const clock = options.now ?? Date.now;
	const globalRate = tokenBucket(
		REMOTE_RATE_LIMITS.globalCapacity,
		REMOTE_RATE_LIMITS.globalPerSecond,
		clock,
	);
	const clients = new Map(
		oauth.config.clients.map((client) => [
			client.id,
			tokenBucket(
				REMOTE_RATE_LIMITS.clientCapacity,
				REMOTE_RATE_LIMITS.clientPerSecond,
				clock,
			),
		]),
	);
	const clientRate = (id: string | null) => {
		if (id) clients.get(id)?.();
	};
	const json = (value: unknown, status = 200) =>
		Response.json(value, {
			status,
			headers: {
				"Cache-Control": "no-store",
				"X-Content-Type-Options": "nosniff",
				...(status === 429 ? { "Retry-After": "60" } : {}),
			},
		});
	const body = async (request: Request, form = false) => {
		if (
			!request.headers
				.get("content-type")
				?.startsWith(
					form ? "application/x-www-form-urlencoded" : "application/json",
				)
		)
			throw new OAuthError(
				415,
				"invalid_request",
				"Use the expected request content type.",
			);
		const reader = request.body?.getReader();
		const parts: Uint8Array[] = [];
		let length = 0;
		if (reader) {
			try {
				for (;;) {
					const item = await reader.read();
					if (item.done) break;
					length += item.value.byteLength;
					if (length > 8192) {
						await reader.cancel();
						throw new OAuthError(413, "invalid_request", "Request too large.");
					}
					parts.push(item.value);
				}
			} finally {
				reader.releaseLock();
			}
		}
		const bytes = new Uint8Array(length);
		let offset = 0;
		for (const part of parts) {
			bytes.set(part, offset);
			offset += part.length;
		}
		const raw = new TextDecoder().decode(bytes);
		try {
			return form ? new URLSearchParams(raw) : JSON.parse(raw);
		} catch {
			throw new OAuthError(400, "invalid_request", "Invalid request body.");
		}
	};
	return async (request: Request): Promise<Response | null> => {
		const url = new URL(request.url);
		if (
			![
				"/mcp",
				"/.well-known/oauth-protected-resource",
				"/.well-known/oauth-protected-resource/mcp",
				"/.well-known/oauth-authorization-server",
				"/oauth/authorize",
				"/oauth/request",
				"/oauth/approve",
				"/oauth/token",
				"/oauth/revoke",
			].includes(url.pathname)
		)
			return null;
		try {
			if (!url.pathname.startsWith("/.well-known/")) globalRate();
			if (url.pathname === "/mcp") return mcp(request);
			if (url.pathname.startsWith("/.well-known/")) {
				if (request.method !== "GET")
					return new Response(null, { status: 405, headers: { Allow: "GET" } });
				return json(
					url.pathname.includes("oauth-protected-resource")
						? oauth.resourceMetadata
						: oauth.metadata,
				);
			}
			if (url.pathname === "/oauth/authorize" && request.method === "GET") {
				clientRate(url.searchParams.get("client_id"));
				return new Response(null, {
					status: 303,
					headers: {
						Location: await oauth.authorize(url.searchParams),
						"Cache-Control": "no-store",
						"Referrer-Policy": "no-referrer",
					},
				});
			}
			if (url.pathname === "/oauth/request" && request.method === "POST") {
				const data = await body(request);
				if (
					!data ||
					typeof data !== "object" ||
					Object.keys(data).length !== 1 ||
					!("requestToken" in data)
				)
					throw new OAuthError(
						400,
						"invalid_request",
						"Invalid connection request.",
					);
				return json(await oauth.request(data.requestToken));
			}
			if (url.pathname === "/oauth/approve" && request.method === "POST") {
				if (request.headers.get("origin") !== oauth.config.consentOrigin)
					throw new OAuthError(
						403,
						"access_denied",
						"Approve only from the DayWear consent page.",
					);
				const token = /^Bearer ([^\s]+)$/.exec(
					request.headers.get("authorization") ?? "",
				)?.[1];

				const data = await body(request);
				if (
					!data ||
					typeof data !== "object" ||
					Object.keys(data).some(
						(key) => !["requestToken", "approve"].includes(key),
					)
				)
					throw new OAuthError(400, "invalid_request", "Invalid approval.");
				return json(
					await oauth.approve(data.requestToken, token ?? "", data.approve),
				);
			}
			if (url.pathname === "/oauth/token" && request.method === "POST") {
				const data = await body(request, true);
				clientRate(data.get("client_id"));
				return json(await oauth.exchange(data));
			}
			if (url.pathname === "/oauth/revoke" && request.method === "POST") {
				const data = await body(request, true);
				clientRate(data.get("client_id"));
				await oauth.revoke(data);
				return new Response(null, {
					status: 200,
					headers: { "Cache-Control": "no-store" },
				});
			}
			return new Response(null, {
				status: 405,
				headers: {
					Allow: url.pathname === "/oauth/authorize" ? "GET" : "POST",
				},
			});
		} catch (error) {
			return error instanceof OAuthError
				? json(
						{ error: error.code, error_description: error.message },
						error.status,
					)
				: json(
						{
							error: "temporarily_unavailable",
							error_description:
								"The connection operation could not finish. Try again from your agent.",
						},
						503,
					);
		}
	};
}
