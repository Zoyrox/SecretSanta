// La scena della rivelazione: pacco, collega con la lista di Babbo Natale, nome scritto a mano.

import { movimentoRidotto } from "./effetti.js";

export const attendi = (ms) => new Promise((r) => setTimeout(r, ms));

export const IMMAGINI = [
  "assets/collega-a-legge.webp",
  "assets/collega-b-alza-gli-occhi.webp",
  "assets/collega-c-gira-la-lista.webp",
  "assets/collega-d-lista-vuota.webp",
];

/** Precarica le immagini. Risolve true se sono tutte disponibili, false altrimenti (mai rifiuta). */
export function precaricaImmagini() {
  return Promise.all(
    IMMAGINI.map(
      (src) =>
        new Promise((ok) => {
          const img = new Image();
          img.onload = () => (img.decode ? img.decode().then(() => ok(true), () => ok(true)) : ok(true));
          img.onerror = () => ok(false);
          img.src = src;
        }),
    ),
  ).then((r) => r.every(Boolean));
}

/** Avvia un'animazione Web Animations (se il browser non la sa fare, non succede nulla di grave). */
const anima = (el, keyframes, opzioni = {}) =>
  el && el.animate ? el.animate(keyframes, { fill: "both", ...opzioni }) : { cancel() {} };

/**
 * Keyframe di un movimento "a molla": parte da `da` (% dell'altezza), arriva a `a`, rimbalza e si assesta.
 * La velocità deforma il personaggio (si allunga mentre sale, si schiaccia quando rallenta).
 */
function molla(da, a, { k = 5.2, cicli = 1.5, passi = 54, stira = 0.03 } = {}) {
  const pos = (t) => 1 - Math.exp(-k * t) * Math.cos(2 * Math.PI * cicli * t);
  const kf = [];
  for (let i = 0; i <= passi; i++) {
    const t = i / passi;
    const v = (pos(Math.min(1, t + 0.01)) - pos(t)) / 0.01;
    const y = i === passi ? a : da + (a - da) * pos(t);
    const sy = i === passi ? 1 : Math.max(0.86, Math.min(1.2, 1 + v * stira));
    const sx = i === passi ? 1 : 1 / Math.sqrt(sy);
    kf.push({ transform: `translateY(${y.toFixed(2)}%) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})` });
  }
  return kf;
}

/** Il pacco trema sempre più forte e, alla fine, si "carica" schiacciandosi. */
function tremolio(passi = 46) {
  const kf = [];
  for (let i = 0; i <= passi; i++) {
    const t = i / passi;
    const ampiezza = 0.8 + 7.5 * Math.pow(t, 1.7);
    const rot = Math.sin(t * Math.PI * 2 * 8.5) * ampiezza;
    const dx = Math.sin(t * Math.PI * 2 * 8.5 + 1.3) * ampiezza * 0.25;
    const carica = t > 0.86 ? (t - 0.86) / 0.14 : 0; // ultimo tratto: si accuccia prima dello scoppio
    const sy = 1 + 0.05 * t - 0.12 * carica;
    const sx = 1 + 0.03 * t + 0.1 * carica;
    kf.push({ transform: `translateX(${dx.toFixed(2)}%) rotate(${rot.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})` });
  }
  return kf;
}

const vibra = (ms) => { try { navigator.vibrate?.(ms); } catch { /* ignora */ } };

