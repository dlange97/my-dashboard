import React from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "../../context/TranslationContext";
import IconButton from "../ui/IconButton";
import InstanceSwitcher from "./InstanceSwitcher";

/**
 * Sidebar content (also used inside the mobile navigation drawer):
 * instance switcher, navigation groups (empty groups hidden), collapse toggle.
 */
export default function Sidebar({
  modules,
  has,
  instances,
  currentInstanceId,
  onSelectInstance,
  collapsed = false,
  onToggleCollapsed,
  onNavigate,
}) {
  const { t } = useTranslation();
  const groups = [
    { id: "main", label: t("shell.nav.groupMain", "Main") },
    { id: "admin", label: t("shell.nav.groupAdmin", "Administration") },
  ];

  return (
    <div className={`sidebar${collapsed ? " sidebar--collapsed" : ""}`}>
      <div className="sidebar__brand">
        <img src="/icon.png" alt="" className="sidebar__logo" />
        {!collapsed && <span className="sidebar__brand-name">MyDashboard</span>}
      </div>
      <InstanceSwitcher
        instances={instances}
        currentId={currentInstanceId}
        onSelect={onSelectInstance}
        collapsed={collapsed}
      />
      <nav aria-label={t("shell.nav.label", "Main navigation")} className="sidebar__nav">
        {groups.map((group) => {
          const items = modules.filter((module) => module.group === group.id);
          if (items.length === 0) return null;
          const headingId = `nav-group-${group.id}`;
          return (
            <div key={group.id} className="sidebar__group">
              {group.id !== "main" && (
                <h2 id={headingId} className={collapsed ? "visually-hidden" : "sidebar__group-label"}>
                  {group.label}
                </h2>
              )}
              <ul aria-labelledby={group.id !== "main" ? headingId : undefined} className="sidebar__list">
                {items.map(({ id, to, end, titleKey, fallback, icon: Icon }) => {
                  const label = t(titleKey, fallback);
                  return (
                    <li key={id}>
                      <NavLink
                        to={to(has)}
                        end={Boolean(end)}
                        className="sidebar__link"
                        title={collapsed ? label : undefined}
                        aria-label={collapsed ? label : undefined}
                        onClick={onNavigate}
                      >
                        <span className="sidebar__icon" aria-hidden="true">
                          <Icon size={20} />
                        </span>
                        {!collapsed && <span className="sidebar__label">{label}</span>}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      {onToggleCollapsed && (
        <div className="sidebar__footer">
          <IconButton
            icon={collapsed ? "forward" : "back"}
            label={collapsed ? t("shell.nav.expand", "Expand menu") : t("shell.nav.collapse", "Collapse menu")}
            variant="ghost"
            className="sidebar__collapse"
            aria-expanded={!collapsed}
            onClick={onToggleCollapsed}
          />
        </div>
      )}
    </div>
  );
}
