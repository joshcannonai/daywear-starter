import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { daywearHostWebMcpRuntime } from "../server/webmcp-host-runtime";
import { wardrobePageTools } from "../src/lib/wardrobe-page-tools";
import {
	BRIDGE_LIMITS,
	createChildToolBridge,
	createHostToolBridge,
	exactToolHostOrigins,
	PAGE_TOOL_BRIDGE_NAMES,
	PINNED_CODEX_TOOL_ORIGIN,
} from "../src/lib/webmcp-host-bridge";

const childOrigin = "https://daywear.vercel.app";
class Surface {
	parent: unknown = this;
	self: unknown = this;
	top: unknown = this;
	location: { origin: string };
	origin: string;
	events = new Map<string, Set<(event: MessageEvent) => unknown>>();
	timeouts = new Map<number, () => void>();
	intervals = new Map<number, () => void>();
	count = 0;
	constructor(origin: string) {
		this.origin = origin;
		this.location = { origin };
	}
	addEventListener = (name: string, fn: (event: MessageEvent) => unknown) => {
		if (!this.events.has(name)) this.events.set(name, new Set());
		this.events.get(name)!.add(fn);
	};
	removeEventListener = (
		name: string,
		fn: (event: MessageEvent) => unknown,
	) => {
		this.events.get(name)?.delete(fn);
	};
	emit(data: unknown, origin: string, source: unknown) {
		for (const fn of this.events.get("message") ?? [])
			void fn({ data, origin, source } as MessageEvent);
	}
	setTimeout = (fn: () => void) => {
		const id = ++this.count;
		this.timeouts.set(id, fn);
		return id;
	};
	clearTimeout = (id: number) => {
		this.timeouts.delete(id);
	};
	setInterval = (fn: () => void) => {
		const id = ++this.count;
		this.intervals.set(id, fn);
		return id;
	};
	clearInterval = (id: number) => {
		this.intervals.delete(id);
	};
	flushTimeouts() {
		const values = [...this.timeouts.values()];
		this.timeouts.clear();
		for (const fn of values) fn();
	}
}
const flush = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};
function pair(hostOrigin = PINNED_CODEX_TOOL_ORIGIN) {
	const host = new Surface(hostOrigin),
		child = new Surface(childOrigin);
	const toHost: { data: Record<string, unknown>; target: string }[] = [],
		toChild: { data: Record<string, unknown>; target: string }[] = [];
	let blocked = false;
	const childProxy = {
		postMessage(data: Record<string, unknown>, target: string) {
			toChild.push({ data, target });
			if (!blocked && target === childOrigin)
				child.emit(data, hostOrigin, parentProxy);
		},
	};
	const parentProxy = {
		postMessage(data: Record<string, unknown>, target: string) {
			toHost.push({ data, target });
			if (!blocked && target === hostOrigin)
				host.emit(data, childOrigin, childProxy);
		},
	};
	child.parent = parentProxy;
	const frameEvents = new Map<string, () => void>();
	const frame = {
		contentWindow: childProxy,
		addEventListener(name: string, fn: () => void) {
			frameEvents.set(name, fn);
		},
		removeEventListener(name: string) {
			frameEvents.delete(name);
		},
	};
	return {
		host,
		child,
		childProxy,
		parentProxy,
		frame,
		toHost,
		toChild,
		block: () => {
			blocked = true;
		},
		load: () => frameEvents.get("load")?.(),
	};
}
function bridgeSetup(
	execute: (name: string, input: Record<string, unknown>) => unknown = (
		name,
		input,
	) => ({ name, input }),
) {
	const p = pair();
	let serial = 0;
	const nonce = () => String(++serial).padStart(43, "0");
	let invoke:
		| ((name: string, input: Record<string, unknown>) => Promise<unknown>)
		| undefined;
	let registrations = 0,
		unregistrations = 0;
	const stopHost = createHostToolBridge({
		window: p.host as unknown as Window,
		frame: p.frame as unknown as HTMLIFrameElement,
		childOrigin,
		nonce,
		register(value) {
			registrations++;
			invoke = value;
			return () => {
				unregistrations++;
			};
		},
	});
	const startChild = () =>
		createChildToolBridge({
			window: p.child as unknown as Window,
			nonce,
			tools: PAGE_TOOL_BRIDGE_NAMES.map((name) => ({
				name,
				execute: (input: Record<string, unknown>) => execute(name, input),
			})),
		});
	const stopChild = startChild();
	return {
		...p,
		stopHost,
		stopChild,
		startChild,
		call: (
			name = PAGE_TOOL_BRIDGE_NAMES[0],
			input: Record<string, unknown> = {},
		) => invoke!(name, input),
		currentInvoke: () => invoke!,
		registrations: () => registrations,
		unregistrations: () => unregistrations,
	};
}
test("host policy pins exact origins and never grants arbitrary sandbox siblings or opaque origins", () => {
	expect(exactToolHostOrigins(childOrigin)).toContain(PINNED_CODEX_TOOL_ORIGIN);
	expect(exactToolHostOrigins(childOrigin)).toContain(childOrigin);
	expect(exactToolHostOrigins("http://127.0.0.1:5176")).toContain(
		"http://127.0.0.1:5176",
	);
	for (const origin of [
		"null",
		"http://evil.test",
		"https://user@evil.test",
		"data:text/html,a",
	])
		expect(exactToolHostOrigins(origin)).not.toContain(origin);
	expect(exactToolHostOrigins(childOrigin)).not.toContain(
		"https://other.web-sandbox.oaiusercontent.com",
	);
});
test("paired exact-origin handshake forwards only requested tool results", async () => {
	const f = bridgeSetup();
	expect(f.registrations()).toBe(1);
	expect(
		await f.call(PAGE_TOOL_BRIDGE_NAMES[1], { id: "garment-one" }),
	).toEqual({ name: PAGE_TOOL_BRIDGE_NAMES[1], input: { id: "garment-one" } });
	expect(f.toHost.every((item) => item.target !== "*")).toBe(true);
	expect(f.toChild.every((item) => item.target === childOrigin)).toBe(true);
	expect(JSON.stringify(f.toChild)).not.toContain("Bearer");
	f.stopChild();
	f.stopHost();
});
test("wrong origin, source and nonce messages cannot register or invoke tools", async () => {
	let calls = 0;
	const f = bridgeSetup(() => {
		calls++;
		return { ok: true };
	});
	const invoke = {
		...f.toChild.find((item) => item.data.type === "daywear:page-tools:ready")!
			.data,
		type: "daywear:page-tools:invoke",
		requestId: "x".repeat(43),
		name: PAGE_TOOL_BRIDGE_NAMES[0],
		input: {},
	};
	f.child.emit(
		invoke,
		"https://attacker.web-sandbox.oaiusercontent.com",
		f.parentProxy,
	);
	f.child.emit(invoke, PINNED_CODEX_TOOL_ORIGIN, {});
	f.child.emit(
		{ ...invoke, parentNonce: "z".repeat(43) },
		PINNED_CODEX_TOOL_ORIGIN,
		f.parentProxy,
	);
	f.child.emit(
		{ ...invoke, childNonce: "z".repeat(43) },
		PINNED_CODEX_TOOL_ORIGIN,
		f.parentProxy,
	);
	f.host.emit(
		{ type: "daywear:page-tools:hello", childNonce: "z".repeat(43) },
		"https://evil.test",
		f.childProxy,
	);
	await flush();
	expect(calls).toBe(0);
	expect(f.registrations()).toBe(1);
	await f.call();
	expect(calls).toBe(1);
	f.stopChild();
	f.stopHost();
});
test("untrusted parent cannot complete the child handshake despite a valid-looking nonce", () => {
	const p = pair("https://attacker.web-sandbox.oaiusercontent.com");
	let ready = 0;
	const stop = createChildToolBridge({
		window: p.child as unknown as Window,
		tools: [],
		nonce: () => "x".repeat(43),
		onReady: () => {
			ready++;
		},
	});
	p.child.emit(
		{
			type: "daywear:page-tools:ready",
			childNonce: "x".repeat(43),
			parentNonce: "y".repeat(43),
		},
		"https://attacker.web-sandbox.oaiusercontent.com",
		p.parentProxy,
	);
	expect(ready).toBe(0);
	expect(
		p.toHost.some(
			(item) =>
				item.target === "https://attacker.web-sandbox.oaiusercontent.com",
		),
	).toBe(false);
	stop();
});
test("account reset rejects pending and stale callbacks; old result cannot cross into the new account", async () => {
	let finish!: (value: unknown) => void;
	const f = bridgeSetup(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	const oldInvoke = f.currentInvoke();
	const pending = f.call();
	const rejected = pending.catch((error) => error as Error);
	f.stopChild();
	expect((await rejected).message).toContain("changed");
	expect(f.unregistrations()).toBe(1);
	const stopNewChild = f.startChild();
	expect(f.registrations()).toBe(2);
	await expect(oldInvoke(PAGE_TOOL_BRIDGE_NAMES[0], {})).rejects.toThrow(
		"no longer active",
	);
	finish({ privateOldAccount: true });
	await flush();
	expect(
		f.toHost.some((item) =>
			JSON.stringify(item.data).includes("privateOldAccount"),
		),
	).toBe(false);
	stopNewChild();
	f.stopHost();
});
test("pending cap, timeout, replay and input bounds prevent uncontrolled actions", async () => {
	const f = bridgeSetup(() => new Promise(() => {}));
	const pending = Array.from({ length: BRIDGE_LIMITS.pending }, () => f.call());
	const rejected = pending.map((value) =>
		value.catch((error) => error as Error),
	);
	await expect(f.call()).rejects.toThrow("Too many");
	f.host.flushTimeouts();
	expect(
		(await Promise.all(rejected)).every((error) =>
			error.message.includes("timed out"),
		),
	).toBe(true);
	await expect(
		f.call(PAGE_TOOL_BRIDGE_NAMES[0], { query: "x".repeat(9000) }),
	).rejects.toThrow("Invalid");
	const command = f.toChild.find(
		(item) => item.data.type === "daywear:page-tools:invoke",
	)!.data;
	const before = f.toHost.length;
	f.child.emit(command, PINNED_CODEX_TOOL_ORIGIN, f.parentProxy);
	await flush();
	expect(f.toHost.length).toBe(before);
	f.stopChild();
	f.stopHost();
});
test("iframe load renews registration without dropping a just-completed handshake", async () => {
	const f = bridgeSetup();
	f.load();
	expect(f.registrations()).toBe(2);
	expect(f.unregistrations()).toBe(1);
	expect(await f.call()).toEqual({
		name: PAGE_TOOL_BRIDGE_NAMES[0],
		input: {},
	});
	f.stopChild();
	f.stopHost();
});
test("generated IIFE registers the same seven schemas through the official SDK with telemetry disabled", async () => {
	const p = pair();
	const registered = new Map<
		string,
		{
			name: string;
			inputSchema: unknown;
			execute: (input: Record<string, unknown>) => Promise<unknown>;
		}
	>();
	let network = 0;
	class MockSubmitEvent {}
	Object.defineProperties(MockSubmitEvent.prototype, {
		agentInvoked: { value: false },
		respondWith: { value() {} },
	});
	const context = {
		async registerTool(
			tool: {
				name: string;
				inputSchema: unknown;
				execute: (input: Record<string, unknown>) => Promise<unknown>;
			},
			options?: { signal?: AbortSignal },
		) {
			registered.set(tool.name, tool);
			options?.signal?.addEventListener("abort", () =>
				registered.delete(tool.name),
			);
		},
	};
	const document = {
		modelContext: context,
		querySelector: () => p.frame,
		referrer: "",
		visibilityState: "visible",
	};
	const scope = {
		window: p.host,
		document,
		navigator: {},
		location: { origin: PINNED_CODEX_TOOL_ORIGIN },
		crypto,
		btoa,
		atob,
		TextEncoder,
		URL,
		Promise,
		EventTarget,
		Event,
		DOMException,
		AbortSignal,
		AbortController,
		SubmitEvent: MockSubmitEvent,
		isSecureContext: true,
		setTimeout: p.host.setTimeout,
		clearTimeout: p.host.clearTimeout,
		fetch: () => {
			network++;
			throw new Error("No network allowed");
		},
	};
	runInNewContext(daywearHostWebMcpRuntime, scope);
	let serial = 0;
	const stopChild = createChildToolBridge({
		window: p.child as unknown as Window,
		nonce: () => String(++serial).padStart(43, "c"),
		tools: PAGE_TOOL_BRIDGE_NAMES.map((name) => ({
			name,
			execute: (input) => ({ tool: name, requested: input }),
		})),
	});
	await flush();
	expect(registered.size).toBe(7);
	for (const source of wardrobePageTools)
		expect(registered.get(source.name)?.inputSchema).toEqual(
			source.inputSchema,
		);
	const result = await registered
		.get(PAGE_TOOL_BRIDGE_NAMES[0])!
		.execute({ query: "white" });
	expect(JSON.stringify(result)).toContain("white");
	expect(network).toBe(0);
	expect(
		(scope as typeof scope & { __WEBMCP_TELEMETRY__: boolean })
			.__WEBMCP_TELEMETRY__,
	).toBe(false);
	stopChild();
	await flush();
	expect(registered.size).toBe(0);
});

test("a same-origin local parent can use the bridge without a wildcard grant", async () => {
	const p = pair(childOrigin);
	let invoke!: (
		name: string,
		input: Record<string, unknown>,
	) => Promise<unknown>;
	let serial = 0;
	const nonce = () => String(++serial).padStart(43, "s");
	const stopHost = createHostToolBridge({
		window: p.host as unknown as Window,
		frame: p.frame as unknown as HTMLIFrameElement,
		childOrigin,
		nonce,
		register(value) {
			invoke = value;
			return () => {};
		},
	});
	const stopChild = createChildToolBridge({
		window: p.child as unknown as Window,
		nonce,
		tools: [
			{ name: PAGE_TOOL_BRIDGE_NAMES[0], execute: () => ({ local: true }) },
		],
	});
	expect(await invoke(PAGE_TOOL_BRIDGE_NAMES[0], {})).toEqual({ local: true });
	expect(p.toHost.some((item) => item.target === "*")).toBe(false);
	stopChild();
	stopHost();
});
test("forged result messages cannot settle a pending request", async () => {
	let finish!: (value: unknown) => void;
	const f = bridgeSetup(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	const pending = f.call();
	let settled = false;
	void pending.then(() => {
		settled = true;
	});
	const request = f.toChild.find(
		(item) => item.data.type === "daywear:page-tools:invoke",
	)!.data;
	const response = {
		type: "daywear:page-tools:result",
		childNonce: request.childNonce,
		parentNonce: request.parentNonce,
		requestId: request.requestId,
		ok: true,
		value: { forged: true },
	};
	f.host.emit(response, "https://evil.test", f.childProxy);
	f.host.emit(response, childOrigin, {});
	f.host.emit(
		{ ...response, parentNonce: "z".repeat(43) },
		childOrigin,
		f.childProxy,
	);
	f.host.emit(
		{ ...response, childNonce: "z".repeat(43) },
		childOrigin,
		f.childProxy,
	);
	await flush();
	expect(settled).toBe(false);
	finish({ real: true });
	expect(await pending).toEqual({ real: true });
	f.stopChild();
	f.stopHost();
});
test("oversized results and page errors fail explicitly without leaking unbounded payloads", async () => {
	const f = bridgeSetup(() => ({
		tooLarge: "x".repeat(BRIDGE_LIMITS.resultBytes),
	}));
	await expect(f.call()).rejects.toThrow("too large");
	expect(
		f.toHost.every(
			(item) => JSON.stringify(item.data).length < BRIDGE_LIMITS.resultBytes,
		),
	).toBe(true);
	f.stopChild();
	f.stopHost();
});
