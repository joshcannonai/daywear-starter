import { useEffect, useState } from "react";

type ConnectionRequest = {
	client: { id: string; name: string };
	scopes: string[];
	expiresAt: number;
	ownerEmail: string;
};
export type AgentConnectionProps = {
	cloudApiBaseUrl: string;
	getFirebaseToken: () => Promise<string>;
	signIn: () => Promise<void>;
	signedIn: boolean;
	accountEmail?: string | null;
};
const permissionName = (scope: string) =>
	scope === "daywear.read"
		? "Read your wardrobe and saved fits"
		: scope === "daywear.fits.write"
			? "Save fits and edit their names, notes and favorites"
			: scope;
export default function AgentConnection({
	cloudApiBaseUrl,
	getFirebaseToken,
	signIn,
	signedIn,
	accountEmail,
}: AgentConnectionProps) {
	const [request, setRequest] = useState<ConnectionRequest | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const requestToken = new URLSearchParams(window.location.search).get(
		"request",
	);
	useEffect(() => {
		const controller = new AbortController();
		if (
			!requestToken ||
			!/^[A-Za-z0-9_-]{43}$/.test(requestToken) ||
			!cloudApiBaseUrl
		) {
			setError(
				"This agent connection link is incomplete. Restart from your agent.",
			);
			return;
		}
		let endpoint: URL;
		try {
			endpoint = new URL(cloudApiBaseUrl);
			if (
				endpoint.protocol !== "https:" &&
				!["localhost", "127.0.0.1"].includes(endpoint.hostname)
			)
				throw new Error();
		} catch {
			setError("The private connection service is unavailable.");
			return;
		}
		fetch(`${endpoint.origin}/oauth/request`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ requestToken }),
			signal: controller.signal,
			credentials: "omit",
			referrerPolicy: "no-referrer",
		})
			.then(async (response) => {
				if (!response.ok)
					throw new Error(
						"This connection request expired or is unavailable. Restart from your agent.",
					);
				return response.json();
			})
			.then((value) => {
				if (
					!value?.client?.name ||
					!Array.isArray(value.scopes) ||
					value.scopes.some(
						(scope: string) =>
							!["daywear.read", "daywear.fits.write"].includes(scope),
					)
				)
					throw new Error("This connection request could not be verified.");
				setRequest(value);
			})
			.catch((failure) => {
				if (!controller.signal.aborted) setError(failure.message);
			});
		return () => controller.abort();
	}, [requestToken, cloudApiBaseUrl]);
	const approve = async (allowed: boolean) => {
		if (busy || !request || request.expiresAt <= Date.now()) {
			if (request && request.expiresAt <= Date.now())
				setError("This request expired. Restart from your agent.");
			return;
		}
		setBusy(true);
		setError("");
		try {
			const token = allowed ? await getFirebaseToken() : "";
			const response = await fetch(
				`${new URL(cloudApiBaseUrl).origin}/oauth/approve`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${token}`,
					},
					body: JSON.stringify({ requestToken, approve: allowed }),
					credentials: "omit",
					referrerPolicy: "no-referrer",
				},
			);
			if (!response.ok)
				throw new Error(
					response.status === 403
						? "Sign in to the owner account shown above."
						: "The connection could not finish. Restart from your agent.",
				);
			const result = await response.json();
			const redirect = new URL(result.redirect);
			if (
				redirect.protocol !== "https:" &&
				!(
					redirect.protocol === "http:" &&
					["127.0.0.1", "localhost", "[::1]"].includes(redirect.hostname)
				)
			)
				throw new Error("The agent callback is invalid.");
			window.location.assign(redirect.href);
		} catch (failure) {
			setError(
				failure instanceof Error
					? failure.message
					: "The connection could not finish.",
			);
			setBusy(false);
		}
	};
	return (
		<main
			className="agent-connection"
			style={{ maxWidth: 520, margin: "max(32px, 10vh) auto", padding: 24 }}
		>
			<p>DayWear private connection</p>
			<h1>Connect your agent</h1>
			{request ? (
				<>
					<p>
						<strong>{request.client.name}</strong> is requesting permission to
						use your DayWear account.
					</p>
					<p>Owner account: {request.ownerEmail}</p>
					<ul>
						{request.scopes.map((scope) => (
							<li key={scope}>{permissionName(scope)}</li>
						))}
					</ul>
					<p>
						This connection cannot delete clothing or generate images. You can
						disconnect it through the agent’s connection settings.
					</p>
					{signedIn ? (
						<>
							<p>Signed in{accountEmail ? ` as ${accountEmail}` : ""}.</p>
							<button
								type="button"
								className="button primary"
								onClick={() => void approve(true)}
								disabled={busy}
							>
								Connect agent
							</button>{" "}
						</>
					) : (
						<button
							type="button"
							className="button primary"
							disabled={busy}
							onClick={() => {
								setBusy(true);
								void signIn()
									.catch(() => setError("Sign-in did not finish. Try again."))
									.finally(() => setBusy(false));
							}}
						>
							Continue with Google
						</button>
					)}
					<button
						type="button"
						className="button"
						onClick={() => void approve(false)}
						disabled={busy}
					>
						Cancel
					</button>
				</>
			) : !error ? (
				<p role="status">Checking the connection request…</p>
			) : null}
			{error ? <p role="alert">{error}</p> : null}
		</main>
	);
}
