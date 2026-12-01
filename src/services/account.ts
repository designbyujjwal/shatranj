// Player accounts, kept in Supabase (project "shatranj").
// The URL and publishable key are public by design: every visitor's browser uses them, and the
// database's row-level rules decide what each visitor may read or change (see supabase/migrations).
import { useEffect, useState } from 'react';
import { createClient, type Session } from '@supabase/supabase-js';
import { track } from './analytics';

const env = (import.meta as any).env || {};
const SUPABASE_URL: string = env.VITE_SUPABASE_URL || 'https://xaurictspovpdevubdpl.supabase.co';
const SUPABASE_KEY: string = env.VITE_SUPABASE_KEY || 'sb_publishable_b1_Rd8pHJdENa4NRYdReHw_pmTHpN2E';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'shatranj_auth' },
});

export interface PlayerProfile {
  id: string;
  username: string;
  display_name: string;
  rating: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  created_at: string;
}

export const USERNAME_RULE = /^[A-Za-z0-9_]{3,20}$/;

// Where links in our emails send the player back to: this very page, without any invite or hash
const returnUrl = () => {
  const q = new URLSearchParams(window.location.search);
  const keep = q.get('room') ? '?' + q.toString() : '';   // a courier invite survives the trip to sign up or sign in
  return window.location.origin + window.location.pathname + keep;
};

// Supabase's English errors, retold in the voice of the game
export function friendlyError(err: unknown): string {
  const msg = String((err as any)?.message || err || '');
  if (/invalid login credentials/i.test(msg)) return 'That email and password do not match our ledger.';
  if (/email not confirmed/i.test(msg)) return 'Please confirm your email first. Check your inbox for our letter.';
  if (/already registered|already exists/i.test(msg)) return 'An account with this email already exists. Try signing in.';
  if (/password should be at least|weak password/i.test(msg)) return 'Choose a stronger password: at least 8 characters.';
  if (/rate limit|too many/i.test(msg)) return 'Too many tries just now. Please wait a few minutes and try again.';
  if (/invalid email|unable to validate email/i.test(msg)) return 'That email address does not look right.';
  if (/duplicate key|profiles_username_lower_idx/i.test(msg)) return 'That username is already taken.';
  if (/exchange external code|unexpected_failure|server_error/i.test(msg)) return 'Google or Facebook could not confirm the sign-in. Please try again in a moment.';
  if (/provider is not enabled|unsupported provider/i.test(msg)) return 'That sign-in option is not switched on yet. Use email for now.';
  if (/access_denied|cancel/i.test(msg)) return 'Sign-in was cancelled.';
  if (/failed to fetch|network/i.test(msg)) return 'Could not reach the server. Check your connection.';
  return msg || 'Something went wrong. Please try again.';
}

// A Google/Facebook/email link that came back with an error: read once, then cleared from the address bar
export const RETURN_ERROR: string = (() => {
  if (typeof window === 'undefined') return '';
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const q = new URLSearchParams(window.location.search);
  let raw = h.get('error_description') || q.get('error_description') || h.get('error') || q.get('error') || '';
  if (!raw) return '';
  try { raw = decodeURIComponent(raw.replace(/\+/g, ' ')); } catch { /* already plain */ }
  for (const k of ['error', 'error_code', 'error_description']) q.delete(k);
  const rest = q.toString();
  history.replaceState(null, '', window.location.pathname + (rest ? '?' + rest : ''));
  return friendlyError(raw);
})();

export async function usernameAvailable(name: string): Promise<boolean> {
  if (!USERNAME_RULE.test(name)) return false;
  const { data, error } = await supabase.rpc('username_available', { name });
  if (error) throw error;
  return !!data;
}

// Returns true when the account is open straight away, false when an email confirmation is needed first
export async function signUp(email: string, password: string, username: string, displayName: string): Promise<boolean> {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { username, display_name: displayName }, emailRedirectTo: returnUrl() },
  });
  if (error) throw error;
  // Supabase hides "email already used" behind a user with no identities, so the address can't be probed
  if (data.user && data.user.identities && data.user.identities.length === 0) {
    throw new Error('already registered');
  }
  track('account/signup-email');
  return !!data.session;
}

export async function signIn(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  track('account/signin-email');
}

export type SocialProvider = 'google' | 'facebook';

