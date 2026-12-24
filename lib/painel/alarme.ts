// Toque de pedido novo: feito aqui mesmo (sem arquivo de áudio), alto e repetido até alguém ver o pedido.

const DURACAO_CICLO = 2.4;
/** Ninguém no balcão: para sozinho para não tocar a noite inteira. O aviso continua na tela. */
export const LIMITE_ALARME_SEGUNDOS = 10 * 60;

/** Um ciclo do toque: duas campainhas de duas notas e três batidas subindo. Entre 2 e 4 kHz, onde o ouvido é mais sensível. */
export function gerarToque(taxa: number) {
  const amostras = new Float32Array(Math.floor(taxa * DURACAO_CICLO));
  const nota = (inicio: number, duracao: number, frequencia: number) => {
    const primeira = Math.floor(inicio * taxa);
    const total = Math.floor(duracao * taxa);
    for (let i = 0; i < total && primeira + i < amostras.length; i += 1) {
      const t = i / taxa;
      const borda = Math.min(1, t / 0.004, (duracao - t) / 0.01);
      const onda = Math.sin(2 * Math.PI * frequencia * t) + 0.5 * Math.sin(4 * Math.PI * frequencia * t);
      // tanh "achata" a onda: soa bem mais alto sem passar do volume máximo.
      amostras[primeira + i] = 0.95 * Math.tanh(4 * onda) * Math.max(0, borda);
    }
  };
  for (const inicio of [0, 0.7]) {
    for (let i = 0; i < 8; i += 1) nota(inicio + i * 0.065, 0.065, i % 2 ? 2637 : 2093);
  }
  for (const [i, frequencia] of [1568, 2093, 3136].entries()) nota(1.4 + i * 0.18, i === 2 ? 0.4 : 0.16, frequencia);
  return amostras;
}

let contexto: AudioContext | null = null;
let toque: AudioBuffer | null = null;
let tocando: AudioBufferSourceNode | null = null;
const ouvintes = new Set<() => void>();

function audio() {
  if (contexto) return contexto;
  if (typeof AudioContext === "undefined") return null;
  contexto = new AudioContext();
  contexto.onstatechange = () => ouvintes.forEach((avisar) => avisar());
  return contexto;
}

/** O navegador só deixa tocar som depois de um clique na página. */
export function audioLiberado() {
  return contexto === null || contexto.state === "running";
}

export function assinarAudio(avisar: () => void) {
  ouvintes.add(avisar);
  return () => void ouvintes.delete(avisar);
}

/** Prepara o áudio e o libera no primeiro clique ou tecla. Devolve a limpeza. */
export function prepararAudio() {
  const atual = audio();
  if (!atual) return () => undefined;
  const liberar = () => {
    if (atual.state !== "running") void atual.resume().catch(() => undefined);
  };
  liberar();
  ouvintes.forEach((avisar) => avisar());
  window.addEventListener("pointerdown", liberar);
  window.addEventListener("keydown", liberar);
  return () => {
    window.removeEventListener("pointerdown", liberar);
    window.removeEventListener("keydown", liberar);
  };
}

export function pararAlarme() {
  tocando?.stop();
  tocando?.disconnect();
  tocando = null;
}

/** Repete dentro do próprio áudio: continua no ritmo mesmo com a aba em segundo plano. */
export function tocarAlarme({ umaVez = false } = {}) {
  try {
    const atual = audio();
    if (!atual) return;
    pararAlarme();
    if (!toque) {
      const amostras = gerarToque(atual.sampleRate);
      toque = atual.createBuffer(1, amostras.length, atual.sampleRate);
      toque.copyToChannel(amostras, 0);
    }
    const fonte = atual.createBufferSource();
    fonte.buffer = toque;
    fonte.loop = !umaVez;
    fonte.connect(atual.destination);
    fonte.start();
    if (!umaVez) fonte.stop(atual.currentTime + LIMITE_ALARME_SEGUNDOS);
    tocando = fonte;
    if (atual.state !== "running") void atual.resume().catch(() => undefined);
  } catch {
    // Sem áudio disponível: o aviso na tela continua.
  }
}
