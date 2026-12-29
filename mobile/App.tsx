import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { AuthProvider } from './src/context/AuthContext';
import { TranslationProvider } from './src/context/TranslationContext';
import { InboxProvider } from './src/context/InboxContext';
import RootNavigator from './src/navigation/RootNavigator';
import { SnackbarProvider } from './src/components/ui/Snackbar';
import { ChecklistsProvider } from './src/checklists/ChecklistsContext';
import { AccessLostModal } from './src/checklists/ui/Dialogs';
import { SnackbarSessionReset } from './src/context/sessionScope';
import LiveUpdates from './src/live/LiveUpdates';

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AuthProvider>
          <LiveUpdates />
          <TranslationProvider>
            <InboxProvider>
              <ChecklistsProvider>
                <SnackbarProvider>
                  <NavigationContainer>
                    <RootNavigator />
                    <StatusBar style="auto" />
                  </NavigationContainer>
                  <AccessLostModal />
                  <SnackbarSessionReset />
                </SnackbarProvider>
              </ChecklistsProvider>
            </InboxProvider>
          </TranslationProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
