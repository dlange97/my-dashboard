import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { InboxProvider, INBOX_POLL_INTERVAL_MS } from '../context/InboxContext';

const mockGetInbox = jest.fn();
const mockAuth = { isAuthenticated: true };

jest.mock('../api/api', () => ({
  __esModule: true,
  default: { getInboxNotifications: (...args: unknown[]) => mockGetInbox(...args) },
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: () => mockAuth,
}));

let appStateListener: ((state: AppStateStatus) => void) | null = null;

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    await Promise.resolve();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockGetInbox.mockReset();
  mockGetInbox.mockResolvedValue({ items: [], unreadCount: 0 });
  mockAuth.isAuthenticated = true;
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as any;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('InboxProvider polling (mobile)', () => {
  it('pauses in the background and resumes when active', async () => {
    await render(<InboxProvider>{null}</InboxProvider>);
    await advance(0);
    expect(mockGetInbox).toHaveBeenCalledTimes(1);

    await advance(INBOX_POLL_INTERVAL_MS);
    expect(mockGetInbox).toHaveBeenCalledTimes(2);

    await act(async () => appStateListener?.('background'));
    await advance(INBOX_POLL_INTERVAL_MS * 3);
    expect(mockGetInbox).toHaveBeenCalledTimes(2);

    await act(async () => appStateListener?.('active'));
    await advance(0);
    expect(mockGetInbox).toHaveBeenCalledTimes(3);
  });

  it('stops polling after a 401', async () => {
    mockGetInbox.mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }));
    await render(<InboxProvider>{null}</InboxProvider>);
    await advance(0);
    await advance(INBOX_POLL_INTERVAL_MS * 3);
    expect(mockGetInbox).toHaveBeenCalledTimes(1);
  });

  it('does not poll when signed out', async () => {
    mockAuth.isAuthenticated = false;
    await render(<InboxProvider>{null}</InboxProvider>);
    await advance(INBOX_POLL_INTERVAL_MS * 2);
    expect(mockGetInbox).not.toHaveBeenCalled();
  });
});
