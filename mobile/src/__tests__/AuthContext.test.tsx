import React from 'react';
import { Text } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { __resetSessionForTests, getSession } from '../api/session';
import { buildFakeJwt, mockUser } from './helpers';

let mockExpiredCallback: (() => void) | null = null;
let mockInstanceInvalidCallback: (() => void) | null = null;

jest.mock('../api/api', () => ({
  __esModule: true,
  default: {
    me: jest.fn().mockResolvedValue(null),
    logout: jest.fn().mockResolvedValue(null),
    getMyInstances: jest.fn().mockResolvedValue([]),
  },
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue('rejected'),
  setOnSessionExpired: jest.fn((cb: (() => void) | null) => {
    mockExpiredCallback = cb;
  }),
  setOnInstanceInvalid: jest.fn((cb: (() => void) | null) => {
    mockInstanceInvalidCallback = cb;
  }),
}));

import api, { refreshSession, refreshSessionOutcome } from '../api/api';

const secureStore = SecureStore as unknown as { __reset: () => void };

function Probe() {
  const { isAuthenticated, isReady, sessionNotice, user } = useAuth();
  return (
    <Text testID="probe">
      {`${isReady ? 'ready' : 'loading'}|${isAuthenticated ? 'in' : 'out'}|${
        sessionNotice ?? 'none'
      }|${user?.email ?? 'nobody'}`}
    </Text>
  );
}

async function renderProvider() {
  const utils = await render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() =>
    expect(utils.getByTestId('probe').props.children).toMatch(/^ready/),
  );
  return utils;
}

beforeEach(async () => {
  secureStore.__reset();
  __resetSessionForTests();
  await AsyncStorage.clear();
  jest.clearAllMocks();
  (refreshSession as jest.Mock).mockResolvedValue(false);
  (refreshSessionOutcome as jest.Mock).mockResolvedValue('rejected');
});

