import React, { useState, useEffect, useCallback } from 'react';
import { OnboardingLayout } from './OnboardingLayout';
import { FlowingPaper } from './FlowingPaper';
import { CourierEnvelopeIntro } from './CourierEnvelopeIntro';
import { ProfileInkPage } from './ProfileInkPage';
import type { PieceColor, ControlMode } from '../types';
import { fetchEnabledProviders, signInWithProvider, friendlyError, signUp, signIn, sendPasswordReset, usernameAvailable, USERNAME_RULE, isStandInUsername, type SocialProvider } from '../services/account';

interface CourierInviteScreenProps {
  isOpen: boolean;
  initialRoomCode?: string;
  initialHostSide?: PieceColor | null;
  initialControlMode?: ControlMode | string;
  initialHostName?: string;
  defaultPlayerName?: string;
  inviteData?: {
    roomCode: string;
    hostSide: PieceColor | null;
    hostMode: ControlMode | string;
    hostName: string;
  };
  onEnterBattle: (
    roomCode: string,
    playerName: string,
    assignedSide: PieceColor,
    controlMode: ControlMode
  ) => void;
  onClose?: () => void;
  onCancel?: () => void;
  rated?: boolean;   // a rated duel: only a signed-in player may accept
  account?: { signedIn: boolean; username?: string; displayName?: string; rating?: number } | null;   // null while the stored login is still being checked
  onOpenAccount?: (view: 'signin' | 'signup') => void;
}

const NAME_FORM_ID = 'invite-commander-name-form';
// Read before the study clears it: this load is the return from Google or Facebook, on an invite link
const BACK_FROM_PROVIDER = (() => {
  try { return !!sessionStorage.getItem('shatranj_oauth') && /[?&]room=/.test(window.location.search); } catch { return false; }
})();
/** The sheet's margins, in steps of the page's type size (--folio-size) so they grow with it. */
const FOLIO_PADDING = 'calc(var(--folio-size) * 3.875) calc(var(--folio-size) * 4.875) calc(var(--folio-size) * 3.625)';

/**
 * The courier's invitation: one page, set like the pages of the study's book, where the invited player
 * inscribes their title and enters the battle. Side, control style and room all come with the link.
 */
