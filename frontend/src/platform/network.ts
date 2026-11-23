import { authenticatedRequest } from '../services/authenticatedRequest';
import { desktopServices, type DesktopServices } from './desktop';

/**
 * Network and document services a plugin needs regardless of platform (#495).
 * The desktop shell runs them locally; everywhere else (Android, browsers)
 * the same calls go to the Modulo server's `/api/remote` adapters, which hold
 * provider credentials and apply the server's outbound-request policy. Results
 * have the same shape on both routes.
 */
export type WatchState = {
  id: string; url: string; selector?: string; lastHash?: string; lastSnapshot?: string;
};
export type WatchResult = WatchState & {
  status: string; previousHash?: string; previousSnapshot?: string; lastChecked?: string; lastChanged?: string;
  changeSummary?: string; materiality?: 'Unknown' | 'Minor' | 'Material'; addedLines?: string[]; removedLines?: string[];
  sourceUrl?: string; error?: string;
};

export interface NetworkServices {
  /** 'desktop' runs locally; 'server' calls the Modulo server. */
  readonly route: 'desktop' | 'server';
  credentials: Pick<DesktopServices['credentials'], 'set'>;
  providers: DesktopServices['providers'];
  feeds: DesktopServices['feeds'];
  archive: {
    capture: (url: string) => Promise<Awaited<ReturnType<DesktopServices['archive']['capture']>> & { fileId?: string }>;
    import: DesktopServices['archive']['import'];
  };
  caldav: DesktopServices['caldav'];
  ntfy: DesktopServices['ntfy'];
}

/** Server error codes as sentences a user can act on. */
const MESSAGES: Record<string, string> = {
  IDENTIFIER_NOT_RECOGNIZED: 'Paste a DOI, an arXiv ID or a paper link (doi.org, arxiv.org, a publisher page with the DOI in it).',
  WORK_NOT_FOUND: 'Neither OpenAlex nor Crossref knows this work.',
  REFERENCES_UNAVAILABLE: 'OpenAlex has no reference list for this work.',
  CITATIONS_UNAVAILABLE: 'OpenAlex has no citation data for this work.',
  SCHOLARLY_RATE_LIMITED: 'OpenAlex or Crossref is rate-limiting requests. Try again in a minute, or store an OpenAlex API key as the “openalexKey” credential.',
  QUERY_INVALID: 'Enter a search query of up to 500 characters.',
  URL_INVALID: 'Enter a valid web address.',
  URL_SCHEME_NOT_ALLOWED: 'Use an http:// or https:// address.',
  URL_CREDENTIALS_NOT_ALLOWED: 'Remove the user name and password from the address; save them as a credential instead.',
  URL_PORT_NOT_ALLOWED: 'The server only connects to ports 80, 443, 8080 and 8443.',
  URL_ADDRESS_NOT_ALLOWED: 'The Modulo server does not connect to private or local network addresses. Use the desktop app for services on your home network.',
  REMOTE_HOST_UNKNOWN: 'That host name could not be found.',
  REMOTE_UNREACHABLE: 'The service did not respond. Check the address and try again.',
  REMOTE_AUTH_REJECTED: 'The service rejected the saved credentials.',
  REMOTE_NOT_FOUND: 'Nothing was found at that address.',
  REMOTE_RESPONSE_TOO_LARGE: 'The response was larger than 5 MB.',
  REMOTE_CREDENTIALS_UNCONFIGURED: 'This Modulo server cannot store service credentials yet. Ask its administrator to set MODULO_REMOTE_CREDENTIAL_KEY.',
  CREDENTIAL_MISSING_MINIFLUX: 'Save a Miniflux API token first.',
  CREDENTIAL_MISSING_CALDAV: 'Save CalDAV credentials first.',
  CALDAV_CONFLICT: 'The event changed in the calendar since the last sync. Sync, then try again.',
  CALDAV_READ_ONLY: 'The CalDAV account may not write to this calendar.',
  CALDAV_RECURRING_READ_ONLY: 'Recurring events can only be edited in the calendar app; Modulo can move a series’ times.',
  CALDAV_NOT_A_SERIES: 'This event is not a recurring series.',
  CALDAV_SERIES_COUNT_UNSUPPORTED: 'Series with a fixed number of occurrences cannot be moved from Modulo.',
  CALDAV_END_BEFORE_START: 'The end must be after the start.',
  CALDAV_WINDOW_INVALID: 'The sync window is invalid.',
  CALDAV_FOREIGN_ORIGIN: 'The calendar pointed to a different server; Modulo refused it.',
  CALDAV_SAME_CALENDAR: 'The event is already in that calendar.',
  RECURRENCEID_REQUIRED: 'This occurrence could not be identified; sync and try again.',
  TITLE_REQUIRED: 'Enter a title.',
  STARTSAT_INVALID: 'The start date or time is invalid.',
  ENDSAT_INVALID: 'The end date or time is invalid.',
  CREDENTIAL_MISSING_TMDB: 'Save a TMDB token first.',
  CREDENTIAL_MISSING_YOUTUBE: 'Save a YouTube API key first.',
  CREDENTIAL_MISSING_IGDB: 'Save IGDB/Twitch credentials first.',
  NTFY_TOPIC_REQUIRED: 'Enter an ntfy topic.',
  PDF_ENCRYPTED: 'Password-protected PDFs cannot be processed.',
  PDF_INVALID: 'One of the files is not a readable PDF.',
  PDF_TOO_LARGE: 'Each PDF must be 25 MB or smaller.',
  PDF_TOO_MANY_PAGES: 'The PDFs have more than 2,000 pages together.',
  PDF_MERGE_NEEDS_TWO: 'Choose at least two PDFs to merge.',
};

