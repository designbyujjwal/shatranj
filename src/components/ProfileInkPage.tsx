import React, { useEffect, useRef } from 'react';

// A blank ledger page that inks the player's entry in by itself, the way the study's book does:
// the ink surfaces in a drifting order, darker and faintly warm while fresh, then settles.

interface ProfileInkPageProps {
  displayName: string;
  username?: string;
  rating?: number;
  hostName: string;
  onInked: () => void;
}

const INK_SECONDS = 2.8;

export const ProfileInkPage: React.FC<ProfileInkPageProps> = ({ displayName, username, rating, hostName, onInked }) => {
  const inkRef = useRef<HTMLCanvasElement>(null);
  const glowRef = useRef<HTMLCanvasElement>(null);
  const doneRef = useRef(onInked);
  doneRef.current = onInked;

  useEffect(() => {
    const ink = inkRef.current, glow = glowRef.current;
    if (!ink || !glow) return;
    let raf = 0, alive = true;

    (async () => {
      await Promise.all(['700 40px Cinzel', '600 20px Cinzel', 'italic 500 20px "EB Garamond"', '500 20px "EB Garamond"']
        .map((f) => document.fonts.load(f).catch(() => null)));
      await new Promise((r) => setTimeout(r, 650));   // the sheet finishes rising before the ink starts
      if (!alive) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = ink.clientWidth, ch = ink.clientHeight;
      const W = Math.round(cw * dpr), H = Math.round(ch * dpr);
      for (const c of [ink, glow]) { c.width = W; c.height = H; }

      // The finished entry, drawn once off-screen; its shape is what the ink fills
      const page = document.createElement('canvas');
      page.width = W; page.height = H;
      const g = page.getContext('2d')!;
      g.scale(dpr, dpr);
      g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = '#000';
      const u = cw / 42;   // one step of the page's type size
      const mid = cw / 2;
      const fit = (text: string, font: (s: number) => string, size: number, max: number) => {
        let s = size; g.font = font(s);
        while (g.measureText(text).width > max && s > 8) { s -= 1; g.font = font(s); }
      };
      const line = (y: number) => { g.fillRect(mid - cw * .3, y, cw * .6, Math.max(1, u * .06)); };
      const diamond = (y: number) => { g.save(); g.translate(mid, y); g.rotate(Math.PI / 4); const d = u * .32; g.fillRect(-d / 2, -d / 2, d, d); g.restore(); };

      g.font = `600 ${u * .62}px Cinzel`;
      g.fillText('FOLIO II   ✦  LEDGER OF PLAYERS  ✦   INSCRIBED', mid, u * 2.2);
      line(u * 2.9);
      g.font = `600 ${u * .8}px Cinzel`;
      g.fillText('— ENTERED IN THE LEDGER —', mid, u * 5.6);
      fit(displayName.toUpperCase(), (s) => `700 ${s}px Cinzel`, u * 2.3, cw * .8);
      g.fillText(displayName.toUpperCase(), mid, u * 8.6);
      if (username) { g.font = `italic 500 ${u * 1.15}px "EB Garamond"`; g.fillText(`@${username}`, mid, u * 10.4); }
      diamond(u * 12.1);
      g.font = `600 ${u * 1.05}px Cinzel`;
      g.fillText(`RATING  ${rating ?? 1500}`, mid, u * 14.2);
      g.font = `italic 500 ${u * 1.05}px "EB Garamond"`;
      g.fillText(`Your seat is set opposite Commander ${hostName}.`, mid, u * 16.6);
      g.fillText('The result moves both your ranks.', mid, u * 18.1);
      line(ch - u * 2.9);
      g.font = `600 ${u * .62}px Cinzel`;
      g.fillText('BOOK OF SHATRANJ   —  II  —   LEDGER OF PLAYERS', mid, ch - u * 1.6);

      // Only inked pixels take part; each gets a moment in the order the ink surfaces
      const shape = g.getImageData(0, 0, W, H).data;
      const cell = Math.max(8, Math.round(26 * dpr)), gw = Math.ceil(W / cell) + 2, gh = Math.ceil(H / cell) + 2;
      const grid = Float32Array.from({ length: gw * gh }, () => Math.random());
      const smooth = (x: number, y: number) => {
        const fx = x / cell, fy = y / cell, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
        const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const a = grid[iy * gw + ix], b = grid[iy * gw + ix + 1], c = grid[(iy + 1) * gw + ix], d = grid[(iy + 1) * gw + ix + 1];
        return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
      };
      const idx: number[] = [], alpha: number[] = [], when: number[] = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const a = shape[(y * W + x) * 4 + 3];
        if (!a) continue;
        idx.push(y * W + x); alpha.push(a);
        when.push(.55 * smooth(x, y) + .3 * (y / H) + .15 * Math.random());   // mostly drifting patches, loosely top to bottom
      }
      const ig = ink.getContext('2d')!, gg = glow.getContext('2d')!;
      const inkData = ig.createImageData(W, H), glowData = gg.createImageData(W, H);
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const start = performance.now();

      const frame = () => {
        if (!alive) return;
        const p = reduced ? 2 : ((performance.now() - start) / 1000 / INK_SECONDS) * 1.25 - .05;
        const id = inkData.data, gd = glowData.data;
        for (let i = 0; i < idx.length; i++) {
          const v = Math.min(1, Math.max(0, (p - when[i]) / .16));   // 0 = not yet, 1 = dry
          if (v === 0) continue;
          const o = idx[i] * 4, wet = 1 - v;
          id[o] = 44 - 34 * wet; id[o + 1] = 28 - 24 * wet; id[o + 2] = 16 - 14 * wet;   // fresh ink is darker, then dries to sepia
          id[o + 3] = alpha[i] * Math.min(1, v * 2.5);
          gd[o] = 214; gd[o + 1] = 128; gd[o + 2] = 46; gd[o + 3] = alpha[i] * wet * .55;
        }
        ig.putImageData(inkData, 0, 0);
        gg.putImageData(glowData, 0, 0);
        if (p < 1.2) raf = requestAnimationFrame(frame);
        else doneRef.current();
      };
      frame();
    })();

    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [displayName, username, rating, hostName]);

  return (
    <div className="ink-page" role="img" aria-label={`${displayName}${username ? ` (@${username})` : ''}, rating ${rating ?? 1500}, entered in the ledger`}>
      <canvas ref={glowRef} className="ink-page-glow" aria-hidden="true" />
      <canvas ref={inkRef} className="ink-page-ink" aria-hidden="true" />
    </div>
  );
};
