import { clearCredentials } from '../features/auth/authSlice';
import { store } from '../store/store';
import { authenticatedRequest } from './authenticatedRequest';

// Same-origin '/api' so requests go through the nginx reverse proxy
// (location /api -> backend:8080). The previous value pointed cross-origin at
// the audit-collector (localhost:8081), which has neither these endpoints nor
// CORS headers, so every call failed preflight. Callers pass bare paths
// (e.g. '/notes', '/note-links/...'); this base supplies the '/api' prefix.
const API_BASE_URL = '/api';

export type ApiOptions = RequestInit;

/**
 * A request that reached the server and came back refused. Carries the status so callers can
 * tell "this deployment does not have that endpoint" (404) from "try again later" — matching on
 * `statusText` is not reliable enough to decide whether to keep polling.
 */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Shared JSON client, on the same authenticated transport as the rest of the app.
 *
 * It used to call `fetch` directly and send no Authorization header, relying on a session
 * cookie that bearer-token deployments (the desktop app against a deployed origin) do not
 * have. Spring Security answers an unauthenticated `/api/**` call with 302 to `/login`, and
 * because `fetch` follows redirects by default the caller got the login page back: status
 * 200, `response.ok` true, so the 302 branch below it was unreachable and the HTML was
 * handed back as if it were the parsed payload. Callers polling on a timer did that forever
 * without surfacing an error — `networkStatus` refetched the whole login document every five
 * seconds. `authenticatedRequest` attaches the bearer token and uses `redirect: 'error'`, so
 * an auth failure now throws instead of impersonating a successful response.
 */
export async function apiClient(endpoint: string, options: ApiOptions = {}) {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await authenticatedRequest(`${API_BASE_URL}${endpoint}`, { ...options, headers });

  if (!response.ok) {
    // A redirect never reaches here (`redirect: 'error'` rejects first), so only a real
    // status can clear the session. Transient network failures reject too, and are left to
    // propagate: they must not sign the user out.
    if (response.status === 401 || response.status === 403) {
      store.dispatch(clearCredentials());
    }
    throw new ApiError(response.statusText || `HTTP ${response.status}`, response.status);
  }

  const contentType = response.headers.get('Content-Type');
  if (contentType?.includes('application/json')) {
    return response.json();
  }

  return response.text();
}

// Convenience methods
export const api = {
  get: (endpoint: string, options?: ApiOptions) => 
    apiClient(endpoint, { method: 'GET', ...options }),
    
  post: (endpoint: string, data: any, options?: ApiOptions) =>
    apiClient(endpoint, {
      method: 'POST',
      body: JSON.stringify(data),
      ...options,
    }),

  put: (endpoint: string, data: any, options?: ApiOptions) =>
    apiClient(endpoint, {
      method: 'PUT',
      body: JSON.stringify(data),
      ...options,
    }),

  delete: (endpoint: string, options?: ApiOptions) =>
    apiClient(endpoint, { method: 'DELETE', ...options }),
};