export const CourierInviteScreen: React.FC<CourierInviteScreenProps> = ({
  isOpen,
  initialRoomCode = '',
  initialHostSide = 'w',
  initialControlMode = 'virtual',
  initialHostName = 'Rival Commander',
  defaultPlayerName = 'Challenger',
  inviteData,
  onEnterBattle,
  onClose,
  onCancel,
  rated = false,
  account = null,
  onOpenAccount,
}) => {
  const needsLedger = rated && !account?.signedIn;   // rated, and not (yet) signed in: enter the ledger first
  const [providers, setProviders] = useState<SocialProvider[]>([]);
  const [sealError, setSealError] = useState('');
  // The email sheet: pulled from beneath the invitation and laid on top of it
  const [emailSheet, setEmailSheet] = useState<null | 'signup' | 'signin' | 'forgot' | 'sent'>(null);
  const [form, setForm] = useState({ username: '', shown: '', email: '', password: '' });
  const [nameNote, setNameNote] = useState<null | { ok: boolean; text: string }>(null);
  const [busy, setBusy] = useState(false);
  const [sheetMsg, setSheetMsg] = useState('');
  const [sentWhat, setSentWhat] = useState<'confirm' | 'reset'>('confirm');
  const enterAfterSignIn = React.useRef(false);
  // The ledger page that inks the new entry: 'wait' for the account to load, then 'ink', then 'ready' to take a seat
  const [inkPage, setInkPage] = useState<null | 'wait' | 'ink' | 'ready'>(() => (BACK_FROM_PROVIDER && rated ? 'wait' : null));
  useEffect(() => {
    if (inkPage !== 'wait' || !account) return;
    setInkPage(account.signedIn && account.displayName ? 'ink' : account.signedIn ? 'wait' : null);   // the sign-in did not finish: back to the invitation
  }, [inkPage, account]);
  useEffect(() => {   // the profile may never arrive: don't keep the player waiting on a blank page
    if (inkPage !== 'wait') return;
    const t = setTimeout(() => setInkPage((v) => (v === 'wait' ? null : v)), 8000);
    return () => clearTimeout(t);
  }, [inkPage]);
  useEffect(() => { if (!isOpen) setEmailSheet(null); }, [isOpen]);
  // Is the username free? Asked a moment after typing stops
  useEffect(() => {
    if (emailSheet !== 'signup') return;
    const u = form.username;
    if (!u) { setNameNote(null); return; }
    if (!USERNAME_RULE.test(u)) { setNameNote({ ok: false, text: '3–20 letters, numbers or _' }); return; }
    setNameNote(null);
    let live = true;
    const t = setTimeout(() => usernameAvailable(u).then((ok) => live && setNameNote(ok ? { ok: true, text: 'available' } : { ok: false, text: 'already taken' })).catch(() => {}), 400);
    return () => { live = false; clearTimeout(t); };
  }, [form.username, emailSheet]);
  useEffect(() => { if (isOpen && rated) fetchEnabledProviders().then(setProviders); }, [isOpen, rated]);
  const roomCode = (inviteData?.roomCode ?? initialRoomCode).trim();
  const effectiveHostSide = inviteData?.hostSide ?? initialHostSide;
  const rawMode = inviteData?.hostMode ?? initialControlMode;
  const effectiveMode: ControlMode = rawMode === 'voice' ? 'voice' : rawMode === 'mouse' ? 'mouse' : 'virtual';
  const effectiveHostName = inviteData?.hostName ?? initialHostName;

  const [playerName, setPlayerName] = useState<string>(defaultPlayerName);

  useEffect(() => {
    if (defaultPlayerName) {
      setPlayerName(defaultPlayerName);
    }
  }, [defaultPlayerName]);

  // The invitation arrives sealed: the envelope plays once each time the screen opens
  const [letterOpened, setLetterOpened] = useState(BACK_FROM_PROVIDER && rated);   // back from signing in: the envelope was already opened
  const handleLetterOpened = useCallback(() => setLetterOpened(true), []);
  useEffect(() => { if (!isOpen) setLetterOpened(false); }, [isOpen]);

  useEffect(() => {
    if (!account?.signedIn || !emailSheet || emailSheet === 'sent') return;
    setEmailSheet(null);
    if (enterAfterSignIn.current && roomCode) {
      enterAfterSignIn.current = false;
      setInkPage('wait');   // the email sheet slides away and a blank ledger page rises in its place
    }
  }, [account?.signedIn, account?.displayName]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => { setSheetMsg(''); setForm((f) => ({ ...f, [k]: e.target.value })); };
  const sheetReady = emailSheet === 'signup'
    ? USERNAME_RULE.test(form.username) && nameNote?.ok !== false && !!form.email.trim() && form.password.length >= 8
    : emailSheet === 'signin' ? !!form.email.trim() && !!form.password
    : emailSheet === 'forgot' ? !!form.email.trim() : false;
  const submitSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sheetReady || busy) return;
    setBusy(true); setSheetMsg('');
    try {
      const email = form.email.trim();
      if (emailSheet === 'signup') {
        if (!(await usernameAvailable(form.username))) throw new Error('duplicate key');
        enterAfterSignIn.current = true;
        const openNow = await signUp(email, form.password, form.username, form.shown.trim() || form.username);
        if (!openNow) { enterAfterSignIn.current = false; setSentWhat('confirm'); setEmailSheet('sent'); }
      } else if (emailSheet === 'signin') {
        enterAfterSignIn.current = true;
        await signIn(email, form.password);
      } else if (emailSheet === 'forgot') {
        await sendPasswordReset(email);
        setSentWhat('reset'); setEmailSheet('sent');
      }
    } catch (err) { enterAfterSignIn.current = false; setSheetMsg(friendlyError(err)); }
    finally { setBusy(false); setForm((f) => ({ ...f, password: '' })); }
  };
  const sheetCta = busy ? 'SEALING…' : emailSheet === 'signup' ? 'ENLIST & ACCEPT' : emailSheet === 'signin' ? 'SIGN IN & ACCEPT' : emailSheet === 'forgot' ? 'SEND THE LETTER' : 'BACK TO THE INVITATION';

  // The invited player takes the other side from the host's
  const assignedSide: PieceColor = effectiveHostSide === 'b' ? 'w' : 'b';

  const handleEnterBattle = (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomCode || needsLedger) return;
    const name = rated && account?.displayName ? account.displayName : playerName.trim() || 'Challenger';
    onEnterBattle(roomCode, name, assignedSide, effectiveMode);
  };

  return (
    <>
    {!letterOpened && <CourierEnvelopeIntro onDone={handleLetterOpened} />}
    <OnboardingLayout
      id="courier-invite-screen-overlay"
      onBack={emailSheet ? () => setEmailSheet(null) : inkPage ? undefined : onCancel || onClose}
      backLabel={emailSheet ? 'Back' : 'Decline'}
      contentMaxWidthClass="max-w-none"
    >
      <div className="courier-folio">
      <div className="courier-stack">
      <div className={`courier-sheet${emailSheet || inkPage ? ' is-under' : ''}`} aria-hidden={!!emailSheet || !!inkPage}>
      <FlowingPaper id="courier-invite-codex-folio" padding={FOLIO_PADDING}>
        <div className="folio">
          <div className="folio-head">
            <span>Folio I</span>
            <span>&#10022; Courier Dispatch &#10022;</span>
            <span>Peer-to-Peer</span>
          </div>

          <div className="folio-opening">
            <div className="folio-chapter">&mdash; Royal Challenge Received &mdash;</div>
            <h2 className="folio-title">Commander Inscription</h2>
            <p className="folio-subtitle">
              {rated
                ? <>Commander {effectiveHostName} has sent a sealed challenge to a <b>rated duel</b>. The result is written in the ledger and moves both your ranks.</>
                : <>Commander {effectiveHostName} has sent a sealed challenge to duel. Inscribe your title and enter the battle.</>}
            </p>
          </div>
          <div className="folio-diamond" />

          <form id={NAME_FORM_ID} onSubmit={handleEnterBattle}>
            {rated ? (
              needsLedger ? (
                <>
                  <div className="folio-label"><b>I.</b>Enter the ledger</div>
                  <p className="folio-note">Only players in the ledger may accept a rated duel. Enlist in a moment, and you return to this challenge.</p>
                  <div className="invite-ledger">
                    {providers.map((pv) => (
                      <button key={pv} type="button" className="invite-seal" onClick={() => { setSealError(''); signInWithProvider(pv).catch((e) => setSealError(friendlyError(e))); }}>
                        Continue with {pv === 'google' ? 'Google' : 'Facebook'}
                      </button>
                    ))}
                    <button type="button" className="invite-seal" onClick={() => { setSealError(''); setSheetMsg(''); setEmailSheet('signup'); }}>
                      Continue with email
                    </button>
                    {sealError && <p className="folio-note invite-error" role="alert">{sealError}</p>}
                  </div>
                </>
              ) : (
                <>
                  <div className="folio-label"><b>I.</b>Your name in the ledger</div>
                  <p className="folio-note">You play this duel as <b>{account?.displayName}</b> (@{account?.username}) · rating {account?.rating ?? 1500}.</p>
                </>
              )
            ) : (<>
            <div className="folio-label"><b>I.</b>Inscribe your title</div>
            <p className="folio-note">This title shall identify your standard upon the battlefield and in the live visual link.</p>
            <label htmlFor="invite-commander-name-input" className="sr-only">Your commander title</label>
            <input
              id="invite-commander-name-input"
              type="text"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="e.g. Grandmaster, Archon, Knight"
              maxLength={30}
              autoFocus
              className="folio-field"
            />
            </>)}
          </form>

          <div className="folio-foot">
            <span>Book of Shatranj</span>
            <span>&mdash; I &mdash;</span>
            <span>Invitation</span>
          </div>
        </div>
      </FlowingPaper>
      </div>

      {inkPage && (
        <div className="courier-sheet courier-sheet-email" key="ink-sheet">
          <FlowingPaper id="courier-ink-folio" padding={FOLIO_PADDING}>
            <div className="folio">
              {inkPage === 'wait' || !account?.displayName ? <div className="ink-page" aria-label="Opening the ledger" /> : <ProfileInkPage displayName={account.displayName} username={account.username && !isStandInUsername(account.username) ? account.username : undefined} rating={account.rating} hostName={effectiveHostName} onInked={() => setInkPage('ready')} />}
            </div>
          </FlowingPaper>
        </div>
      )}
      {emailSheet && !inkPage && (
        <div className="courier-sheet courier-sheet-email" key="email-sheet">
          <FlowingPaper id="courier-ledger-folio" padding={FOLIO_PADDING}>
            <div className="folio">
              <div className="folio-head">
                <span>Folio II</span>
                <span>&#10022; Ledger of Players &#10022;</span>
                <span>{emailSheet === 'signin' || emailSheet === 'forgot' ? 'Return' : 'Enlistment'}</span>
              </div>
              <div className="folio-opening">
                <div className="folio-chapter">&mdash; Enter the Ledger &mdash;</div>
                <h2 className="folio-title">{emailSheet === 'sent' ? 'A letter is on its way' : emailSheet === 'forgot' ? 'A lost password' : emailSheet === 'signin' ? 'Return to the ledger' : 'Enlistment'}</h2>
                <p className="folio-subtitle">
                  {emailSheet === 'sent'
                    ? (sentWhat === 'reset' ? 'Follow the link in it to choose a new password.' : `Open it and follow the link: it brings you straight back to ${effectiveHostName}'s challenge, signed in.`)
                    : emailSheet === 'forgot' ? 'Write your email and we will send a letter to choose a new password.'
                    : `Write your name in the ledger to accept ${effectiveHostName}'s rated duel.`}
                </p>
              </div>
              <div className="folio-diamond" />
              <form id="invite-ledger-form" onSubmit={submitSheet} noValidate>
                {emailSheet === 'sent' ? (
                  <p className="folio-note">Sent to <b>{form.email.trim()}</b>. Nothing there? Look in your spam folder.</p>
                ) : (
                  <>
                    {emailSheet === 'signup' && (<>
                      <div className="folio-label folio-label-row"><span><b>I.</b>Username</span>{nameNote && <i className={nameNote.ok ? 'is-ok' : 'is-bad'}>{nameNote.text}</i>}</div>
                      <input className="folio-field" value={form.username} onChange={(e) => { setSheetMsg(''); setForm((f) => ({ ...f, username: e.target.value.replace(/\s/g, '') })); }} maxLength={20} autoCapitalize="none" spellCheck={false} autoComplete="username" placeholder="e.g. rook_rider" aria-label="Username" autoFocus />
                      <div className="folio-label folio-gap"><b>II.</b>Name shown to rivals</div>
                      <input className="folio-field" value={form.shown} onChange={set('shown')} maxLength={30} autoComplete="nickname" placeholder="Your name" aria-label="Name shown to rivals" />
                    </>)}
                    <div className={`folio-label${emailSheet === 'signup' ? ' folio-gap' : ''}`}><b>{emailSheet === 'signup' ? 'III.' : 'I.'}</b>Email</div>
                    <input className="folio-field" type="email" value={form.email} onChange={set('email')} autoComplete="email" autoCapitalize="none" spellCheck={false} aria-label="Email" autoFocus={emailSheet !== 'signup'} />
                    {emailSheet !== 'forgot' && (<>
                      <div className="folio-label folio-gap"><b>{emailSheet === 'signup' ? 'IV.' : 'II.'}</b>Password{emailSheet === 'signup' ? ' · at least 8 letters' : ''}</div>
                      <input className="folio-field" type="password" value={form.password} onChange={set('password')} autoComplete={emailSheet === 'signup' ? 'new-password' : 'current-password'} aria-label="Password" />
                    </>)}
                    {sheetMsg && <p className="folio-note invite-error" role="alert">{sheetMsg}</p>}
                    <div className="invite-ledger-row folio-gap">
                      {emailSheet === 'signup' && <>Already in the ledger? <button type="button" className="invite-link" onClick={() => { setSheetMsg(''); setEmailSheet('signin'); }}>Sign in</button></>}
                      {emailSheet === 'signin' && <>
                        <button type="button" className="invite-link" onClick={() => { setSheetMsg(''); setEmailSheet('forgot'); }}>Forgot your password?</button>
                        <span aria-hidden="true">·</span>
                        <button type="button" className="invite-link" onClick={() => { setSheetMsg(''); setEmailSheet('signup'); }}>Enlist instead</button>
                      </>}
                      {emailSheet === 'forgot' && <button type="button" className="invite-link" onClick={() => { setSheetMsg(''); setEmailSheet('signin'); }}>Back to sign in</button>}
                    </div>
                  </>
                )}
              </form>
              <div className="folio-foot">
                <span>Book of Shatranj</span>
                <span>&mdash; II &mdash;</span>
                <span>Ledger of Players</span>
              </div>
            </div>
          </FlowingPaper>
        </div>
      )}
      </div>

      {/* Right beneath the page, as under the open book: the gold cartouche */}
      <div className="folio-cta">
        {inkPage ? (
          <button type="button" className="join" disabled={inkPage !== 'ready'}
            onClick={() => onEnterBattle(roomCode, account?.displayName || 'Challenger', assignedSide, effectiveMode)}>
            {inkPage === 'ready' ? 'TAKE YOUR SEAT' : 'THE LEDGER IS WRITING…'}
          </button>
        ) : emailSheet ? (
          emailSheet === 'sent'
            ? <button type="button" className="join" onClick={() => setEmailSheet(null)}>{sheetCta}</button>
            : <button type="submit" form="invite-ledger-form" disabled={!sheetReady || busy} className="join">{sheetCta}</button>
        ) : (
          <button id="enter-battle-btn" type="submit" form={NAME_FORM_ID} disabled={!roomCode || needsLedger} className="join">
            ENTER BATTLE
          </button>
        )}
      </div>
      </div>
    </OnboardingLayout>
    </>
  );
};
