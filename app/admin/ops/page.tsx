import type { Metadata } from 'next';
import OpsClient from '../OpsClient';

export const metadata: Metadata = { title: 'Helios calendars — admin (all tools)', robots: { index: false, follow: false } };

export default function OpsPage() {
  return <OpsClient />;
}
