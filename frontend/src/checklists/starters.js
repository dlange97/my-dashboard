// Ready-made lists offered on the start screen: texts live in the i18n catalogs, nothing is saved until the user does.
const ENTRIES = [
  ["packing", 8],
  ["leaving", 7],
  ["cleaning", 8],
  ["car", 7],
  ["guests", 6],
];

export const STARTERS = ENTRIES.map(([id, count]) => ({ id, count }));

export const starterTitle = (t, id) => t(`checklists.starters.${id}.title`);

export const starterItems = (t, { id, count }) => Array.from({ length: count }, (_, i) => t(`checklists.starters.${id}.${i + 1}`));
