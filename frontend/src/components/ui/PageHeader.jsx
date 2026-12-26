import React, { forwardRef } from "react";
import { Link } from "react-router-dom";
import "./PageHeader.css";

/**
 * Page header with the ONLY <h1> of the page (tabIndex=-1: the shell moves
 * focus here after navigation). Optional description, back link and actions.
 */
const PageHeader = forwardRef(function PageHeader(
  { title, description, actions, back, children },
  ref,
) {
  return (
    <header className="page-header">
      {back && (
        <Link className="page-header__back" to={back.to}>
          <span aria-hidden="true">←</span> {back.label}
        </Link>
      )}
      <div className="page-header__row">
        <div className="page-header__text">
          <h1 className="page-header__title" tabIndex={-1} ref={ref} data-page-title>
            {title}
          </h1>
          {description && <p className="page-header__description">{description}</p>}
        </div>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
      {children}
    </header>
  );
});

export default PageHeader;
