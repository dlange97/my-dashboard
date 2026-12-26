// The scope of what the app shows: signed-in user and active instance (L0M-01 / L0M-02). Anything that lives
// above the navigator and survives a change of this scope must drop its state when it changes.
import { useEffect, useRef } from 'react';
import { useSnackbar } from '../components/ui/Snackbar';
import { useAuth } from './AuthContext';

export function useSessionScope(): string {
  const { isAuthenticated, user } = useAuth();
  return isAuthenticated ? `${user?.id ?? ''}|${user?.instanceId ?? ''}` : '';
}

/**
 * A snackbar of the previous session (e.g. "Moved <note title> to the trash" with Undo) must not stay on the
 * screen after sign-out, another sign-in or an instance change.
 */
export function SnackbarSessionReset(): null {
  const scope = useSessionScope();
  const { hide } = useSnackbar();
  const previous = useRef(scope);
  useEffect(() => {
    if (previous.current === scope) return;
    previous.current = scope;
    hide();
  }, [scope, hide]);
  return null;
}
