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
  const headers = new Headers(options?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  for (const [name, value] of Object.entries(getAuthHeaders())) {
    headers.set(name, value);
  }
  return fetch(url, { ...options, headers });
}
