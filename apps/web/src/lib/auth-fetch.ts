const CREDENTIALS_KEY = "auth_credentials";

export function getAuthHeaders() {
  const stored = localStorage.getItem(CREDENTIALS_KEY);
  if (stored) {
    try {
      const creds = JSON.parse(stored);
      const encoded = btoa(`${creds.username}:${creds.password}`);
      return { "Authorization": `Basic ${encoded}` };
    } catch (e) {
      console.error("Error parsing credentials", e);
    }
  }
  return {};
}

export async function authFetch(url: string, options?: RequestInit): Promise<Response> {
  const headers: HeadersInit = { "Content-Type": "application/json", ...options?.headers, ...getAuthHeaders() };
  return fetch(url, { ...options, headers });
}
