import "./webmcp-privacy";
import {
	type ModelContextLike,
	registerTools,
	resolveModelContext,
} from "@nekuda/webmcp-sdk";
import { useEffect, useRef, useState } from "react";
import {
	activateWardrobePageTools,
	type PageToolContext,
	wardrobePageTools,
} from "./wardrobe-page-tools";
import { createChildToolBridge } from "./webmcp-host-bridge";
import { scopedToolRegistration } from "./webmcp-runtime";

export function bindPageToolRegistrationScope(
	native: ModelContextLike | undefined,
	isCurrent: () => boolean,
): ModelContextLike | undefined {
	if (!native) return undefined;
	const ensureCurrent = () => {
		if (!isCurrent())
			throw new Error(
				"The wardrobe account changed. Wait for the current workspace.",
			);
	};
	return {
		registerTool(tool, options) {
			ensureCurrent();
			return native.registerTool(
				{
					...tool,
					async execute(input) {
						ensureCurrent();
						const result = await tool.execute(input);
						ensureCurrent();
						return result;
					},
				},
				options,
			);
		},
	};
}

export function useWardrobePageTools(context: PageToolContext) {
	const latest = useRef(context);
	latest.current = context;
	const [status, setStatus] = useState("Opening agent tools");
	useEffect(() => {
		if (!context.ready) {
			setStatus("Waiting for the wardrobe");
			return;
		}
		const deactivate = activateWardrobePageTools(() => latest.current);
		let mounted = true;
		const bridgeScope = context.scope;
		const isCurrent = () =>
			mounted && latest.current.ready && latest.current.scope === bridgeScope;
		const registration = registerTools(wardrobePageTools, {
			telemetry: false,
			modelContext: bindPageToolRegistrationScope(
				scopedToolRegistration() ?? resolveModelContext(),
				isCurrent,
			),
		});
		const guardedTools = wardrobePageTools.map((tool) => ({
			name: tool.name,
			execute(input: Record<string, unknown>) {
				if (!isCurrent())
					throw new Error(
						"The wardrobe account changed. Wait for the current workspace.",
					);
				return tool.execute(input);
			},
		}));
		const stopBridge = createChildToolBridge({
			window,
			tools: guardedTools,
			onReady: () => {
				if (mounted) setStatus("Seven page tools ready");
			},
		});
		void registration.ready.then((results) => {
			if (mounted)
				setStatus(
					results.every((result) => result.state === "registered")
						? "Seven page tools ready"
						: results.some((result) => result.state === "failed")
							? "Page tool registration failed"
							: "This browser does not expose WebMCP",
				);
		});
		return () => {
			mounted = false;
			stopBridge();
			registration.unregister();
			deactivate();
		};
	}, [context.ready, context.scope]);
	return status;
}
