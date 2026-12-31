/**
 * Shared helpers for rendering components in tests.
 * Wraps the component with all required providers.
 */
import React, { type ReactElement } from 'react';
import { act, render, type RenderOptions } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import { AuthProvider } from '../context/AuthContext';
import { TranslationProvider } from '../context/TranslationContext';
import { InboxProvider } from '../context/InboxContext';
import { SnackbarProvider } from '../components/ui/Snackbar';

function AllProviders({ children }: { children: React.ReactNode }) {
  return (
    <NavigationContainer>
      <AuthProvider>
        <TranslationProvider>
          <InboxProvider>
            <SnackbarProvider>{children}</SnackbarProvider>
          </InboxProvider>
        </TranslationProvider>
      </AuthProvider>
    </NavigationContainer>
  );
}

/**
 * Renders inside all providers and waits until their async bootstrap
 * (SecureStore/AsyncStorage hydration in AuthProvider, translations) settles
 * inside act(), so no state update happens outside act after the test.
 */
export async function renderWithProviders(ui: ReactElement, options?: RenderOptions) {
  const utils = await render(ui, { wrapper: AllProviders, ...options });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return utils;
}

/** Minimal User fixture */
export const mockUser = {
  id: 'user-1',
  email: 'admin.test@micro.com',
  firstName: 'Admin',
  lastName: 'Test',
  roles: ['ROLE_ADMIN'],
  status: 'active',
  language: 'en',
  dashboardLayout: null,
  permissions: [
    'dashboard.view',
    'todos.view',
    'shopping.view',
    'events.view',
    'map.view',
    'users.view',
    'settings.view',
  ],
  instanceId: 'instance-1',
};

/** Build a minimal JWT with given payload (not cryptographically valid but decodable) */
export function buildFakeJwt(payload: Record<string, unknown> = {}): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = btoa(JSON.stringify({ sub: 'user-1', exp: 9999999999, ...payload }));
  return `${header}.${body}.fakesig`;
}
