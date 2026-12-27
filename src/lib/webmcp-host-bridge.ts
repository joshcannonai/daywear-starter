export const PINNED_CODEX_TOOL_ORIGIN =
	"codex-sandbox://mcp-app-157218e74f246d1db695fa5aba64bdc9b7c76462aa350eb3.web-sandbox.oaiusercontent.com";
export const PINNED_TOOL_HOST_ORIGINS = [
	PINNED_CODEX_TOOL_ORIGIN,
	"https://chatgpt.com",
] as const;
export const PAGE_TOOL_BRIDGE_NAMES = [
	"daywear_search_pieces",
	"daywear_inspect_piece",
	"daywear_get_current_fit",
	"daywear_build_fit",
	"daywear_list_saved_fits",
	"daywear_open_saved_fit",
	"daywear_save_current_fit",
] as const;
export const BRIDGE_LIMITS = {
	pending: 4,
	inputBytes: 8192,
	resultBytes: 131072,
	timeoutMs: 8000,
} as const;
const channel = "daywear:page-tools:";
const noncePattern = /^[A-Za-z0-9_-]{43}$/;
const record = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);
const validNonce = (value: unknown): value is string =>
	typeof value === "string" && noncePattern.test(value);
const validName = (value: unknown): value is string =>
	typeof value === "string" &&
	(PAGE_TOOL_BRIDGE_NAMES as readonly string[]).includes(value);
