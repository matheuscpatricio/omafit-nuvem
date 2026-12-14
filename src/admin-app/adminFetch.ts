type TokenProvider = () => Promise<string>;

let tokenProvider: TokenProvider | null = null;

export function setAdminSessionTokenProvider(next: TokenProvider | null) {
	tokenProvider = next;
}

export async function authorizedFetch(url: string, options?: RequestInit) {
	const headers = new Headers(options?.headers || {});
	if (tokenProvider) {
		const token = await tokenProvider();
		if (token) headers.set("Authorization", `Bearer ${token}`);
	}
	return fetch(url, { ...options, headers });
}
