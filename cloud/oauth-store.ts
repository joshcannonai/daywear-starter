export type OAuthRecord = Record<string, unknown>;
export interface OAuthTransaction {
	get(key: string): Promise<OAuthRecord | null>;
	put(key: string, value: OAuthRecord): void;
}
export interface OAuthStore {
	cleanupExpired?(now: number): Promise<number>;
	transaction<T>(action: (tx: OAuthTransaction) => Promise<T>): Promise<T>;
}
export function memoryOAuthStore(): OAuthStore & {
	records: Map<string, OAuthRecord>;
} {
	const records = new Map<string, OAuthRecord>();
	let tail = Promise.resolve();
	return {
		records,
		async transaction<T>(
			action: (tx: OAuthTransaction) => Promise<T>,
		): Promise<T> {
			const previous = tail;
			let release!: () => void;
			tail = new Promise<void>((resolve) => {
				release = resolve;
			});
			await previous;
			const pending = new Map<string, OAuthRecord>();
			try {
				const result = await action({
					async get(key) {
						const value = pending.get(key) ?? records.get(key);
						return value ? structuredClone(value) : null;
					},
					put(key, value) {
						pending.set(key, structuredClone(value));
					},
				});
				for (const [key, value] of pending) records.set(key, value);
				return result;
			} finally {
				release();
			}
		},
	};
}
