import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import "./auth-layout.css";

/** PL/EN switch usable before sign-in (bundled fallbacks, UX step 2). */
export function LanguageSwitch() {
  const { t, locale, changeLocale } = useTranslation();
  return (
    <div className="auth-lang" role="group" aria-label={t("shell.languageSwitch", "Change language")}>
      {[
        ["pl", "PL", "Polski"],
        ["en", "EN", "English"],
      ].map(([code, short, name]) => (
        <button
          key={code}
          type="button"
          lang={code}
          className="auth-lang__option"
          aria-pressed={locale === code}
          aria-label={name}
          onClick={() => changeLocale(code)}
        >
          {short}
        </button>
      ))}
    </div>
  );
}

/**
 * Layout for public screens (login, request access, instance picker,
 * set password, checkout): calm background, surface card, logo above it and
 * a language switch in the top-right corner.
 */
export default function AuthLayout({ title, subtitle, wide = false, children, footer }) {
  return (
    <div className="auth-layout">
      <LanguageSwitch />
      <main id="main" className="auth-layout__main">
        <div className="auth-layout__brand">
          <img src="/icon.png" alt="" width="40" height="40" />
          <span>MyDashboard</span>
        </div>
        <section className={`auth-layout__card${wide ? " auth-layout__card--wide" : ""}`}>
          {title && <h1 className="auth-layout__title">{title}</h1>}
          {subtitle && <p className="auth-layout__subtitle">{subtitle}</p>}
          {children}
        </section>
        {footer && <div className="auth-layout__footer">{footer}</div>}
      </main>
    </div>
  );
}
