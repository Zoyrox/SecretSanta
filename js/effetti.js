// Neve che cade e coriandoli. Canvas, nessuna dipendenza.

export const movimentoRidotto = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function preparaCanvas(canvas) {
  const ctx = canvas.getContext("2d");
  const stato = { w: 0, h: 0, dpr: 1 };
  const adatta = () => {
    stato.dpr = Math.min(window.devicePixelRatio || 1, 2);
    stato.w = window.innerWidth;
    stato.h = window.innerHeight;
    canvas.width = Math.round(stato.w * stato.dpr);
    canvas.height = Math.round(stato.h * stato.dpr);
    ctx.setTransform(stato.dpr, 0, 0, stato.dpr, 0, 0);
  };
  adatta();
  window.addEventListener("resize", adatta);
  return { ctx, stato };
}

export function avviaNeve(canvas) {
  if (!canvas || movimentoRidotto()) return;
  const { ctx, stato } = preparaCanvas(canvas);
  const quanti = () => Math.max(35, Math.min(110, Math.round((stato.w * stato.h) / 11000)));
  const nuovo = (inAlto) => {
    const grande = Math.random() < 0.28; // i cristalli grandi stanno "davanti", quelli piccoli sullo sfondo
    return {
      x: Math.random() * stato.w,
      y: inAlto ? -14 : Math.random() * stato.h,
      r: grande ? 3.2 + Math.random() * 2.4 : 1 + Math.random() * 2.2,
      cristallo: grande,
      v: grande ? 0.9 + Math.random() * 0.9 : 0.35 + Math.random() * 0.8,
      fase: Math.random() * Math.PI * 2,
      ampiezza: 0.3 + Math.random() * 0.9,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.03,
    };
  };
  let fiocchi = Array.from({ length: quanti() }, () => nuovo(false));
  let t = 0;
  function frame() {
    if (!document.hidden) {
      t += 0.016;
      ctx.clearRect(0, 0, stato.w, stato.h);
      const n = quanti();
      while (fiocchi.length < n) fiocchi.push(nuovo(true));
      if (fiocchi.length > n) fiocchi.length = n;
      for (const f of fiocchi) {
        f.y += f.v;
        f.x += Math.sin(t * 0.9 + f.fase) * f.ampiezza;
        f.rot += f.vr;
        if (f.y > stato.h + 14) Object.assign(f, nuovo(true));
        if (f.cristallo) {
          const s = f.r * 2.4;
          ctx.save();
          ctx.translate(f.x, f.y);
          ctx.rotate(f.rot);
          ctx.strokeStyle = "rgba(255,250,240,.92)";
          ctx.lineWidth = 1.5;
          ctx.lineCap = "round";
          ctx.beginPath();
          for (let i = 0; i < 3; i++) {
            const a = (i * Math.PI) / 3;
            ctx.moveTo(-Math.cos(a) * s, -Math.sin(a) * s);
            ctx.lineTo(Math.cos(a) * s, Math.sin(a) * s);
          }
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.fillStyle = `rgba(255,250,240,${0.45 + f.r / 5})`;
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

const COLORI = ["#d6342a", "#f0a82e", "#f6ecd7", "#3e9a68", "#f7c9bd", "#a9dcc0", "#d6342a", "#f0a82e"];

export function creaCoriandoli(canvas) {
  if (!canvas) return { scoppia() {} };
  const { ctx, stato } = preparaCanvas(canvas);
  let pezzi = [];
  let attivo = false;
  function frame() {
    ctx.clearRect(0, 0, stato.w, stato.h);
    for (const p of pezzi) {
      p.vy += 0.16;
      p.vx *= 0.992;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      p.vita -= 1;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = Math.max(0, Math.min(1, p.vita / 30));
      ctx.fillStyle = p.colore;
      if (p.tondo) { ctx.beginPath(); ctx.arc(0, 0, p.s / 2, 0, Math.PI * 2); ctx.fill(); }
      else ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    pezzi = pezzi.filter((p) => p.vita > 0 && p.y < stato.h + 30);
    if (pezzi.length) requestAnimationFrame(frame);
    else { attivo = false; ctx.clearRect(0, 0, stato.w, stato.h); }
  }
  return {
    /** Esplosione di coriandoli dal punto (x, y) in pixel dello schermo. */
    scoppia(x, y, quanti = 110) {
      if (movimentoRidotto()) return;
      for (let i = 0; i < quanti; i++) {
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
        const forza = 4 + Math.random() * 9;
        pezzi.push({
          x, y, vx: Math.cos(ang) * forza, vy: Math.sin(ang) * forza,
          s: 6 + Math.random() * 8, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
          colore: COLORI[(Math.random() * COLORI.length) | 0], tondo: Math.random() < 0.25,
          vita: 90 + Math.random() * 70,
        });
      }
      if (!attivo) { attivo = true; requestAnimationFrame(frame); }
    },
  };
}
