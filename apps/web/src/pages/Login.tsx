import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Banner, Btn, Card } from '../components/ui';

export function NotAuthorised() {
  return (
    <div className="min-h-screen flex flex-col">
      <Banner />
      <div className="flex-1 grid place-items-center p-6">
        <div className="max-w-md">
        <img src="/logo.png" alt="REA Hybrid Simulator logo" className="h-24 w-24 object-contain mx-auto mb-4" />
        <Card title="Not authorised" className="w-full">
          <p className="text-sm">Access to this platform is by invitation only. If you believe you should have access, contact the REA Planning and Technology department.</p>
          <p className="mt-3"><a className="underline text-teal-700 dark:text-teal-400" href="/">Back to sign in</a></p>
        </Card>
        </div>
      </div>
    </div>
  );
}

export default function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState(import.meta.env.DEV ? 'chigorarufaro@gmail.com' : '');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [demo, setDemo] = useState(false);
  const [fails, setFails] = useState(0);
  useEffect(() => { api<{ demoMode: boolean }>('/auth/config').then((c) => setDemo(c.demoMode)).catch(() => undefined); }, []);

  const request = async () => {
    setErr('');
    try { const r = await api<{ message: string }>('/auth/request-code', { method: 'POST', body: { email } }); setMsg(r.message); setStep('code'); }
    catch (e) { setErr((e as Error).message); }
  };
  const verify = async () => {
    setErr('');
    try { await api('/auth/verify-code', { method: 'POST', body: { email, code } }); onDone(); }
    catch (e) { const n = fails + 1; setFails(n); setErr((e as Error).message); if (n >= 5) window.location.assign('/not-authorised'); }
  };
  const demoLogin = async () => {
    setErr('');
    try { await api('/auth/demo-login', { method: 'POST', body: { email } }); onDone(); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Banner />
      <div className="flex-1 grid place-items-center p-6">
        <div className="w-full max-w-md">
        <img src="/logo.png" alt="REA Hybrid Simulator logo" className="h-24 w-24 object-contain mx-auto mb-4" />
        <Card title="REA Solar–Wind Hybrid Simulator" className="w-full">
          <p className="muted text-sm mb-3">Invite-only platform. Enter your REA email address to receive a one-time sign-in code.</p>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (step === 'email') request(); else verify(); }}>
            <label className="flex flex-col text-sm gap-1">Email
              <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={step === 'code'} />
            </label>
            {step === 'code' && (
              <label className="flex flex-col text-sm gap-1">6-digit code
                <input inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
              </label>
            )}
            {msg && step === 'code' && <p className="text-sm muted">{msg}</p>}
            {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
            <div className="flex gap-2 flex-wrap">
              <Btn type="submit" kind="primary">{step === 'email' ? 'Send code' : 'Sign in'}</Btn>
              {step === 'code' && <Btn onClick={() => { setStep('email'); setCode(''); setMsg(''); }}>Use a different email</Btn>}
              {demo && <Btn onClick={demoLogin} title="Localhost only, DEMO_MODE=true">Demo sign-in (localhost)</Btn>}
            </div>
          </form>
        </Card>
        </div>
      </div>
    </div>
  );
}