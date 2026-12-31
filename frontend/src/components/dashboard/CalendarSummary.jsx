import React, { Suspense } from "react";
import { asList } from "../../api/lists";
import { useEventsQuery } from "../../api/queries";
import { lazyChunk } from "../../app/lazyChunk";
import { useTranslation } from "../../context/TranslationContext";
import { useAuth } from "../../context/AuthContext";
import { CalendarSkeleton } from "../ui";
import ChunkBoundary from "../pwa/ChunkBoundary";
import DashboardTile from "./DashboardTile";
import { EventIcon } from "../icons/FeatureIcons";

// The calendar library is the largest part of the start page: the other tiles do not wait for it.
const EventCalendar = lazyChunk(() => import("../events/EventCalendar"));

export default function CalendarSummary({ frame }) {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const canManageEvents = hasPermission("events.manage");
  const query = useEventsQuery();

  return (
    <DashboardTile
      frame={{ ...frame, errorTitle: t("dashboard.tile.calendar.error", "Couldn't load the calendar.") }}
      title={t("dashboard.calendarTitle", "Calendar")}
      icon={<EventIcon size={18} />}
      link={{ to: "/events/calendar", label: t("dashboard.openCalendar", "Open calendar") }}
      query={query}
      loading={<CalendarSkeleton />}
      className="dash-tile--calendar"
    >
      {(events) => (
        <ChunkBoundary compact>
          <Suspense fallback={<CalendarSkeleton />}>
            <EventCalendar
              events={asList(events)}
              canManageEvents={canManageEvents}
              compact
              className="calendar-summary-calendar"
            />
          </Suspense>
        </ChunkBoundary>
      )}
    </DashboardTile>
  );
}