export function creaRivelazione({ sezione, scena, testoNome, nomeSr, coriandoli }) {
  const frame = {
    a: scena.querySelector(".fa"), b: scena.querySelector(".fb"),
    c: scena.querySelector(".fc"), d: scena.querySelector(".fd"),
  };
  const pacco = scena.querySelector(".pacco-davanti");
  const area = testoNome.parentElement; // .foglio-nome
  let durataScrittura = 1500;

  const mostraFrame = (k) => { for (const [n, el] of Object.entries(frame)) el.classList.toggle("attivo", n === k); };
  const fase = (f) => { sezione.dataset.fase = f; };

  function preparaNome(nome) {
    testoNome.textContent = "";
    testoNome.className = "nome-testo";
    let i = 0;
    const parole = nome.trim().split(/\s+/);
    parole.forEach((p, k) => {
      const w = document.createElement("span");
      w.className = "parola";
      for (const ch of p) {
        const l = document.createElement("span");
        l.className = "l";
        l.style.setProperty("--i", i++);
        l.textContent = ch;
        w.appendChild(l);
      }
      testoNome.appendChild(w);
      if (k < parole.length - 1) testoNome.appendChild(document.createTextNode(" "));
    });
    const totale = Math.min(2800, Math.max(1100, i * 140));
    testoNome.style.setProperty("--passo", `${Math.round(totale / Math.max(i, 1))}ms`);
    durataScrittura = totale + 150;
    nomeSr.textContent = "";
    nomeSr.dataset.nome = nome;
  }

  /** Riduce il carattere finché il nome sta nel foglio; se serve va a capo anche dentro le parole. */
  function adattaNome() {
    const max = parseFloat(getComputedStyle(scena).getPropertyValue("--nome-dimensione-max")) || 13;
    const entra = () => testoNome.scrollWidth <= area.clientWidth + 1 && testoNome.scrollHeight <= area.clientHeight + 1;
    let size = Math.max(14, (scena.clientWidth * max) / 100);
    testoNome.classList.remove("spezza");
    testoNome.style.fontSize = size + "px";
    while (!entra() && size > 10) { size -= 1; testoNome.style.fontSize = size + "px"; }
    if (!entra()) {
      testoNome.classList.add("spezza");
      size = Math.max(14, (scena.clientWidth * max) / 100);
      testoNome.style.fontSize = size + "px";
      while (!entra() && size > 9) { size -= 1; testoNome.style.fontSize = size + "px"; }
    }
  }

  const osservatore = typeof ResizeObserver === "function" ? new ResizeObserver(() => adattaNome()) : null;
  osservatore?.observe(scena);
  window.addEventListener("orientationchange", () => setTimeout(adattaNome, 250));

  function mostraNome(animato) {
    sezione.dataset.nome = "si";
    nomeSr.textContent = nomeSr.dataset.nome;
    if (animato) {
      testoNome.classList.add("scrivendo");
    } else {
      testoNome.classList.add("scritto");
    }
  }

  /** Scena finale statica (movimento ridotto). */
  function finaleSubito() {
    sezione.dataset.ridotto = "si";
    sezione.dataset.lista = "si";
    sezione.dataset.titolo = "fine";
    fase("fine");
    mostraFrame("d");
    mostraNome(false);
    adattaNome();
  }

  function centroPacco() {
    const r = pacco.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height * 0.1];
  }

  const el = {
    collega: scena.querySelector(".collega"),
    respiro: scena.querySelector(".respiro"),
    coperchio: scena.querySelector(".coperchio"),
    dietro: scena.querySelector(".pacco-dietro"),
    bagliore: scena.querySelector(".bagliore"),
    onda: scena.querySelector(".onda"),
    lampo: scena.querySelector(".lampo"),
    riflesso: scena.querySelector(".riflesso i"),
  };
  const centroScena = (fy) => {
    const r = scena.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height * fy];
  };

  /** La sequenza completa. Risolve quando il nome è tutto scritto e lei ha finito di festeggiare. */
  async function sequenza() {
    // 1) Il pacco trema sempre più forte e dalla fessura filtra la luce
    fase("scuote");
    sezione.dataset.titolo = "apertura";
    vibra(40);
    anima(pacco, tremolio(), { duration: 1000, easing: "linear", fill: "forwards" });
    anima(el.bagliore, [
      { opacity: 0, transform: "scale(.5)" },
      { opacity: 0.6, transform: "scale(.95)", offset: 0.55 },
      { opacity: 1, transform: "scale(1.3)" },
    ], { duration: 1000, easing: "ease-in", fill: "forwards" });
    await attendi(1000);

    // 2) Scoppio: lampo, onda d'urto, coperchio in arco, coriandoli, lei salta fuori a molla
    fase("salta");
    sezione.dataset.lista = "si";
    vibra([25, 40, 35]);
    anima(el.lampo, [{ opacity: 0 }, { opacity: 0.95, offset: 0.14 }, { opacity: 0 }], { duration: 520, easing: "ease-out", fill: "forwards" });
    anima(el.onda, [{ opacity: 0.95, transform: "scale(.2)" }, { opacity: 0, transform: "scale(4.4)" }], { duration: 850, easing: "cubic-bezier(.1,.7,.3,1)", fill: "forwards" });
    anima(el.bagliore, [{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" });
    anima(el.coperchio, [
      { transform: "translate(0,0) rotate(0)", opacity: 1, easing: "cubic-bezier(.2,.85,.4,1)" },
      { transform: "translate(-14%,-270%) rotate(-24deg)", opacity: 1, offset: 0.3, easing: "cubic-bezier(.4,0,.9,.6)" },
      { transform: "translate(-52%,-150%) rotate(-80deg)", opacity: 1, offset: 0.58, easing: "cubic-bezier(.5,0,.9,.5)" },
      { transform: "translate(-120%,520%) rotate(-210deg)", opacity: 0 },
    ], { duration: 1150, fill: "forwards" });
    anima(pacco, [
      { transform: "scale(1.14,.84)" }, { transform: "scale(.93,1.13)", offset: 0.35 },
      { transform: "scale(1.03,.97)", offset: 0.7 }, { transform: "scale(1,1)" },
    ], { duration: 520, easing: "ease-out", fill: "forwards" });
    for (const caduta of [pacco, el.dietro]) {
      anima(caduta, [{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(140%)", opacity: 0 }],
        { duration: 650, delay: 520, easing: "cubic-bezier(.5,0,.9,.5)", fill: "forwards" });
    }
    const [x, y] = centroPacco();
    coriandoli.scoppia(x, y, 120);
    const r = scena.getBoundingClientRect();
    setTimeout(() => { coriandoli.scoppia(r.left + r.width * 0.1, r.top + r.height * 0.7, 45); coriandoli.scoppia(r.left + r.width * 0.9, r.top + r.height * 0.7, 45); }, 180);
    anima(el.collega, molla(78, 0), { duration: 1300, easing: "linear", fill: "forwards" });
    // piccola spinta della "camera" e leggero dondolio mentre legge
    anima(scena, [{ scale: 1 }, { scale: 1.045 }], { duration: 4200, delay: 700, easing: "ease-in-out", fill: "forwards" });
    anima(el.respiro, [
      { rotate: "-1.1deg", translate: "-0.3% 0" },
      { rotate: "1.2deg", translate: "0.3% -0.4%" },
    ], { duration: 1500, delay: 1150, direction: "alternate", iterations: Infinity, easing: "ease-in-out", fill: "forwards" });
    await attendi(1350);

    // 3) Legge la lista
    fase("legge");
    await attendi(1500);

    // 4) Alza gli occhi verso chi guarda, con un piccolo sobbalzo
    fase("alza");
    mostraFrame("b");
    anima(el.respiro, [{ scale: 1 }, { scale: 1.05, offset: 0.35 }, { scale: 0.995, offset: 0.7 }, { scale: 1 }], { duration: 440, easing: "ease-out", fill: "none" });
    await attendi(1000);

    // 5) Gira la lista: C dura pochissimo, poi D con un colpetto
    fase("gira");
    sezione.dataset.titolo = "fine";
    mostraFrame("c");
    await attendi(130);
    mostraFrame("d");
    anima(el.respiro, [{ scale: 1 }, { scale: 1.035 }, { scale: 1 }], { duration: 320, easing: "cubic-bezier(.2,1.6,.4,1)", fill: "none" });
    const [px, py] = centroScena(0.55);
    coriandoli.scoppia(px, py, 26);
    await attendi(390);

    // 6) Il nome si scrive a mano, poi un riflesso di luce passa sul foglio
    fase("scrive");
    adattaNome();
    mostraNome(true);
    await attendi(durataScrittura);
    testoNome.classList.add("scritto");
    anima(el.riflesso, [{ transform: "translateX(0) skewX(-20deg)" }, { transform: "translateX(560%) skewX(-20deg)" }], { duration: 950, easing: "ease-in-out", fill: "forwards" });

    // 7) Saltello di gioia e coriandoli finali
    fase("fine");
    vibra([15, 30, 15]);
    anima(el.collega, [
      { transform: "translateY(0) scale(1,1)", easing: "ease-in-out" },
      { transform: "translateY(2.5%) scale(1.03,.96)", offset: 0.2, easing: "ease-out" },
      { transform: "translateY(-6%) scale(.97,1.05)", offset: 0.5, easing: "ease-in" },
      { transform: "translateY(0) scale(1.03,.97)", offset: 0.78, easing: "ease-out" },
      { transform: "translateY(0) scale(1,1)" },
    ], { duration: 760, fill: "forwards" });
    const f = scena.getBoundingClientRect();
    coriandoli.scoppia(f.left + f.width / 2, f.top + f.height * 0.55, 70);
    await attendi(500);
  }

  return { preparaNome, adattaNome, sequenza, finaleSubito, mostraFrame, movimentoRidotto };
}
