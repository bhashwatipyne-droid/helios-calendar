import LoginArt from '@/components/LoginArt';
import ClosedNotice from '@/components/ClosedNotice';
import LoginForm from '@/components/LoginForm';
import { employeeLoginClosed } from '@/lib/hours';

export const metadata = { title: 'Helios calendar — employees', robots: { index: false } };

export const dynamic = 'force-dynamic'; // the open/closed state depends on the time

export default function EmployeeLoginPage() {
  return (
    <main className="lp">
      <LoginArt />
      <div className="lp-side">
        {employeeLoginClosed() ? <ClosedNotice employee /> : <LoginForm kind="employee" />}
      </div>
    </main>
  );
}