describe('AuthProvider (mobile)', () => {
  it('restores a valid session and reads the user from AsyncStorage', async () => {
    await SecureStore.setItemAsync('dashboard_token', buildFakeJwt());
    await AsyncStorage.setItem('dashboard_user', JSON.stringify(mockUser));

    const { getByTestId } = await renderProvider();

    expect(getByTestId('probe').props.children).toBe(
      `ready|in|none|${mockUser.email}`,
    );
  });

  it('migrates a legacy user record from SecureStore to AsyncStorage', async () => {
    await SecureStore.setItemAsync('dashboard_token', buildFakeJwt());
    await SecureStore.setItemAsync('dashboard_user', JSON.stringify(mockUser));

    await renderProvider();

    expect(await SecureStore.getItemAsync('dashboard_user')).toBeNull();
    expect(JSON.parse((await AsyncStorage.getItem('dashboard_user'))!)).toMatchObject({
      email: mockUser.email,
    });
  });

  it('starts logged out when the stored token is expired and refresh fails', async () => {
    await SecureStore.setItemAsync('dashboard_token', buildFakeJwt({ exp: 1 }));
    await SecureStore.setItemAsync('dashboard_refresh_token', 'refresh-1');
    await AsyncStorage.setItem('dashboard_user', JSON.stringify(mockUser));

    const { getByTestId } = await renderProvider();

    expect(refreshSessionOutcome).toHaveBeenCalledTimes(1);
    expect(getByTestId('probe').props.children).toBe('ready|out|none|nobody');
    expect(await SecureStore.getItemAsync('dashboard_token')).toBeNull();
    expect(await AsyncStorage.getItem('dashboard_user')).toBeNull();
  });

  it('uses a refreshed token when the stored one is expired', async () => {
    await SecureStore.setItemAsync('dashboard_token', buildFakeJwt({ exp: 1 }));
    await SecureStore.setItemAsync('dashboard_refresh_token', 'refresh-1');
    await AsyncStorage.setItem('dashboard_user', JSON.stringify(mockUser));
    (refreshSessionOutcome as jest.Mock).mockImplementation(async () => {
      const { setTokens } = jest.requireActual('../api/session');
      await setTokens(buildFakeJwt(), 'refresh-2');
      return 'ok';
    });

    const { getByTestId } = await renderProvider();

    expect(getByTestId('probe').props.children).toMatch(/^ready\|in\|/);
  });

  it('keeps tokens and opens with the stored profile when refresh fails transiently (REV-D1)', async () => {
    await SecureStore.setItemAsync('dashboard_token', buildFakeJwt({ exp: 1 }));
    await SecureStore.setItemAsync('dashboard_refresh_token', 'refresh-1');
    await AsyncStorage.setItem('dashboard_user', JSON.stringify(mockUser));
    (refreshSessionOutcome as jest.Mock).mockResolvedValue('transient');

    const { getByTestId } = await renderProvider();

    expect(getByTestId('probe').props.children).toMatch(/^ready\|in\|/);
    expect(await SecureStore.getItemAsync('dashboard_refresh_token')).toBe('refresh-1');
    expect(await AsyncStorage.getItem('dashboard_user')).not.toBeNull();
  });

  it('keeps the refresh token for the next start when there is no usable token and refresh is transient', async () => {
    await SecureStore.setItemAsync('dashboard_refresh_token', 'refresh-1');
    (refreshSessionOutcome as jest.Mock).mockResolvedValue('transient');

    const { getByTestId } = await renderProvider();

    expect(getByTestId('probe').props.children).toBe('ready|out|none|nobody');
    expect(await SecureStore.getItemAsync('dashboard_refresh_token')).toBe('refresh-1');
  });

  it('clears the session when the refresh token is rejected', async () => {
    await SecureStore.setItemAsync('dashboard_token', buildFakeJwt({ exp: 1 }));
    await SecureStore.setItemAsync('dashboard_refresh_token', 'refresh-1');
    (refreshSessionOutcome as jest.Mock).mockResolvedValue('rejected');

    await renderProvider();

    expect(await SecureStore.getItemAsync('dashboard_refresh_token')).toBeNull();
  });

  it('logs out locally with an "expired" notice when the API reports session expiry', async () => {
    await SecureStore.setItemAsync('dashboard_token', buildFakeJwt());
    await SecureStore.setItemAsync('dashboard_refresh_token', 'refresh-1');
    await AsyncStorage.setItem('dashboard_user', JSON.stringify(mockUser));
    const { getByTestId } = await renderProvider();

    await act(async () => {
      mockExpiredCallback?.();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByTestId('probe').props.children).toBe('ready|out|expired|nobody');
    expect(getSession().refreshToken).toBeNull();
    expect(await SecureStore.getItemAsync('dashboard_refresh_token')).toBeNull();
    expect(api.logout).not.toHaveBeenCalled();
  });
});

describe('AuthProvider instances (K4)', () => {
  let auth: ReturnType<typeof useAuth> | null = null;

  function Capture() {
    auth = useAuth();
    return (
      <Text testID="state">
        {`${auth.needsInstanceSelection ? 'pick' : 'app'}|${auth.user?.instanceId ?? 'none'}|${
          auth.instanceNotice ?? 'none'
        }`}
      </Text>
    );
  }

  async function renderCapture() {
    const utils = await render(
      <AuthProvider>
        <Capture />
      </AuthProvider>,
    );
    await waitFor(() => expect(auth?.isReady).toBe(true));
    return utils;
  }

  const loginResponse = (instances: string[], instanceId?: string) => ({
    token: buildFakeJwt(),
    refresh_token: 'refresh-1',
    user: { ...mockUser, instanceId, instances },
  });

  beforeEach(() => {
    auth = null;
  });

  it('selects the only instance from user.instances on login', async () => {
    const { getByTestId } = await renderCapture();

    await act(async () => {
      await auth!.login(loginResponse(['inst-1'], 'inst-1'));
    });

    expect(getByTestId('state').props.children).toBe('app|inst-1|none');
    expect(getSession().instanceId).toBe('inst-1');
    expect(getSession().refreshToken).toBe('refresh-1');
    expect(api.getMyInstances).not.toHaveBeenCalled();
  });

  it('asks to pick an instance when the user has several', async () => {
    const { getByTestId } = await renderCapture();

    await act(async () => {
      await auth!.login(loginResponse(['inst-1', 'inst-2']));
    });

    expect(getByTestId('state').props.children).toBe('pick|none|none');
    expect(getSession().instanceId).toBeNull();

    await act(async () => {
      await auth!.selectInstance('inst-2');
    });
    expect(getByTestId('state').props.children).toBe('app|inst-2|none');
    expect(getSession().instanceId).toBe('inst-2');
  });

  it('on 403 for the instance: refreshes, reloads /auth/me + /auth/my-instances and shows the picker', async () => {
    const { getByTestId } = await renderCapture();
    await act(async () => {
      await auth!.login(loginResponse(['inst-1', 'inst-2'], undefined));
      await auth!.selectInstance('inst-2');
    });
    (api.me as jest.Mock).mockResolvedValue({
      user: { ...mockUser, instanceId: null, instances: ['inst-1', 'inst-3'] },
    });
    (api.getMyInstances as jest.Mock).mockResolvedValue([
      { id: 'inst-1', name: 'One', subdomain: 'one' },
      { id: 'inst-3', name: 'Three', subdomain: 'three' },
    ]);

    await act(async () => {
      mockInstanceInvalidCallback?.();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(refreshSession).toHaveBeenCalled();
    expect(api.me).toHaveBeenCalled();
    expect(api.getMyInstances).toHaveBeenCalled();
    expect(getByTestId('state').props.children).toBe('pick|none|instance_lost');
    expect(getSession().instanceId).toBeNull();
  });

  it('after losing the instance, a single remaining instance is selected automatically', async () => {
    const { getByTestId } = await renderCapture();
    await act(async () => {
      await auth!.login(loginResponse(['inst-1'], 'inst-1'));
    });
    (api.me as jest.Mock).mockResolvedValue({
      user: { ...mockUser, instanceId: 'inst-9', instances: ['inst-9'] },
    });
    (api.getMyInstances as jest.Mock).mockResolvedValue([
      { id: 'inst-9', name: 'Nine', subdomain: 'nine' },
    ]);

    await act(async () => {
      mockInstanceInvalidCallback?.();
      await new Promise((r) => setTimeout(r, 0));
    });

    await waitFor(() =>
      expect(getByTestId('state').props.children).toMatch(/^app\|inst-9\|/),
    );
    expect(getSession().instanceId).toBe('inst-9');
  });

  it('logout revokes the refresh token on the server', async () => {
    await renderCapture();
    await act(async () => {
      await auth!.login(loginResponse(['inst-1'], 'inst-1'));
    });
    await act(async () => {
      await auth!.logout();
    });
    expect(api.logout).toHaveBeenCalledTimes(1);
    expect(getSession().refreshToken).toBeNull();
  });
});
