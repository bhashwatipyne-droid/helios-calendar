/** Shown instead of the ARN login once the form has closed (like a closed Google Form). */
export default function ClosedNotice({ employee = false }: { employee?: boolean }) {
  return (
    <div className="lp-card" role="alert">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="lp-logo" src="/logo.png" alt="Helios Mutual Fund — Har term ke liye" />
      <h1 className="lp-title">This form is now closed</h1>
      <p style={{ margin: '0 0 12px', lineHeight: 1.5 }}>
        The Helios 2027 personalised calendar form is no longer accepting responses.
      </p>
      <p style={{ margin: 0, fontSize: 14, opacity: 0.75, lineHeight: 1.5 }}>
        {employee ? 'If you think this is a mistake, please contact the project team.' : 'If you think this is a mistake, please contact your Helios relationship manager.'}
      </p>
    </div>
  );
}