// Leaves the page for Google's or Facebook's own sign-in, which then sends the player back here signed in
export async function signInWithProvider(provider: SocialProvider) {
  try { sessionStorage.setItem('shatranj_oauth', provider); } catch { /* private mode */ }
  const { error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: returnUrl(), ...(provider === 'facebook' ? { scopes: 'email' } : {}) },
  });
  if (error) throw error;
}

// Which of Google / Facebook are switched on in Supabase: only those buttons are shown
let enabledProviders: Promise<SocialProvider[]> | null = null;
export function fetchEnabledProviders(): Promise<SocialProvider[]> {
  enabledProviders ??= fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } })
    .then((r) => r.json())
    .then((s) => (['google', 'facebook'] as const).filter((p) => s?.external?.[p] === true))
    .catch(() => { enabledProviders = null; return []; });
  return enabledProviders;
}

// Google and Facebook sign-ups get a stand-in username (player_1a2b3c4d) until the player picks one
export const isStandInUsername = (u: string) => /^player_[0-9a-f]{8}$/.test(u);

export async function signOut() {
  await supabase.auth.signOut();
}

export async function sendPasswordReset(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: returnUrl() });
  if (error) throw error;
}

export async function setNewPassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function fetchProfile(id: string): Promise<PlayerProfile | null> {
  const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data as PlayerProfile | null;
}

// Where a rating stands in the ledger: one more than the players rated above it
export async function fetchLedgerPlace(rating: number): Promise<{ rank: number; total: number }> {
  const [above, all] = await Promise.all([
    supabase.from('profiles').select('id', { count: 'exact', head: true }).gt('rating', rating),
    supabase.from('profiles').select('id', { count: 'exact', head: true }),
  ]);
  if (above.error) throw above.error;
  if (all.error) throw all.error;
  return { rank: (above.count ?? 0) + 1, total: all.count ?? 1 };
}

export async function updateProfile(id: string, fields: { username?: string; display_name?: string }) {
  const { error } = await supabase.from('profiles').update(fields).eq('id', id);
  if (error) throw error;
}

export async function deleteAccount() {
  const { error } = await supabase.rpc('delete_my_account');
  if (error) throw error;
  await supabase.auth.signOut();
}

export interface AccountState {
  ready: boolean;                     // the stored session has been checked
  session: Session | null;
  profile: PlayerProfile | null;
  recovering: boolean;                // arrived from a "reset your password" email
  returnError: string;                // a Google/Facebook/email link came back with an error
  refreshProfile: () => Promise<void>;
  clearRecovering: () => void;
}

export function useAccount(): AccountState {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [recovering, setRecovering] = useState(false);
  const returnError = RETURN_ERROR;

  const load = async (s: Session | null) => {
    if (!s) { setProfile(null); return; }
    try { setProfile(await fetchProfile(s.user.id)); } catch { /* offline: keep the session, show no profile */ }
  };

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session);
      load(data.session).finally(() => alive && setReady(true));
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      setSession(s);
      // Supabase advises not to await inside this callback; let the profile load on the next tick
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED' || event === 'INITIAL_SESSION') {
        setTimeout(() => { if (alive) load(s); }, 0);
      }
    });
    // the book's "Your details" page edits the profile directly; it announces the change here
    const onEdited = () => { supabase.auth.getSession().then(({ data }) => { if (alive) load(data.session); }); };
    window.addEventListener('shatranj-account-updated', onEdited);
    return () => { alive = false; sub.subscription.unsubscribe(); window.removeEventListener('shatranj-account-updated', onEdited); };
  }, []);

  return {
    ready,
    session,
    profile,
    recovering,
    returnError,
    refreshProfile: () => load(session),
    clearRecovering: () => setRecovering(false),
  };
}

// Back from Google or Facebook: counted once, as a new account if it still has a stand-in username
(() => {
  let via: string | null = null;
  try { via = sessionStorage.getItem('shatranj_oauth'); } catch { /* private mode */ }
  if (!via) return;
  supabase.auth.getSession().then(async ({ data }) => {
    const id = data.session?.user.id;
    if (!id) return;
    const p = await fetchProfile(id).catch(() => null);
    track(`account/${!p || isStandInUsername(p.username) ? 'signup' : 'signin'}-${via}`);
  });
})();
