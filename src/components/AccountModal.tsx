import React, { useEffect, useState } from 'react';
import { X, Eye, EyeOff, Loader2 } from 'lucide-react';
import { SingleMatchCodexFolio } from './SingleMatchCodexFolio';
import {
  type AccountState,
  USERNAME_RULE,
  friendlyError,
  usernameAvailable,
  signUp,
  signIn,
  signOut,
  sendPasswordReset,
  setNewPassword,
  updateProfile,
  deleteAccount,
  signInWithProvider,
  isStandInUsername,
  fetchEnabledProviders,
  type SocialProvider,
} from '../services/account';

// The two marks as their owners ask them to be shown on sign-in buttons
const GoogleMark = () => (
  <svg viewBox="0 0 48 48" className="w-5 h-5" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);
const FacebookMark = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
    <path fill="#1877F2" d="M24 12.07C24 5.41 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.04V9.41c0-3.02 1.8-4.7 4.54-4.7 1.31 0 2.68.24 2.68.24v2.97h-1.5c-1.5 0-1.96.93-1.96 1.89v2.26h3.32l-.53 3.5h-2.8V24C19.62 23.1 24 18.1 24 12.07z" />
    <path fill="#fff" d="M16.67 15.56l.53-3.49h-3.32V9.81c0-.96.46-1.89 1.96-1.89h1.5V4.95s-1.37-.24-2.68-.24c-2.73 0-4.54 1.68-4.54 4.7v2.66H7.08v3.49h3.04V24a12.1 12.1 0 003.76 0v-8.44h2.8z" />
  </svg>
);

type View = 'signin' | 'signup' | 'forgot' | 'sent' | 'reset' | 'profile' | 'delete';

interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  account: AccountState;
  initialView?: 'signin' | 'signup';
  suggestedName?: string;
}

const inputCls =
  'w-full h-11 px-3 rounded-lg bg-[#fbf6ec] border border-[#7d481b]/40 text-[#1f0d04] font-cormorant text-lg ' +
  'placeholder:italic placeholder:text-[#7d481b]/55 outline-none focus:border-[#821e25] focus:ring-2 focus:ring-[#821e25]/20';
const labelCls = 'block mb-1 font-cinzel text-[10px] font-bold tracking-[0.18em] uppercase text-[#5e310e]';
const primaryCls =
  'w-full h-11 rounded-lg bg-[#821e25] text-[#fff6e3] border border-[#d4af37]/70 font-cinzel font-bold text-xs tracking-[0.22em] uppercase ' +
  'shadow-[0_2px_8px_rgba(130,30,37,0.3)] hover:brightness-110 active:scale-[.98] disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer';
const linkCls = 'font-cormorant italic text-base text-[#821e25] hover:underline cursor-pointer';

