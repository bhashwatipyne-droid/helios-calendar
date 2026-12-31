/**
 * Entries kept out of the admin pages, so they can't be browsed or downloaded there. The files and
 * database rows stay. Hiding is by id, so a re-saved calendar stays hidden until its id is removed here.
 */
// Test logins and a removed duplicate upload: hidden everywhere.
const HIDDEN = new Set([
  'EMP-abc_at_helioscapital.in', 'EMP-aaa_at_helioscapital.in', 'EMP-uhn_at_helioscapital.in',
  // Second upload by the same person: the client wants only sosthab_laik printed
  'EMP-sosthab.laik_at_helioscapital.in',
]);

// Held back for a discrepancy, then released on 31 Dec: listed only in the Unhidden (Lot 2) tab.
const LOT2 = new Set(['ARN-135009', 'ARN-181278', 'ARN-184140', 'ARN-322929']);

// Held back earlier, then cleared by the client for printing: listed only in the Unhidden tab.
const CLEARED = new Set([
  'EMP-sushmita_gottupulla_at_helioscapital.in', 'EMP-sosthab_laik_at_helioscapital.in',
  'ARN-87690', 'ARN-92847', 'ARN-296419', 'ARN-158345', 'ARN-67682',
  'ARN-253274', 'ARN-167863', 'ARN-328006', 'ARN-315480', 'ARN-9539',
  // Remade with the right photo on 31 Dec
  'ARN-18523', 'ARN-132324', 'ARN-52475',
]);

const norm = (id: string) => id.replace(/^ARN-0+/, 'ARN-');
export const isHidden = (id: string) => HIDDEN.has(norm(id));
export const isLot2 = (id: string) => LOT2.has(norm(id));
export const isCleared = (id: string) => CLEARED.has(norm(id));
