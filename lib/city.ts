/** One spelling per city for the admin panel and download folders. Stored data is not changed. */
const SAME: Record<string, string[]> = {
  Ahmedabad: ['Ahmadabad', 'Ahmadabad City'],
  Ahmednagar: ['Ahemednager', 'Ahmadnagar'],
  Ambala: ['Ambala City'],
  Bangalore: ['Bengaluru', 'Bangaluru', 'Bengaluru Urban', 'Bangalore Urban', 'Bangalore North'],
  Bardhaman: ['Barddhaman', 'Bardwan', 'Burdwan', 'Purba Bardhaman'],
  Bathinda: ['Bhatinda'],
  Belgaum: ['Belagavi'],
  Chakradharpur: ['Chakradhar'],
  Coimbatore: ['Coimbatore North'],
  Davangere: ['Davanagere'],
  Delhi: ['New Delhi', 'South Delhi', 'West Delhi', 'South West Delhi'],
  Dombivli: ['Dombivli E'],
  'East Singhbhum': ['Purbi Singhbhum'],
  Gandhinagar: ['Gandhi Nagar'],
  'Gautam Buddha Nagar': ['Gautam Buddh Nagar'],
  Gurgaon: ['Gurugram', 'Gurugaon'],
  Jadugora: ['Jadugoda'],
  Jalandhar: ['Jalandhar - I', 'Jalandhar Cantt'],
  Kanchipuram: ['Kancheepuram'],
  Kanpur: ['Kanpur Nagar'],
  Kolkata: ['Kolkatta'],
  Kozhikode: ['Calicut'],
  Mehsana: ['Mahesana'],
  Mohali: ['Sas Nagar', 'Sas Nagar Mohali'],
  Mumbai: ['Mumbai Suburban', 'Borivali East', 'Dahisar-East - Mumbai'],
  Mysore: ['Mysuru'],
  Nashik: ['Nasik', 'Nagar Water Tank- Nashik'],
  Nawanshahr: ['Nawanshahar'],
  Prayagraj: ['Allahabad'],
  Pune: ['Dist.Pune'],
  Rangareddy: ['Rangareddi', 'K.V. Rangareddy'],
  Sabarkantha: ['Sabar Kantha'],
  Surat: ['Surat City'],
  Surendranagar: ['Surendra Nagar'],
  Thane: ['Thane -West', 'Dist.Thane'],
  Thiruvananthapuram: ['Trivandrum'],
  Tiruchirappalli: ['Trichy'],
  Virar: ['Virar West', 'Virar Palghar'],
  Visakhapatnam: ['Visakhapatnam Urban'],
};
const ALIAS = new Map(Object.entries(SAME).flatMap(([to, from]) => [to, ...from].map((n) => [n.toLowerCase(), to] as const)));
/** Entries saved without a city, placed by pincode. */
const BY_PIN: Record<string, string> = { '577006': 'Davangere', '201303': 'Noida' };

export function cityName(city: string, pincode = ''): string {
  const c = city.trim();
  if (!c || c.toLowerCase() === 'unknown') return BY_PIN[pincode] ?? '';
  // Two different cities share this name: Bihar (824) and Maharashtra (431).
  if (c === 'Aurangabad' || c === 'Chhatrapati Sambhajinagar') return pincode.startsWith('824') ? 'Aurangabad (Bihar)' : 'Aurangabad';
  return ALIAS.get(c.toLowerCase()) ?? c;
}