function randomNonce() {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
}
function bounded(value: unknown, maximum: number): boolean {
	try {
		return (
			new TextEncoder().encode(JSON.stringify(value)).byteLength <= maximum
		);
	} catch {
		return false;
	}
}
export function exactToolHostOrigins(selfOrigin: string): string[] {
	const result: string[] = [...PINNED_TOOL_HOST_ORIGINS];
	try {
		const url = new URL(selfOrigin);
		if (
			url.origin === selfOrigin &&
			(url.protocol === "https:" ||
				(url.protocol === "http:" &&
					["127.0.0.1", "localhost"].includes(url.hostname)))
		)
			result.push(selfOrigin);
	} catch {
		/* An opaque/custom page is not a same-origin development grant. */
	}
	return [...new Set(result)];
}
export type BridgeTool = {
	name: string;
	execute: (input: Record<string, unknown>) => unknown;
};
type Session = { childNonce: string; parentNonce: string };
export function createChildToolBridge(options: {
	window: Window;
	tools: readonly BridgeTool[];
	nonce?: () => string;
	onReady?: (origin: string) => void;
}) {
	const owner = options.window;
	const parent = owner.parent;
	if (parent === owner) return () => {};
	const permitted = new Set(exactToolHostOrigins(owner.location.origin));
	const childNonce = (options.nonce ?? randomNonce)();
	if (!validNonce(childNonce)) throw new Error("Invalid bridge capability.");
	let session: (Session & { origin: string }) | undefined;
	let disposed = false;
	let activeCalls = 0;
	const seen = new Set<string>();
	const post = (value: unknown, origin: string) => {
		try {
			parent.postMessage(value, origin);
		} catch {
			/* Unsupported exact origins fail closed. */
		}
	};
	const hello = () => {
		for (const origin of permitted)
			post({ type: `${channel}hello`, childNonce }, origin);
	};
	const receive = async (event: MessageEvent) => {
		if (
			disposed ||
			event.source !== parent ||
			!permitted.has(event.origin) ||
			!record(event.data)
		)
			return;
		const data = event.data;
		if (
			data.type === `${channel}ready` &&
			data.childNonce === childNonce &&
			validNonce(data.parentNonce)
		) {
			if (
				session &&
				(session.origin !== event.origin ||
					session.parentNonce !== data.parentNonce)
			)
				return;
			session = {
				origin: event.origin,
				parentNonce: data.parentNonce,
				childNonce,
			};
			post(
				{ type: `${channel}ack`, childNonce, parentNonce: session.parentNonce },
				session.origin,
			);
			options.onReady?.(session.origin);
			return;
		}
		if (
			!session ||
			event.origin !== session.origin ||
			data.childNonce !== childNonce ||
			data.parentNonce !== session.parentNonce ||
			data.type !== `${channel}invoke` ||
			!validNonce(data.requestId) ||
			!validName(data.name) ||
			!record(data.input) ||
			!bounded(data.input, BRIDGE_LIMITS.inputBytes) ||
			seen.has(data.requestId)
		)
			return;
		const current = session;
		const requestId = data.requestId;
		if (activeCalls >= BRIDGE_LIMITS.pending) {
			post(
				{
					type: `${channel}result`,
					...current,
					requestId,
					ok: false,
					error: "Too many pending page actions. Try one at a time.",
				},
				current.origin,
			);
			return;
		}
		const tool = options.tools.find((item) => item.name === data.name);
		if (!tool) return;
		if (seen.size >= 1024) {
			post(
				{
					type: `${channel}result`,
					childNonce,
					parentNonce: current.parentNonce,
					requestId,
					ok: false,
					error: "Reopen the wardrobe to renew this page-tool session.",
				},
				current.origin,
			);
			return;
		}
		seen.add(requestId);
		activeCalls++;
		try {
			const value = await tool.execute(data.input);
			if (!bounded(value, BRIDGE_LIMITS.resultBytes))
				throw new Error("The result is too large. Request fewer pieces.");
			if (!disposed && session === current)
				post(
					{
						type: `${channel}result`,
						childNonce,
						parentNonce: current.parentNonce,
						requestId,
						ok: true,
						value,
					},
					current.origin,
				);
		} catch (error) {
			if (!disposed && session === current)
				post(
					{
						type: `${channel}result`,
						childNonce,
						parentNonce: current.parentNonce,
						requestId,
						ok: false,
						error:
							error instanceof Error
								? error.message.slice(0, 300)
								: "The page action could not finish.",
					},
					current.origin,
				);
		} finally {
			activeCalls--;
		}
	};
	let attempts = 0;
	const retry = owner.setInterval(() => {
		if (session || ++attempts >= 10) owner.clearInterval(retry);
		else hello();
	}, 500);
	const dispose = () => {
		if (disposed) return;
		if (session)
			post(
				{
					type: `${channel}reset`,
					childNonce,
					parentNonce: session.parentNonce,
				},
				session.origin,
			);
		disposed = true;
		session = undefined;
		seen.clear();
		owner.clearInterval(retry);
		owner.removeEventListener("message", receive);
		owner.removeEventListener("pagehide", dispose);
	};
	owner.addEventListener("message", receive);
	owner.addEventListener("pagehide", dispose);
	hello();
	return dispose;
}
export function createHostToolBridge(options: {
	window: Window;
	frame: HTMLIFrameElement;
	childOrigin: string;
	register: (
		execute: (name: string, input: Record<string, unknown>) => Promise<unknown>,
	) => () => void;
	nonce?: () => string;
}) {
	const owner = options.window;
	const fresh = options.nonce ?? randomNonce;
	let session: Session | undefined;
	let stopRegistration: (() => void) | undefined;
	let disposed = false;
	const pending = new Map<
		string,
		{
			resolve: (value: unknown) => void;
			reject: (error: Error) => void;
			timer: number;
		}
	>();
	const post = (value: unknown) =>
		options.frame.contentWindow?.postMessage(value, options.childOrigin);
	const reset = () => {
		stopRegistration?.();
		stopRegistration = undefined;
		session = undefined;
		for (const call of pending.values()) {
			owner.clearTimeout(call.timer);
			call.reject(
				new Error(
					"The wardrobe account or page changed. Try again in the current workspace.",
				),
			);
		}
		pending.clear();
	};
	const receive = (event: MessageEvent) => {
		if (
			disposed ||
			event.source !== options.frame.contentWindow ||
			event.origin !== options.childOrigin ||
			!record(event.data)
		)
			return;
		const data = event.data;
		if (data.type === `${channel}hello` && validNonce(data.childNonce)) {
			if (session?.childNonce !== data.childNonce) {
				reset();
				session = { childNonce: data.childNonce, parentNonce: fresh() };
			}
			if (!session || !validNonce(session.parentNonce)) {
				reset();
				return;
			}
			post({ type: `${channel}ready`, ...session });
			return;
		}
		if (
			!session ||
			data.childNonce !== session.childNonce ||
			data.parentNonce !== session.parentNonce
		)
			return;
		if (data.type === `${channel}ack`) {
			if (stopRegistration) return;
			const current = session;
			stopRegistration = options.register((name, input) => {
				if (disposed || session !== current)
					return Promise.reject(
						new Error("This page-tool connection is no longer active."),
					);
				if (
					!validName(name) ||
					!record(input) ||
					!bounded(input, BRIDGE_LIMITS.inputBytes)
				)
					return Promise.reject(new Error("Invalid page-tool request."));
				if (pending.size >= BRIDGE_LIMITS.pending)
					return Promise.reject(
						new Error("Too many pending page actions. Try one at a time."),
					);
				const requestId = fresh();
				if (!validNonce(requestId) || pending.has(requestId))
					return Promise.reject(
						new Error("Could not create a unique page request."),
					);
				return new Promise((resolve, reject) => {
					const timer = owner.setTimeout(() => {
						pending.delete(requestId);
						reject(
							new Error(
								"The page action timed out. Check the wardrobe before retrying.",
							),
						);
					}, BRIDGE_LIMITS.timeoutMs);
					pending.set(requestId, { resolve, reject, timer });
					post({
						type: `${channel}invoke`,
						...current,
						requestId,
						name,
						input,
					});
				});
			});
			return;
		}
		if (data.type === `${channel}reset`) {
			reset();
			return;
		}
		if (data.type !== `${channel}result` || !validNonce(data.requestId)) return;
		const call = pending.get(data.requestId);
		if (!call) return;
		pending.delete(data.requestId);
		owner.clearTimeout(call.timer);
		if (data.ok === true && bounded(data.value, BRIDGE_LIMITS.resultBytes))
			call.resolve(data.value);
		else
			call.reject(
				new Error(
					typeof data.error === "string"
						? data.error.slice(0, 300)
						: "The page action returned an invalid result.",
				),
			);
	};
	const loaded = () => {
		const current = session;
		reset();
		if (current) {
			session = current;
			post({ type: `${channel}ready`, ...current });
		}
	};
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		reset();
		owner.removeEventListener("message", receive);
		owner.removeEventListener("pagehide", dispose);
		options.frame.removeEventListener("load", loaded);
	};
	owner.addEventListener("message", receive);
	owner.addEventListener("pagehide", dispose);
	options.frame.addEventListener("load", loaded);
	return dispose;
}
