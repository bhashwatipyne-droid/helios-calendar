import type { Metadata } from 'next';
import RebuildClient from './RebuildClient';

export const metadata: Metadata = { title: 'Helios calendars — rebuild on the new design', robots: { index: false, follow: false } };

export default function RebuildPage() {
  return <RebuildClient />;
}
