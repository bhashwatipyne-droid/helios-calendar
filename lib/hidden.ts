/**
 * Entries kept out of the admin pages, so they can't be browsed or downloaded there. The files and
 * database rows stay. Hiding is by id, so a re-saved calendar stays hidden until its id is removed here.
 */
const HIDDEN = new Set([
  'ARN-18523', 'ARN-135009', 'ARN-181278', 'ARN-184140', 'ARN-322929',
  'EMP-abc_at_helioscapital.in', 'EMP-aaa_at_helioscapital.in', 'EMP-uhn_at_helioscapital.in',
  // Test or wrong uploads, pending the client's confirmation
  'ARN-132324', 'ARN-52475',
  'EMP-sushmita_gottupulla_at_helioscapital.in', 'EMP-sosthab_laik_at_helioscapital.in', 'EMP-sosthab.laik_at_helioscapital.in',
  // A graphic or text instead of a photo
  'ARN-87690', 'ARN-92847', 'ARN-296419', 'ARN-158345', 'ARN-67682',
  'ARN-253274', 'ARN-167863', 'ARN-328006', 'ARN-315480', 'ARN-9539',
]);

export const isHidden = (id: string) => HIDDEN.has(id.replace(/^ARN-0+/, 'ARN-'));
