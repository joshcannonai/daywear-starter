import "./webmcp-privacy";
import { installWebMCP } from "@mcp-b/webmcp-polyfill";
import { PINNED_TOOL_HOST_ORIGINS } from "./webmcp-host-bridge";

installWebMCP();
type RuntimeTool = {
	name: string;
	description: string;
	inputSchema?: Record<string, unknown>;
	execute: (input: Record<string, unknown>) => Promise<unknown>;
};
type NativeContext = {
	registerTool: (
		tool: RuntimeTool,
		options?: { signal?: AbortSignal; exposedTo?: string[] },
	) => Promise<void>;
	getTools: () => Promise<RuntimeTool[]>;
	executeTool: (
		tool: RuntimeTool,
		input: Record<string, unknown>,
	) => Promise<string>;
};
export function trustedToolParent(
	referrer: string,
	embedded: boolean,
): string[] {
	if (!embedded || !referrer) return [];
	try {
		const url = new URL(referrer);
		return url.protocol === "https:" &&
			(PINNED_TOOL_HOST_ORIGINS as readonly string[]).includes(url.origin) &&
			!url.username &&
			!url.password
			? [url.origin]
			: [];
	} catch {
		return [];
	}
}
export function browserToolContext(): NativeContext | undefined {
	if (typeof document === "undefined") return undefined;
	try {
		return (document as Document & { modelContext?: NativeContext })
			.modelContext;
	} catch {
		return undefined;
	}
}
export function scopedToolRegistration(confirmedParent?: string[]) {
	const native = browserToolContext();
	if (!native) return undefined;
	const exposedTo = (confirmedParent ?? []).filter((origin) =>
		trustedToolParent(origin, true).includes(origin),
	);
	return {
		registerTool: (tool: RuntimeTool, options?: { signal?: AbortSignal }) =>
			native.registerTool(tool, { ...options, exposedTo }),
	};
}
