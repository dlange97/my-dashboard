// Names of people on checklist screens. `participants[].displayName` is nullable (OpenAPI ChecklistParticipantView):
// a user without first/last name, or one the server does not know. Plain text only (C30).

/**
 * @param {{ userId?: string, displayName?: string|null } | null | undefined} participant
 * @param {{ t: Function, users?: { id: string, email?: string|null }[] }} options `users`: known accounts (share picker)
 */
export function participantName(participant, { t, users = [] }) {
  const name = typeof participant?.displayName === "string" ? participant.displayName.trim() : "";
  if (name) return name;
  const email = users.find((u) => u?.id === participant?.userId)?.email;
  if (typeof email === "string" && email.trim()) return email.trim();
  return t("checklists.unknownUser", "Unknown user");
}
