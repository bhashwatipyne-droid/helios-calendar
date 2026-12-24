/** Calendars saved before this moment have the old artwork (no bleed, no crop marks); anything saved after it is on the new design. */
export const NEW_DESIGN_AT = Date.parse('2026-12-24T09:30:00Z');
export const isNewDesign = (updated: string) => Date.parse(updated) >= NEW_DESIGN_AT;
