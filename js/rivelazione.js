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

  /** La sequenza completa. Risolve quando il nome è tutto scritto. */
  async function sequenza() {
    fase("scuote");
    sezione.dataset.titolo = "apertura";
    vibra(30);
    await attendi(800);

    fase("salta");
    sezione.dataset.lista = "si";
    const [x, y] = centroPacco();
    coriandoli.scoppia(x, y, 130);
    vibra([20, 40, 30]);
    await attendi(1250);

    fase("legge"); // fotogramma A: la legge per un istante
    await attendi(1500);

    fase("alza"); // B: alza gli occhi verso chi guarda
    mostraFrame("b");
    await attendi(1000);

    fase("gira"); // C dura pochissimo, poi D
    sezione.dataset.titolo = "fine";
    mostraFrame("c");
    await attendi(130);
    mostraFrame("d");
    await attendi(380);

    fase("scrive");
    adattaNome();
    mostraNome(true);
    await attendi(durataScrittura);
    testoNome.classList.add("scritto");
    fase("fine");
    const r = scena.getBoundingClientRect();
    coriandoli.scoppia(r.left + r.width / 2, r.top + r.height * 0.55, 60);
  }

  return { preparaNome, adattaNome, sequenza, finaleSubito, mostraFrame, movimentoRidotto };
}
