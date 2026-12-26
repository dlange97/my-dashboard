import React from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "../../context/TranslationContext";
import { Dialog } from "../ui";
import EventLocationMap from "./EventLocationMap";
import { useFullMapHref } from "./fullMapLink";

/** Quick location preview; with map.view it links to the full-page map focused on the event (F8). */
export default function MapModal({ location, title, eventId, onClose }) {
  const { t } = useTranslation();
  const fullMap = useFullMapHref(eventId == null ? null : { id: eventId, location });
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={title || t("events.previewLocation", "Location")}
      description={location?.display_name}
      footer={
        fullMap ? (
          <Link className="btn btn--secondary btn--md" to={fullMap}>
            {t("events.openFullMapPage", "Open full map")}
          </Link>
        ) : null
      }
    >
      <div className="map-modal__map">
        <EventLocationMap location={location} title={title} height="100%" />
      </div>
    </Dialog>
  );
}
