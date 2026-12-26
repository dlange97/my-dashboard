import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { SESSION_NOTICE_INSTANCE_ACCESS, useAuth } from "../context/AuthContext";
import { useToast } from "../components/ui/Toast";
import { useTranslation } from "../context/TranslationContext";
import api from "../api/api";
import AuthLayout from "../components/auth/AuthLayout";
import Button from "../components/ui/Button";
import { Badge, ListSkeleton } from "../components/ui/Display";
import { EmptyState, ErrorState } from "../components/ui/Feedback";

const INSTANCE_KEY = "dashboard_instance_id";

function lastUsedInstanceId() {
  try {
    return localStorage.getItem(INSTANCE_KEY);
  } catch {
    return null;
  }
}

/** `/select-instance`: choose a space after sign-in (recent one first). */
export default function InstancePickerPage() {
  const { user, selectInstance, logout, sessionNotice, clearSessionNotice } = useAuth();
  const toast = useToast();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, error: null, instances: [] });
  const [attempt, setAttempt] = useState(0);

  // K4: sent here because the previous instance is no longer accessible.
  useEffect(() => {
    if (sessionNotice !== SESSION_NOTICE_INSTANCE_ACCESS) return;
    toast.warning(t("auth.instance.accessLost", "You no longer have access to that instance. Choose another one."));
    clearSessionNotice();
  }, [sessionNotice, clearSessionNotice, toast, t]);

  useEffect(() => {
    let active = true;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    api
      .getMyInstances()
      .then((data) => {
        if (!active) return;
        const list = Array.isArray(data) ? data : [];
        const recent = lastUsedInstanceId();
        list.sort((a, b) => (a.id === recent ? -1 : b.id === recent ? 1 : 0));
        setState({ loading: false, error: null, instances: list });
      })
      .catch((error) => active && setState({ loading: false, error, instances: [] }));
    return () => {
      active = false;
    };
  }, [attempt]);

  function handleSelect(instance) {
    selectInstance(instance.id);
    navigate("/", { replace: true });
  }

  const signOut = (
    <Button variant="secondary" onClick={logout}>
      {t("shell.user.signOut", "Sign out")}
    </Button>
  );
  const footer = user?.email ? (
    <p>{t("auth.instance.signedInAs", "Signed in as {email}", { email: user.email })}</p>
  ) : null;

  if (state.loading) {
    return (
      <AuthLayout title={t("auth.instance.title", "Choose an instance")}>
        <ListSkeleton rows={3} label={t("auth.instance.loading", "Loading instances")} />
      </AuthLayout>
    );
  }

  if (state.error) {
    return (
      <AuthLayout title={t("auth.instance.title", "Choose an instance")} footer={footer}>
        <ErrorState
          error={state.error}
          variant="compact"
          as="h2"
          onRetry={() => setAttempt((n) => n + 1)}
          action={signOut}
        />
      </AuthLayout>
    );
  }

  if (state.instances.length === 0) {
    return (
      <AuthLayout footer={footer}>
        <EmptyState
          as="h1"
          title={t("auth.instance.empty.title", "No instance assigned")}
          body={t(
            "auth.instance.empty.body",
            "Your account is not assigned to any space yet. Contact an administrator.",
          )}
          action={signOut}
        />
      </AuthLayout>
    );
  }

  const recent = lastUsedInstanceId();
  return (
    <AuthLayout
      title={t("auth.instance.title", "Choose an instance")}
      subtitle={t("auth.instance.subtitle", "You have access to several spaces.")}
      footer={
        <>
          {footer}
          <Button variant="ghost" size="sm" onClick={logout}>
            {t("shell.user.signOut", "Sign out")}
          </Button>
        </>
      }
    >
      <ul className="instance-cards">
        {state.instances.map((instance) => (
          <li key={instance.id}>
            <button type="button" className="instance-card" onClick={() => handleSelect(instance)}>
              <span className="instance-card__text">
                <span className="instance-card__name">{instance.name}</span>
                {instance.subdomain && (
                  <span className="instance-card__host">{instance.subdomain}.mydashboard.com</span>
                )}
              </span>
              {instance.id === recent && (
                <Badge variant="primary">{t("auth.instance.recent", "Recent")}</Badge>
              )}
              <span aria-hidden="true">›</span>
            </button>
          </li>
        ))}
      </ul>
    </AuthLayout>
  );
}
