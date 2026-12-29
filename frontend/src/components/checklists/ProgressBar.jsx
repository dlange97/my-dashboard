import React from "react";

/** Decorative: the numbers next to it carry the information. */
export default function ProgressBar({ done, total }) {
  return <progress className="checklists-bar-progress" max={Math.max(1, total)} value={done} aria-hidden="true" />;
}