export const AccountModal: React.FC<AccountModalProps> = ({ isOpen, onClose, account, initialView = 'signin', suggestedName }) => {
  const signedIn = !!account.session;
  const [view, setView] = useState<View>(initialView);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [nameFree, setNameFree] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sentWhat, setSentWhat] = useState<'confirm' | 'reset'>('confirm');
  const [deleteWord, setDeleteWord] = useState('');
  const [providers, setProviders] = useState<SocialProvider[]>([]);

  // Each time the book opens, start at the right page
  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setNotice('');
    setPassword('');
    setShowPw(false);
    setDeleteWord('');
    if (account.returnError && !signedIn) setError(account.returnError);
    fetchEnabledProviders().then(setProviders);
    if (account.recovering) setView('reset');
    else if (signedIn) setView('profile');
    else setView(initialView);
    if (!signedIn && suggestedName && suggestedName !== 'Grandmaster') {
      setDisplayName((d) => d || suggestedName.slice(0, 30));
      setUsername((u) => u || suggestedName.replace(/[^A-Za-z0-9_]/g, '').slice(0, 20));
    }
  }, [isOpen]);   // eslint-disable-line react-hooks/exhaustive-deps

  // A sign-in from elsewhere (e.g. the confirmation link in another tab) turns the page to the profile
  useEffect(() => {
    if (isOpen && signedIn && (view === 'signin' || view === 'signup' || view === 'sent')) setView('profile');
  }, [signedIn]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (account.profile && view === 'profile') {
      setUsername(account.profile.username);
      setDisplayName(account.profile.display_name);
    }
  }, [account.profile, view]);

  // Ask, a moment after typing stops, whether the username is free
  useEffect(() => {
    if (view !== 'signup' && view !== 'profile') return;
    setNameFree(null);
    if (!USERNAME_RULE.test(username)) return;
    if (view === 'profile' && account.profile && username.toLowerCase() === account.profile.username.toLowerCase()) return;
    let live = true;
    const t = setTimeout(() => {
      usernameAvailable(username).then((ok) => live && setNameFree(ok)).catch(() => {});
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [username, view]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const go = (v: View) => { setError(''); setNotice(''); setView(v); };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try { await fn(); } catch (e) { setError(friendlyError(e)); } finally { setBusy(false); }
  };

  const onSignIn = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => { await signIn(email.trim(), password); onClose(); });
  };

  const onSignUp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!USERNAME_RULE.test(username)) { setError('Usernames use 3–20 letters, numbers or _.'); return; }
    if (nameFree === false) { setError('That username is already taken.'); return; }
    if (password.length < 8) { setError('Choose a password of at least 8 characters.'); return; }
    run(async () => {
      if (!(await usernameAvailable(username))) throw new Error('duplicate key');
      const openNow = await signUp(email.trim(), password, username, displayName.trim() || username);
      if (openNow) onClose();
      else { setSentWhat('confirm'); setView('sent'); }
    });
  };

  const onSocial = (provider: SocialProvider) => run(() => signInWithProvider(provider));

  const onForgot = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => { await sendPasswordReset(email.trim()); setSentWhat('reset'); setView('sent'); });
  };

  const onReset = (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) { setError('Choose a password of at least 8 characters.'); return; }
    run(async () => {
      await setNewPassword(password);
      account.clearRecovering();
      setPassword('');
      setView('profile');
      setNotice('Your new password is set.');
    });
  };

  const onSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const p = account.profile;
    if (!p) return;
    if (!USERNAME_RULE.test(username)) { setError('Usernames use 3–20 letters, numbers or _.'); return; }
    const shown = displayName.trim();
    if (!shown) { setError('Your name cannot be empty.'); return; }
    const fields: { username?: string; display_name?: string } = {};
    if (username !== p.username) fields.username = username;
    if (shown !== p.display_name) fields.display_name = shown;
    if (!Object.keys(fields).length) { setNotice('Nothing has changed.'); return; }
    run(async () => {
      await updateProfile(p.id, fields);
      await account.refreshProfile();
      setNotice('Saved.');
    });
  };

  const onDelete = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => { await deleteAccount(); onClose(); });
  };

  const nameHint =
    username && !USERNAME_RULE.test(username) ? { ok: false, text: '3–20 letters, numbers or _' }
    : nameFree === true ? { ok: true, text: 'Available' }
    : nameFree === false ? { ok: false, text: 'Already taken' }
    : null;

  const title: Record<View, string> = {
    signin: 'Sign in',
    signup: 'Create your account',
    forgot: 'Forgot your password?',
    sent: 'Check your email',
    reset: 'Choose a new password',
    profile: 'Your account',
    delete: 'Delete your account',
  };

  const passwordField = (autoComplete: string, label = 'Password') => (
    <div>
      <label className={labelCls} htmlFor="acct-password">{label}</label>
      <div className="relative">
        <input
          id="acct-password"
          className={inputCls + ' pr-11'}
          type={showPw ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={autoComplete === 'new-password' ? 8 : undefined}
          placeholder={autoComplete === 'new-password' ? 'At least 8 characters' : ''}
          required
        />
        <button
          type="button"
          onClick={() => setShowPw((v) => !v)}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#7d481b] hover:text-[#821e25] cursor-pointer"
          aria-label={showPw ? 'Hide password' : 'Show password'}
        >
          {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );

  const emailField = (
    <div>
      <label className={labelCls} htmlFor="acct-email">Email</label>
      <input
        id="acct-email"
        className={inputCls}
        type="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
      />
    </div>
  );

  const usernameField = (
    <div>
      <label className={labelCls} htmlFor="acct-username">Username</label>
      <input
        id="acct-username"
        className={inputCls}
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={20}
        value={username}
        onChange={(e) => setUsername(e.target.value.replace(/\s/g, ''))}
        placeholder="e.g. rook_rider"
        required
      />
      <p className={`mt-1 h-4 font-cormorant italic text-sm ${nameHint?.ok ? 'text-[#2f5d2a]' : 'text-[#821e25]'}`}>
        {nameHint?.text || ''}
      </p>
    </div>
  );

  const displayNameField = (
    <div>
      <label className={labelCls} htmlFor="acct-display">Name shown to rivals</label>
      <input
        id="acct-display"
        className={inputCls}
        maxLength={30}
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        placeholder="Your name"
      />
    </div>
  );

  const submit = (label: string) => (
    <button type="submit" className={primaryCls} disabled={busy}>
      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
      {label}
    </button>
  );

  const p = account.profile;

  return (
    <div
      id="account-modal"
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center p-3 sm:p-5 overflow-y-auto bg-[#0b0603]/85 backdrop-blur-md animate-in fade-in duration-200"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-title"
    >
      <div className="relative z-10 w-full max-w-md my-auto" onClick={(e) => e.stopPropagation()}>
        <SingleMatchCodexFolio id="account-folio">
          <div className="w-full flex items-center justify-between pb-2 border-b border-[#7d481b]/30 text-[9px] sm:text-[10px] font-cinzel tracking-[0.24em] text-[#5e310e] uppercase font-bold">
            <span>Shatranj</span>
            <span className="flex items-center gap-1.5"><span>&#10022;</span><span>Ledger of Players</span><span>&#10022;</span></span>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[#7d481b] hover:text-[#821e25] rounded-full hover:bg-[#ede3d2] transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <h2 id="account-title" className="mt-4 mb-1 text-center font-cinzel font-bold text-xl sm:text-2xl text-[#1f0d04] tracking-wide">
            {title[view]}
          </h2>

          {(view === 'signin' || view === 'signup') && (
            <div className="flex items-center justify-center gap-2 mt-3 mb-4 p-1 bg-[#ede3d2]/80 rounded-xl border border-[#7d481b]/35">
              {(['signin', 'signup'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => go(v)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-cinzel tracking-wider uppercase transition-all cursor-pointer ${
                    view === v
                      ? 'bg-[#821e25] text-[#fff6e3] border border-[#d4af37]/70 font-bold'
                      : 'text-[#6b3a16] hover:text-[#1f0d04] font-semibold'
                  }`}
                >
                  {v === 'signin' ? 'Sign in' : 'Create account'}
                </button>
              ))}
            </div>
          )}

          {error && (
            <p role="alert" className="my-3 px-3 py-2 rounded-lg bg-[#821e25]/10 border border-[#821e25]/30 font-cormorant text-base text-[#821e25]">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="my-3 px-3 py-2 rounded-lg bg-[#2f5d2a]/10 border border-[#2f5d2a]/30 font-cormorant text-base text-[#2f5d2a]">
              {notice}
            </p>
          )}

          {(view === 'signin' || view === 'signup') && providers.length > 0 && (
            <div className="space-y-2 mb-3">
              {([
                ['google', 'Continue with Google', <GoogleMark key="g" />],
                ['facebook', 'Continue with Facebook', <FacebookMark key="f" />],
              ] as const).filter(([id]) => providers.includes(id)).map(([id, label, mark]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSocial(id)}
                  disabled={busy}
                  className="w-full h-11 rounded-lg bg-[#fbf6ec] border border-[#7d481b]/40 text-[#1f0d04] font-cinzel font-semibold text-xs tracking-[0.12em] flex items-center justify-center gap-3 hover:bg-white hover:border-[#7d481b]/70 active:scale-[.98] disabled:opacity-60 cursor-pointer"
                >
                  {mark}
                  {label}
                </button>
              ))}
              <div className="flex items-center gap-3 pt-1 font-cormorant italic text-sm text-[#5e310e]" aria-hidden="true">
                <span className="flex-1 h-px bg-[#7d481b]/30" />
                or with email
                <span className="flex-1 h-px bg-[#7d481b]/30" />
              </div>
            </div>
          )}

          {view === 'signin' && (
            <form onSubmit={onSignIn} className="space-y-3">
              {emailField}
              {passwordField('current-password')}
              <div className="text-right -mt-1">
                <button type="button" className={linkCls} onClick={() => go('forgot')}>Forgot password?</button>
              </div>
              {submit('Sign in')}
            </form>
          )}

          {view === 'signup' && (
            <form onSubmit={onSignUp} className="space-y-3">
              {usernameField}
              {displayNameField}
              {emailField}
              {passwordField('new-password')}
              {submit('Create account')}
              <p className="text-center font-cormorant italic text-sm text-[#5e310e]">
                We'll send you an email to confirm your address.
              </p>
            </form>
          )}

          {view === 'forgot' && (
            <form onSubmit={onForgot} className="space-y-3 mt-3">
              <p className="font-cormorant text-base text-[#3d1d07]">
                Enter your email and we'll send you a link to choose a new password.
              </p>
              {emailField}
              {submit('Send reset link')}
              <div className="text-center">
                <button type="button" className={linkCls} onClick={() => go('signin')}>Back to sign in</button>
              </div>
            </form>
          )}

          {view === 'sent' && (
            <div className="mt-3 space-y-4 text-center">
              <p className="font-cormorant text-lg text-[#3d1d07]">
                We sent a letter to <b>{email.trim()}</b>.
                <br />
                {sentWhat === 'confirm'
                  ? 'Open it and tap the link to confirm your account. You’ll come straight back here, signed in.'
                  : 'Open it and tap the link to choose a new password.'}
              </p>
              <p className="font-cormorant italic text-sm text-[#5e310e]">Nothing there? Check your spam folder.</p>
              <button type="button" className={linkCls} onClick={() => go('signin')}>Back to sign in</button>
            </div>
          )}

          {view === 'reset' && (
            <form onSubmit={onReset} className="space-y-3 mt-3">
              {passwordField('new-password', 'New password')}
              {submit('Save new password')}
            </form>
          )}

          {view === 'profile' && (
            p ? (
              <form onSubmit={onSaveProfile} className="space-y-3 mt-3">
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[
                    ['Rating', p.rating],
                    ['Games', p.games_played],
                    ['Wins', p.wins],
                  ].map(([k, v]) => (
                    <div key={k as string} className="py-2 rounded-lg bg-[#ede3d2]/80 border border-[#7d481b]/25">
                      <div className="font-cinzel font-bold text-lg text-[#1f0d04]">{v}</div>
                      <div className="font-cinzel text-[9px] tracking-[0.18em] uppercase text-[#5e310e]">{k}</div>
                    </div>
                  ))}
                </div>
                <p className="text-center font-cormorant italic text-sm text-[#5e310e]">
                  Ranked games arrive soon. Your rating starts at 1500.
                </p>
                {isStandInUsername(p.username) && (
                  <p className="px-3 py-2 rounded-lg bg-[#d4af37]/15 border border-[#d4af37]/50 font-cormorant text-base text-[#3d1d07]">
                    Welcome! Choose a username, the name rivals will find you by, then press Save.
                  </p>
                )}
                {usernameField}
                {displayNameField}
                <p className="font-cormorant text-sm text-[#5e310e] break-all">Signed in as {account.session?.user.email}</p>
                {submit('Save changes')}
                <div className="flex items-center justify-between pt-1">
                  <button type="button" className={linkCls} onClick={() => run(async () => { await signOut(); onClose(); })}>
                    Sign out
                  </button>
                  <button type="button" className="font-cormorant text-sm text-[#7d481b] hover:text-[#821e25] hover:underline cursor-pointer" onClick={() => go('delete')}>
                    Delete account
                  </button>
                </div>
              </form>
            ) : (
              <div className="mt-6 flex flex-col items-center gap-3 font-cormorant text-lg text-[#3d1d07]">
                <Loader2 className="w-5 h-5 animate-spin" />
                Opening your page…
              </div>
            )
          )}

          {view === 'delete' && (
            <form onSubmit={onDelete} className="space-y-3 mt-3">
              <p className="font-cormorant text-base text-[#3d1d07]">
                This removes your account, your profile and your rating for good. It cannot be undone.
              </p>
              <div>
                <label className={labelCls} htmlFor="acct-delete">Type DELETE to confirm</label>
                <input id="acct-delete" className={inputCls} value={deleteWord} onChange={(e) => setDeleteWord(e.target.value)} autoComplete="off" />
              </div>
              <button type="submit" className={primaryCls} disabled={busy || deleteWord !== 'DELETE'}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Delete my account
              </button>
              <div className="text-center">
                <button type="button" className={linkCls} onClick={() => go('profile')}>Keep my account</button>
              </div>
            </form>
          )}

          {(view === 'signin' || view === 'signup') && (
            <p className="mt-4 text-center font-cormorant italic text-sm text-[#5e310e]">
              No account needed to play.{' '}
              <button type="button" className={linkCls + ' text-sm'} onClick={onClose}>Continue as guest</button>
            </p>
          )}
          <p className="mt-3 text-center font-cormorant text-xs text-[#7d481b]">
            <a href={`${(import.meta as any).env?.BASE_URL || '/'}privacy.html`} target="_blank" rel="noopener" className="hover:text-[#821e25] underline underline-offset-2">Privacy</a>
            {' · '}
            <a href={`${(import.meta as any).env?.BASE_URL || '/'}data-deletion.html`} target="_blank" rel="noopener" className="hover:text-[#821e25] underline underline-offset-2">Delete your data</a>
          </p>
        </SingleMatchCodexFolio>
      </div>
    </div>
  );
};
