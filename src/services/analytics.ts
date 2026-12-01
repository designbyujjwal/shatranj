// Anonymous counts with GoatCounter (playshatranj.goatcounter.com): no cookies, no names, no emails.
// Visits are counted by the script in index.html; this adds events such as "game/vs-bot/voice".
// Who the players are stays in Supabase, never here.

type GoatCounter = { count?: (vars: { path: string; title?: string; event?: boolean }) => void };

const waiting: string[] = [];

export function track(name: string) {
  const gc = (window as unknown as { goatcounter?: GoatCounter }).goatcounter;
  if (gc?.count) gc.count({ path: name, title: name, event: true });
  else if (waiting.length < 20) waiting.push(name);   // the script is still loading (or blocked)
}

// Sends anything counted before the script arrived
window.addEventListener('load', () => {
  setTimeout(() => waiting.splice(0).forEach(track), 1500);
});
