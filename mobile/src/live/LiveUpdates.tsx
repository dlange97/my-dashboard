import { useLiveUpdates } from "./useLiveUpdates";

/** Renders nothing; mounts the live updates for the signed-in user. */
export default function LiveUpdates(): null {
  useLiveUpdates();
  return null;
}
