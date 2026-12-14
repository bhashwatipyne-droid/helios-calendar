import ClosedNotice from '@/components/ClosedNotice';
import LoginArt from '@/components/LoginArt';
import LoginForm from '@/components/LoginForm';
import { mfdLoginClosed } from '@/lib/hours';

export const dynamic = 'force-dynamic'; // the open/closed state depends on the time

export default function LoginPage() {
  return (
    <main className="lp">
      <LoginArt />
      <div className="lp-side">{mfdLoginClosed() ? <ClosedNotice /> : <LoginForm />}</div>
    </main>
  );
}