export class RemoteServiceError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authenticatedRequest(`/api/remote${path}`, {
    ...init, headers: init.body instanceof FormData ? init.headers : { 'Content-Type': 'application/json', ...init.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { code?: string };
    const code = body.code || `HTTP_${response.status}`;
    throw new RemoteServiceError(code, MESSAGES[code] ?? (response.status >= 500 ? 'The Modulo server could not complete the request.' : `Request failed (${code}).`));
  }
  return response.json() as Promise<T>;
}

const post = <T,>(path: string, body: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const serverNetworkServices: NetworkServices = {
  route: 'server',
  credentials: { set: (key, value) => call(`/credentials/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ value }) }) },
  providers: { search: (provider, query) => call(`/metadata?provider=${encodeURIComponent(provider)}&q=${encodeURIComponent(query)}`) },
  feeds: { sync: options => post('/feeds', options) },
  archive: { capture: url => post('/archive/capture', { url }), import: options => post('/archive/import', options) },
  caldav: { sync: url => post('/caldav', { url }) },
  ntfy: { publish: options => post('/ntfy', options) },
};

export function networkServices(): NetworkServices {
  const desktop = desktopServices();
  return desktop ? { route: 'desktop', ...desktop } : serverNetworkServices;
}

/** A calendar found below the configured CalDAV URL. */
export interface CaldavCalendar { url: string; name: string; color: string | null; writable: boolean }

/** One event instance; recurring series arrive expanded, one entry per occurrence. */
export interface CaldavEvent {
  remoteId: string; uid: string; title: string; startsAt: string; endsAt: string; allDay: string;
  location: string; description: string; recurring: string; recurrenceId: string; href: string; etag: string;
  calendarUrl: string; calendarName: string; calendarColor: string; writable: string;
}

export interface CaldavEventInput {
  href?: string; etag?: string; calendarUrl?: string; title: string; startsAt: string; endsAt?: string;
  location?: string; description?: string; timezone?: string;
}

/**
 * Two-way CalDAV through the Modulo server. Always the server route, also inside the desktop
 * shell, so every client sees the same calendars and the credentials stay server-side.
 */
export const caldavServer = {
  setCredentials: (username: string, password: string) => Promise.all([
    serverNetworkServices.credentials.set('caldavUsername', username),
    serverNetworkServices.credentials.set('caldavPassword', password),
  ]),
  sync: (url: string, options: { from?: string; to?: string; timezone?: string } = {}) =>
    post<{ calendars: CaldavCalendar[]; events: CaldavEvent[]; from: string; to: string }>('/caldav/sync', { url, ...options }),
  save: (event: CaldavEventInput) => post<{ href: string; uid: string; etag: string }>('/caldav/events', event),
  remove: (href: string, etag?: string) => post<{ deleted: string }>('/caldav/events/delete', { href, etag }),
  retimeSeries: (options: { href: string; etag?: string; start: string; end: string; from?: string; timezone?: string }) =>
    post<{ href: string; uid: string; mode: 'split' | 'in-place' }>('/caldav/series/retime', options),
  /** Change one occurrence of a series (times, title, description); the rest of the series is untouched. */
  saveInstance: (options: { href: string; etag?: string; recurrenceId: string; startsAt?: string; endsAt?: string; title?: string; description?: string; timezone?: string }) =>
    post<{ href: string; uid: string; etag: string; mode: 'created' | 'updated' }>('/caldav/instances', options),
  /** Move an event to another calendar on the same server. */
  move: (href: string, calendarUrl: string, etag?: string) => post<{ href: string; etag: string }>('/caldav/events/move', { href, etag, calendarUrl }),
};

/** One stateless web-watch check per item on the server; the caller stores the returned state. */
export function checkWatchesOnServer(items: WatchState[]): Promise<WatchResult[]> {
  return post('/web-watch/check', { items });
}

/** Runs a PDF operation on the server and returns the result file. */
export async function runPdfOnServer(operation: 'Merge' | 'Split' | 'Rotate' | 'Extract text', files: File[]):
  Promise<{ file: File; details: string }> {
  const form = new FormData();
  form.set('operation', operation);
  for (const file of files) form.append('files', file, file.name);
  const response = await authenticatedRequest('/api/remote/pdf', { method: 'POST', body: form });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { code?: string };
    const code = body.code || `HTTP_${response.status}`;
    throw new RemoteServiceError(code, MESSAGES[code] ?? 'The PDF operation failed.');
  }
  const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
  const blob = await response.blob();
  return { file: new File([blob], name ? decodeURIComponent(name) : 'result', { type: blob.type }),
    details: response.headers.get('X-Modulo-Details') ?? '' };
}

/** A scholarly work as Modulo's server normalizes it from OpenAlex or Crossref. */
export interface ScholarWork {
  openalexId: string; doi: string; title: string; authors: string[]; year: number | null; venue: string; type: string; url: string;
  openAccessUrl: string; abstract: string; isRetracted: boolean; citedByCount: number; referencesCount: number; isPreprint: boolean;
  publishedDoi?: string; source: 'OpenAlex' | 'Crossref';
}
export interface ScholarPage { count: number; page: number; works: ScholarWork[] }
export interface ScholarCheck { input: string; doi?: string; title?: string; retracted?: boolean; isPreprint?: boolean; publishedDoi?: string;
  notices?: { type: string; doi: string; date: string }[]; error?: string; noticeError?: string }

/** Multilingual sentence embeddings computed on the Modulo server (no text leaves it). */
export const embeddingServer = {
  /** L2-normalised vectors, in order; a dot product is the cosine similarity. */
  embed: async (texts: string[]): Promise<Float32Array[]> => {
    const result = await post<{ model: string; vectors: string[] }>('/embeddings', { texts });
    return result.vectors.map((encoded) => { const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)); return new Float32Array(bytes.buffer, 0, bytes.byteLength / 4); });
  },
};

/** OpenAlex/Crossref lookups through the server (no user identity is sent to them). */
export const scholarServer = {
  work: (id: string) => call<ScholarWork>(`/scholar/work?id=${encodeURIComponent(id)}`),
  references: (id: string) => call<ScholarPage>(`/scholar/references?id=${encodeURIComponent(id)}`),
  citing: (id: string, page = 1, since?: string) => call<ScholarPage>(`/scholar/citing?id=${encodeURIComponent(id)}&page=${page}${since ? `&since=${since}` : ''}`),
  search: (query: string, options: { from?: number; to?: number; type?: string; page?: number } = {}) => call<ScholarPage>(`/scholar/search?${new URLSearchParams({
    q: query, page: String(options.page ?? 1), ...(options.from ? { from: String(options.from) } : {}), ...(options.to ? { to: String(options.to) } : {}), ...(options.type ? { type: options.type } : {}) })}`),
  check: (dois: string[]) => post<ScholarCheck[]>('/scholar/check', { dois }),
};
