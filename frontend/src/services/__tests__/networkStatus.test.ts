import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// `vi.mock` is hoisted above the file body, so everything its factory touches — the stub
// transport and the error class it must share with the module under test — is built here.
const mocked = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(message: string, readonly status: number) { super(message); this.name = 'ApiError'; }
  }
  return { get: vi.fn(), ApiError };
});
const { ApiError } = mocked;
vi.mock('../api', () => ({ api: { get: mocked.get, post: vi.fn() }, ApiError: mocked.ApiError }));
const transport = mocked;

import { networkStatusService } from '../networkStatus';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  transport.get.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  networkStatusService.stopMonitoring();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('network status polling', () => {
  it('stops polling for good once the server says the endpoint is not there', async () => {
    // `app.offline.database.enabled=false` removes the controller, so the answer is 404 and it
    // cannot change without a backend restart. Polling it every five seconds forever was the
    // bug: it must give up after the first refusal.
    transport.get.mockRejectedValue(new ApiError('Not Found', 404));

    networkStatusService.startMonitoring(5000);
    await flush();
    expect(transport.get).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(transport.get).toHaveBeenCalledTimes(1);
  });

  it('falls back to the browser signal when it gives up', async () => {
    transport.get.mockRejectedValue(new ApiError('Not Found', 404));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

    networkStatusService.startMonitoring(5000);
    await flush();

    expect(networkStatusService.getCurrentStatus()).toMatchObject({ online: true, pendingSyncCount: 0 });
  });

  it('keeps polling through a transient failure but reports it once', async () => {
    transport.get.mockRejectedValue(new Error('Failed to fetch'));

    networkStatusService.startMonitoring(5000);
    await flush();
    await vi.advanceTimersByTimeAsync(15_000);

    expect(transport.get.mock.calls.length).toBeGreaterThan(2);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('reports again after recovering and failing anew', async () => {
    // The service is a module singleton, so start from a success: that is what clears the
    // "already reported" flag, and it keeps this test independent of the ones before it.
    transport.get.mockResolvedValueOnce({ online: true, syncInProgress: false, pendingSyncCount: 0, timestamp: 0 });
    networkStatusService.startMonitoring(5000);
    await flush();
    expect(console.error).not.toHaveBeenCalled();

    transport.get.mockRejectedValueOnce(new Error('down'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(console.error).toHaveBeenCalledTimes(1);

    transport.get.mockResolvedValueOnce({ online: true, syncInProgress: false, pendingSyncCount: 0, timestamp: 1 });
    await vi.advanceTimersByTimeAsync(5000);

    transport.get.mockRejectedValueOnce(new Error('down again'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it('keeps polling on a server error that is not a missing endpoint', async () => {
    transport.get.mockRejectedValue(new ApiError('Server Error', 500));

    networkStatusService.startMonitoring(5000);
    await flush();
    await vi.advanceTimersByTimeAsync(15_000);

    expect(transport.get.mock.calls.length).toBeGreaterThan(2);
  });
});
