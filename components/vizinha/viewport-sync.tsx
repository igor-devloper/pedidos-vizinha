"use client";

import { useEffect } from "react";

/**
 * Teclado do celular sem cobrir o que a pessoa digita.
 *
 * O iOS Safari não encolhe a página quando o teclado abre: ele só encolhe a "janela visível"
 * (visualViewport). Por isso, painéis fixos (como o carrinho) e campos no meio da tela ficavam por baixo do teclado.
 * Este componente faz duas coisas, com um único ouvinte para o site todo:
 *  1. publica a janela visível em variáveis CSS (--vv-height, --vv-top, --kb-inset) e marca
 *     <html data-keyboard="open"> quando o teclado está aberto; os painéis fixos usam isso para caber acima do teclado;
 *  2. quando um campo ganha foco, espera o teclado terminar de subir e rola o campo para uma
 *     área visível (acima do teclado e abaixo de barras fixas), dentro da lista rolável mais próxima.
 */

const KEYBOARD_MIN_HEIGHT = 120;
const FIELD_PADDING = 24;

function isTextField(element: EventTarget | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) {
    return !["checkbox", "radio", "button", "submit", "range", "file", "color", "hidden"].includes(element.type);
  }
  return element.isContentEditable;
}

function scrollParent(element: HTMLElement) {
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight + 1) return node;
  }
  return null;
}

/** Altura (em px) de barras fixas coladas na base da janela visível, que também cobrem o campo. */
function fixedBottomBarHeight(visibleBottom: number) {
  let tallest = 0;
  document.querySelectorAll<HTMLElement>("[data-bottom-bar]").forEach((bar) => {
    const rect = bar.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom >= visibleBottom - 2) tallest = Math.max(tallest, rect.height);
  });
  return tallest;
}

function revealField(field: HTMLElement) {
  if (!document.contains(field)) return;
  const viewport = window.visualViewport;
  const visibleTop = viewport ? viewport.offsetTop : 0;
  const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  const rect = field.getBoundingClientRect();
  const scroller = scrollParent(field);
  const scrollerRect = scroller?.getBoundingClientRect();

  const top = Math.max(visibleTop, scrollerRect?.top ?? visibleTop) + FIELD_PADDING;
  const bottom = Math.min(visibleBottom, scrollerRect?.bottom ?? visibleBottom) - FIELD_PADDING;
  const usableBottom = bottom - (scroller ? 0 : fixedBottomBarHeight(visibleBottom));

  let delta = 0;
  if (rect.bottom > usableBottom) delta = rect.bottom - usableBottom;
  else if (rect.top < top) delta = rect.top - top;
  if (Math.abs(delta) < 2) return;

  const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  if (scroller) scroller.scrollBy({ top: delta, behavior });
  else window.scrollBy({ top: delta, behavior });
}

export function ViewportSync() {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    let frame = 0;

    const publish = () => {
      frame = 0;
      const height = viewport ? viewport.height : window.innerHeight;
      const top = viewport ? viewport.offsetTop : 0;
      const inset = Math.max(0, window.innerHeight - height - top);
      root.style.setProperty("--vv-height", `${Math.round(height)}px`);
      root.style.setProperty("--vv-top", `${Math.round(top)}px`);
      root.style.setProperty("--kb-inset", `${Math.round(inset)}px`);
      if (inset > KEYBOARD_MIN_HEIGHT) root.dataset.keyboard = "open";
      else delete root.dataset.keyboard;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(publish);
    };

    publish();
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);

    let settleTimer = 0;
    const onFocusIn = (event: FocusEvent) => {
      const field = event.target;
      if (!isTextField(field)) return;
      window.clearTimeout(settleTimer);

      // O teclado leva ~300 ms para subir. Espera a janela parar de mudar antes de rolar.
      let lastHeight = viewport?.height ?? 0;
      let stableSince = performance.now();
      const startedAt = stableSince;
      const check = () => {
        const now = performance.now();
        const height = viewport?.height ?? 0;
        if (height !== lastHeight) {
          lastHeight = height;
          stableSince = now;
        }
        if (now - stableSince > 120 || now - startedAt > 700) {
          revealField(field);
          return;
        }
        settleTimer = window.setTimeout(check, 40);
      };
      settleTimer = window.setTimeout(check, 60);
    };
    document.addEventListener("focusin", onFocusIn);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  return null;
}
