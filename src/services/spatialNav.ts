import { markRuntimeDpadUsed } from './deviceProfile';

/**
 * Smart 2D Geometric Spatial Navigation & Universal Mouse / Air Mouse / Projector Remote Engine
 * for Android TV D-Pad Remotes, Projector Mouse Mode, Air Mice, USB/Bluetooth Mice, Keyboards & Touchscreens.
 * Uses preventScroll + single-owner rAF container-isolated scrolling so the viewport NEVER shifts or twitches!
 */

declare global {
  interface Window {
    __cinemaHandleDpad?: (key: string) => boolean;
    __cinemaHandleDpadEnter?: () => boolean;
    __cinemaOnMouseHover?: (normX: number, normY: number) => void;
    __cinemaEnsureClickAt?: (normX: number, normY: number) => string;
    __cinemaOnMouseWheel?: (normX: number, normY: number, vScroll: number, hScroll: number) => void;
    __cinemaCustomDpadHandler?: ((key: string) => boolean) | null;
    __cinemaCustomDpadEnterHandler?: (() => boolean) | null;
  }
}

export const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [role="button"]:not([disabled]), [tabindex="0"]:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

export function isElementVisible(el: HTMLElement): boolean {
  if (!el || !el.isConnected || el.hidden) return false;
  // Fast layout check before calling expensive getComputedStyle
  const rect = el.getBoundingClientRect();
  if (rect.width <= 4 || rect.height <= 4) return false;
  const style = window.getComputedStyle(el);
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    style.pointerEvents !== 'none' &&
    parseFloat(style.opacity || '1') >= 0.05
  );
}

let currentHighlightedEl: HTMLElement | null = null;
let lastFocusedCoords: { cx: number; cy: number; scope: Element | Document } | null = null;

export function highlightFocusableElement(el: HTMLElement | null) {
  if (currentHighlightedEl && currentHighlightedEl !== el) {
    currentHighlightedEl.removeAttribute('data-cinema-focused');
  }
  currentHighlightedEl = el;
  if (el && el.isConnected) {
    el.setAttribute('data-cinema-focused', 'true');
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      lastFocusedCoords = {
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
        scope: el.closest('[data-modal-scope="true"]') || document,
      };
    }
  }
}

/**
 * Checks if an element inside a horizontal scroll container (.overflow-x-auto)
 * is currently visible within that container's horizontal viewport.
 */
function hasHorizontalScrollClass(el: HTMLElement): boolean {
  const cls = el.classList;
  return cls.contains('overflow-x-auto') || cls.contains('overflow-x-scroll');
}

function hasVerticalScrollClass(el: HTMLElement): boolean {
  const cls = el.classList;
  return cls.contains('overflow-y-auto') || cls.contains('overflow-y-scroll');
}

function isHorizontallyInContainerView(el: HTMLElement): boolean {
  const elRect = el.getBoundingClientRect();
  let parent = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    if (parent.scrollWidth > parent.clientWidth + 8) {
      let isHoriz = hasHorizontalScrollClass(parent);
      if (!isHoriz) {
        const style = window.getComputedStyle(parent);
        isHoriz = style.overflowX === 'auto' || style.overflowX === 'scroll';
      }
      if (isHoriz) {
        const pRect = parent.getBoundingClientRect();
        return elRect.right > pRect.left + 6 && elRect.left < pRect.right - 6;
      }
    }
    parent = parent.parentElement;
  }
  return elRect.right > 0 && elRect.left < window.innerWidth;
}

function getHorizontalScrollParent(el: HTMLElement): HTMLElement | null {
  let parent = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    if (parent.scrollWidth > parent.clientWidth + 4) {
      if (hasHorizontalScrollClass(parent)) return parent;
      const style = window.getComputedStyle(parent);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        return parent;
      }
    }
    parent = parent.parentElement;
  }
  return null;
}

function getNavRowGroup(el: HTMLElement): HTMLElement | null {
  return el.closest<HTMLElement>('[data-nav-row]') || getHorizontalScrollParent(el);
}

let activeVertScrollRaf = 0;
let activeHorizScrollRaf = 0;
let activeHorizTarget: HTMLElement | null = null;
let prevHorizSnapValue = '';

function cancelVertScrollAnim() {
  if (activeVertScrollRaf) {
    cancelAnimationFrame(activeVertScrollRaf);
    activeVertScrollRaf = 0;
  }
}

function cancelHorizScrollAnim() {
  if (activeHorizScrollRaf) {
    cancelAnimationFrame(activeHorizScrollRaf);
    activeHorizScrollRaf = 0;
  }
  if (activeHorizTarget) {
    activeHorizTarget.style.scrollSnapType = prevHorizSnapValue;
    activeHorizTarget = null;
    prevHorizSnapValue = '';
  }
}

function animateWindowScrollTop(targetTop: number, durationMs = 170) {
  cancelVertScrollAnim();
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const clampedTarget = Math.max(0, Math.min(maxScroll, Math.round(targetTop)));
  const startTop = window.scrollY;
  const delta = clampedTarget - startTop;
  if (Math.abs(delta) < 2) return;

  const startTime = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - startTime) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    window.scrollTo({ top: Math.round(startTop + delta * eased), left: 0, behavior: 'auto' });
    if (t < 1) {
      activeVertScrollRaf = requestAnimationFrame(step);
    } else {
      activeVertScrollRaf = 0;
    }
  };
  activeVertScrollRaf = requestAnimationFrame(step);
}

function animateContainerScrollTop(container: HTMLElement, targetTop: number, durationMs = 150) {
  cancelVertScrollAnim();
  const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
  const clampedTarget = Math.max(0, Math.min(maxScroll, Math.round(targetTop)));
  const startTop = container.scrollTop;
  const delta = clampedTarget - startTop;
  if (Math.abs(delta) < 2) return;

  const startTime = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - startTime) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    container.scrollTop = Math.round(startTop + delta * eased);
    if (t < 1) {
      activeVertScrollRaf = requestAnimationFrame(step);
    } else {
      activeVertScrollRaf = 0;
    }
  };
  activeVertScrollRaf = requestAnimationFrame(step);
}

function animateHorizScrollLeft(container: HTMLElement, targetLeft: number, durationMs = 150) {
  cancelHorizScrollAnim();
  const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
  const clampedTarget = Math.max(0, Math.min(maxScroll, Math.round(targetLeft)));
  const startLeft = container.scrollLeft;
  const delta = clampedTarget - startLeft;
  if (Math.abs(delta) < 2) return;

  activeHorizTarget = container;
  prevHorizSnapValue = container.style.scrollSnapType;
  container.style.scrollSnapType = 'none';

  const startTime = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - startTime) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    container.scrollLeft = Math.round(startLeft + delta * eased);
    if (t < 1) {
      activeHorizScrollRaf = requestAnimationFrame(step);
    } else {
      if (activeHorizTarget === container) {
        container.style.scrollSnapType = prevHorizSnapValue;
        activeHorizTarget = null;
        prevHorizSnapValue = '';
      }
      activeHorizScrollRaf = 0;
    }
  };
  activeHorizScrollRaf = requestAnimationFrame(step);
}

function getSafeViewportMargins(): { top: number; bottom: number } {
  let top = 104;
  let bottom = 28;
  try {
    const header = document.querySelector('header');
    if (header) {
      const hr = header.getBoundingClientRect();
      if (hr.height > 20 && hr.top <= 4 && hr.bottom > 40) {
        top = Math.max(top, Math.ceil(hr.bottom) + 16);
      }
    }
    const bottomNav = document.querySelector<HTMLElement>('nav[data-nav-row="bottom-nav"]');
    if (bottomNav && bottomNav.offsetHeight > 0) {
      bottom = Math.max(bottom, bottomNav.offsetHeight + 16);
    }
  } catch {
    // keep defaults
  }
  return { top, bottom };
}

/**
 * Safely scroll an element into view inside its horizontal carousel or vertical scroll container
 * using single-owner cancelable rAF animation so rapid Up/Down remote presses NEVER jitter or bounce!
 */
export function scrollElementIntoViewSafe(el: HTMLElement) {
  if (!el) return;

  // 1. Horizontal scroll: find nearest horizontal scroll container (.overflow-x-auto)
  const horizParent = getHorizontalScrollParent(el);
  if (horizParent) {
    const parentRect = horizParent.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const pad = 20;
    if (elRect.left < parentRect.left + pad || elRect.right > parentRect.right - pad) {
      const offsetLeft = elRect.left - parentRect.left + horizParent.scrollLeft;
      const targetScrollLeft = offsetLeft - horizParent.clientWidth / 2 + elRect.width / 2;
      animateHorizScrollLeft(horizParent, targetScrollLeft);
    }
  }

  // 2. Vertical scroll: check if inside a vertical modal scroll container or main window
  const elRect = el.getBoundingClientRect();
  let vertContainer: HTMLElement | null = el.parentElement;
  while (
    vertContainer &&
    vertContainer !== document.body &&
    vertContainer !== document.documentElement
  ) {
    if (vertContainer.scrollHeight > vertContainer.clientHeight + 4) {
      if (hasVerticalScrollClass(vertContainer)) break;
      const style = window.getComputedStyle(vertContainer);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        break;
      }
    }
    vertContainer = vertContainer.parentElement;
  }

  if (
    vertContainer &&
    vertContainer !== document.body &&
    vertContainer !== document.documentElement
  ) {
    const cRect = vertContainer.getBoundingClientRect();
    const pad = 36;
    if (elRect.top < cRect.top + pad) {
      const target = vertContainer.scrollTop + (elRect.top - cRect.top - pad);
      animateContainerScrollTop(vertContainer, target);
    } else if (elRect.bottom > cRect.bottom - pad) {
      const target = vertContainer.scrollTop + (elRect.bottom - cRect.bottom + pad);
      animateContainerScrollTop(vertContainer, target);
    }
  } else {
    const { top: topMargin, bottom: bottomMargin } = getSafeViewportMargins();
    const safeBottom = window.innerHeight - bottomMargin;
    const availH = Math.max(120, safeBottom - topMargin);

    if (elRect.height >= availH) {
      // Tall element: align top cleanly with sticky header clearance
      if (Math.abs(elRect.top - topMargin) > 12) {
        animateWindowScrollTop(window.scrollY + (elRect.top - topMargin));
      }
    } else if (elRect.top < topMargin) {
      animateWindowScrollTop(window.scrollY + (elRect.top - topMargin - 12));
    } else if (elRect.bottom > safeBottom) {
      animateWindowScrollTop(window.scrollY + (elRect.bottom - safeBottom + 12));
    }
  }
}

function getActiveScopeRoot(): ParentNode {
  const modalSelectors = Array.from(
    document.querySelectorAll<HTMLElement>('[data-modal-scope="true"], .fixed.inset-0.z-50')
  ).filter(isElementVisible);

  if (modalSelectors.length > 0) {
    return modalSelectors[modalSelectors.length - 1];
  }
  return document;
}

function isDpadCandidate(el: HTMLElement): boolean {
  if (!isElementVisible(el)) return false;
  if (el.getAttribute('data-dpad-skip') === 'true') return false;
  if (el.closest('[data-dpad-skip="true"]')) return false;
  return true;
}

export function initSpatialNavigation(): () => void {
  let lastVertDpadTime = 0;
  let lastHorizDpadTime = 0;
  let lastDpadInteractionTime = 0;
  let lastNativeClickTime = 0;
  let lastClickedElement: HTMLElement | null = null;

  // Capture-phase click listener to track native clicks and block accidental hardware double-bounces (<175ms)
  const handleGlobalClickCapture = (e: MouseEvent) => {
    const now = Date.now();
    const target = e.target as HTMLElement | null;
    const focusable = target?.closest<HTMLElement>(FOCUSABLE_SELECTOR) || null;
    const interactive = focusable || target;

    if (
      interactive &&
      interactive === lastClickedElement &&
      now - lastNativeClickTime < 175 &&
      interactive.tagName.toLowerCase() !== 'input'
    ) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }

    lastNativeClickTime = now;
    lastClickedElement = interactive || null;
    if (focusable) {
      highlightFocusableElement(focusable);
    }
  };

  const handleGlobalFocusIn = (e: FocusEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && target !== document.body && target.tagName !== 'IFRAME') {
      const focusable = target.matches(FOCUSABLE_SELECTOR)
        ? target
        : target.closest<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusable) {
        highlightFocusableElement(focusable);
      }
    }
  };

  const navigateSpatial = (key: string): boolean => {
    if (
      key !== 'ArrowUp' &&
      key !== 'ArrowDown' &&
      key !== 'ArrowLeft' &&
      key !== 'ArrowRight'
    ) {
      return false;
    }

    markRuntimeDpadUsed(true);

    // Wake up any auto-hiding player controls whenever D-Pad is pressed
    window.dispatchEvent(new CustomEvent('cinema-dpad-activity', { detail: { key } }));

    // Allow custom D-Pad handler (e.g., Virtual Cursor or Seek Bar inside VideoPlayer) to intercept
    if (window.__cinemaCustomDpadHandler && window.__cinemaCustomDpadHandler(key)) {
      return true;
    }

    const now = Date.now();
    lastDpadInteractionTime = now;
    const isVert = key === 'ArrowUp' || key === 'ArrowDown';
    if (isVert) {
      if (now - lastVertDpadTime < 85) return true;
      lastVertDpadTime = now;
    } else {
      if (now - lastHorizDpadTime < 60) return true;
      lastHorizDpadTime = now;
    }

    const scopeRoot = getActiveScopeRoot();
    const candidates = Array.from(
      scopeRoot.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
    ).filter(isDpadCandidate);

    if (candidates.length === 0) return false;

    let active = document.activeElement as HTMLElement | null;
    if (
      (!active || active === document.body || active.tagName === 'IFRAME') &&
      currentHighlightedEl &&
      scopeRoot.contains(currentHighlightedEl) &&
      isElementVisible(currentHighlightedEl)
    ) {
      active = currentHighlightedEl;
    }

    // Handle interactive timeline seekbar with Left/Right D-Pad arrows!
    if (active && active.getAttribute('data-player-seekbar') === 'true') {
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        active.dispatchEvent(
          new CustomEvent('cinema-seekbar-step', {
            bubbles: true,
            detail: { direction: key === 'ArrowRight' ? 1 : -1 },
          })
        );
        return true;
      }
    }

    // Handle text inputs only when a physical keyboard is editing text, NEVER trap D-Pad Left/Right on TV/Projector remotes!
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      const inp = active as HTMLInputElement | HTMLTextAreaElement;
      const allowCaretTrap = inp.getAttribute('data-allow-arrow-caret') === 'true';
      const val = inp.value || '';
      if (allowCaretTrap && !inp.readOnly && val.length > 0) {
        if (key === 'ArrowLeft' && (inp.selectionStart ?? 0) > 0) {
          return false;
        }
        if (key === 'ArrowRight' && (inp.selectionEnd ?? 0) < val.length) {
          return false;
        }
      }
    }

    // If nothing is focused inside current scope (or focus element temporarily unmounted), restore nearest item in scope instead of resetting to #1
    if (
      !active ||
      !active.isConnected ||
      active === document.body ||
      active.tagName === 'IFRAME' ||
      !scopeRoot.contains(active) ||
      !isElementVisible(active)
    ) {
      let anchor: HTMLElement | null = null;
      if (lastFocusedCoords && lastFocusedCoords.scope === scopeRoot) {
        let bestDist = Infinity;
        for (const el of candidates) {
          const r = el.getBoundingClientRect();
          const d = Math.hypot(
            r.left + r.width / 2 - lastFocusedCoords.cx,
            r.top + r.height / 2 - lastFocusedCoords.cy
          );
          if (d < bestDist) {
            bestDist = d;
            anchor = el;
          }
        }
      }
      if (!anchor) {
        const visibleFirst = candidates.find(isHorizontallyInContainerView) || candidates[0];
        highlightFocusableElement(visibleFirst);
        visibleFirst.focus({ preventScroll: true });
        scrollElementIntoViewSafe(visibleFirst);
        return true;
      }
      active = anchor;
    }

    const curRect = active.getBoundingClientRect();
    const curX = curRect.left + curRect.width / 2;
    const curY = curRect.top + curRect.height / 2;
    const curRowGroup = getNavRowGroup(active);

    // ──────── HORIZONTAL NAVIGATION (ArrowLeft / ArrowRight) ────────
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const isRight = key === 'ArrowRight';

      // Pass 1: Look for candidates in the EXACT SAME visual row or same [data-nav-row] / carousel container
      let bestSameRow: HTMLElement | null = null;
      let bestSameRowScore = Infinity;

      for (const el of candidates) {
        if (el === active) continue;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = cx - curX;
        const dy = Math.abs(cy - curY);

        if (isRight && dx <= 3) continue;
        if (!isRight && dx >= -3) continue;

        const elRowGroup = getNavRowGroup(el);
        const sameGroup = Boolean(curRowGroup && elRowGroup && curRowGroup === elRowGroup);
        const verticalOverlap =
          Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
        const minHeight = Math.min(curRect.height, r.height);
        const isSameVisualRow =
          sameGroup || verticalOverlap > Math.max(4, minHeight * 0.25) || dy <= minHeight * 0.55;

        if (!isSameVisualRow) continue;

        const distPrimary = Math.abs(dx);
        const score = distPrimary + dy * 1.5 - (sameGroup ? 25 : 0);
        if (score < bestSameRowScore) {
          bestSameRowScore = score;
          bestSameRow = el;
        }
      }

      if (bestSameRow) {
        highlightFocusableElement(bestSameRow);
        bestSameRow.focus({ preventScroll: true });
        scrollElementIntoViewSafe(bestSameRow);
        return true;
      }

      // Pass 2: Fallback for wrapped grids if no candidate in strict same row
      let bestFallback: HTMLElement | null = null;
      let bestFallbackScore = Infinity;

      for (const el of candidates) {
        if (el === active) continue;
        if (!isHorizontallyInContainerView(el)) continue;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = cx - curX;
        const dy = Math.abs(cy - curY);

        if (isRight && dx <= 4) continue;
        if (!isRight && dx >= -4) continue;
        if (dy > Math.max(curRect.height, r.height) * 0.9) continue;

        const score = Math.abs(dx) + dy * 4.0;
        if (score < bestFallbackScore) {
          bestFallbackScore = score;
          bestFallback = el;
        }
      }

      if (bestFallback) {
        highlightFocusableElement(bestFallback);
        bestFallback.focus({ preventScroll: true });
        scrollElementIntoViewSafe(bestFallback);
        return true;
      }

      return true;
    }

    // ──────── VERTICAL NAVIGATION (ArrowUp / ArrowDown) ────────
    const isDown = key === 'ArrowDown';

    interface VertCandidate {
      el: HTMLElement;
      r: DOMRect;
      cx: number;
      cy: number;
      vGap: number;
      inHorizView: boolean;
    }

    const rawVertCandidates: VertCandidate[] = [];

    for (const el of candidates) {
      if (el === active) continue;
      // Do not jump to another item inside the exact same horizontal single-row strip
      if (curRowGroup && curRowGroup === getNavRowGroup(el)) {
        const rCheck = el.getBoundingClientRect();
        const overlapY =
          Math.min(curRect.bottom, rCheck.bottom) - Math.max(curRect.top, rCheck.top);
        if (overlapY > 4) continue;
      }

      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dy = cy - curY;

      // Must not be in the same visual horizontal line
      const verticalOverlap =
        Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
      const minH = Math.min(curRect.height, r.height);
      if (verticalOverlap > minH * 0.45) continue;

      if (isDown && dy <= 4) continue;
      if (!isDown && dy >= -4) continue;

      const vGap = isDown
        ? Math.max(0, r.top - curRect.bottom)
        : Math.max(0, curRect.top - r.bottom);

      rawVertCandidates.push({
        el,
        r,
        cx,
        cy,
        vGap,
        inHorizView: isHorizontallyInContainerView(el),
      });
    }

    if (rawVertCandidates.length === 0) return true;

    // Prefer candidates that are currently visible inside their horizontal carousels
    const visibleVert = rawVertCandidates.filter((c) => c.inHorizView);
    const pool = visibleVert.length > 0 ? visibleVert : rawVertCandidates;

    // Nearest Row Band algorithm: find minimum vGap so we NEVER skip an entire row!
    let minVGap = Infinity;
    for (const c of pool) {
      if (c.vGap < minVGap) minVGap = c.vGap;
    }

    const rowBandTolerance = Math.max(46, curRect.height * 0.9);
    let bestVert: HTMLElement | null = null;
    let bestVertScore = Infinity;

    for (const c of pool) {
      const bandPenalty =
        c.vGap <= minVGap + rowBandTolerance ? 0 : (c.vGap - minVGap) * 6.5;

      const horizOverlap =
        Math.min(curRect.right, c.r.right) - Math.max(curRect.left, c.r.left);
      const edgeDistX =
        horizOverlap > 0
          ? 0
          : Math.min(
              Math.abs(c.r.left - curRect.right),
              Math.abs(c.r.right - curRect.left)
            );
      const centerDistX = Math.abs(c.cx - curX);

      const score = bandPenalty + c.vGap * 1.6 + edgeDistX * 1.1 + centerDistX * 0.35;
      if (score < bestVertScore) {
        bestVertScore = score;
        bestVert = c.el;
      }
    }

    if (bestVert) {
      highlightFocusableElement(bestVert);
      bestVert.focus({ preventScroll: true });
      scrollElementIntoViewSafe(bestVert);
      return true;
    }

    return true;
  };

  const triggerElementAction = (el: HTMLElement) => {
    highlightFocusableElement(el);

    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      (el as HTMLInputElement).readOnly = false;
      el.focus();
      el.click();
      scrollElementIntoViewSafe(el);
      try {
        if ((window as any).AndroidCinemaBridge && typeof (window as any).AndroidCinemaBridge.showKeyboard === 'function') {
          (window as any).AndroidCinemaBridge.showKeyboard();
        }
      } catch (e) {}
      window.dispatchEvent(
        new CustomEvent('cinema-input-focus', {
          detail: { target: el, source: 'dpad-enter' },
        })
      );
      return;
    }

    if (el.tagName === 'SELECT') {
      el.focus();
      el.click();
      return;
    }

    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    el.focus({ preventScroll: true });
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy })
    );
    el.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy })
    );
    el.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy })
    );
    el.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy })
    );
    el.click();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight'
    ) {
      const handled = navigateSpatial(e.key);
      if (handled) {
        e.preventDefault();
      }
      return;
    }

    if (e.key === 'Enter') {
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        window.dispatchEvent(
          new CustomEvent('cinema-input-focus', {
            detail: { target: active, source: 'keyboard-enter' },
          })
        );
        try {
          if ((window as any).AndroidCinemaBridge && typeof (window as any).AndroidCinemaBridge.showKeyboard === 'function') {
            (window as any).AndroidCinemaBridge.showKeyboard();
          }
        } catch {}
        return;
      }
      if (window.__cinemaCustomDpadEnterHandler && window.__cinemaCustomDpadEnterHandler()) {
        e.preventDefault();
        return;
      }
      if (active && active !== document.body && active.tagName !== 'IFRAME') {
        e.preventDefault();
        triggerElementAction(active);
        return;
      }
    }
  };

  // Expose D-Pad handlers for Android MainActivity bridge
  window.__cinemaHandleDpad = (key: string) => {
    window.dispatchEvent(new CustomEvent('cinema-dpad-activity', { detail: { key } }));
    return navigateSpatial(key);
  };

  window.__cinemaHandleDpadEnter = () => {
    window.dispatchEvent(new CustomEvent('cinema-dpad-activity', { detail: { key: 'Enter' } }));

    if (window.__cinemaCustomDpadEnterHandler && window.__cinemaCustomDpadEnterHandler()) {
      return true;
    }

    const scopeRoot = getActiveScopeRoot();
    let active = document.activeElement as HTMLElement | null;
    if (
      (!active || active === document.body || active.tagName === 'IFRAME') &&
      currentHighlightedEl &&
      scopeRoot.contains(currentHighlightedEl) &&
      isElementVisible(currentHighlightedEl)
    ) {
      active = currentHighlightedEl;
    }

    if (
      !active ||
      active === document.body ||
      active.tagName === 'IFRAME' ||
      !scopeRoot.contains(active)
    ) {
      const candidates = Array.from(
        scopeRoot.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter(isDpadCandidate);
      if (candidates.length > 0) {
        triggerElementAction(candidates[0]);
        return true;
      }
      return false;
    }

    triggerElementAction(active);
    return true;
  };

  // Expose Mouse / Air Mouse / Projector Mouse Mode Hover Handler
  window.__cinemaOnMouseHover = (normX: number, normY: number) => {
    const clientX = Math.round(normX * window.innerWidth);
    const clientY = Math.round(normY * window.innerHeight);

    // Wake up any auto-hiding player controls
    window.dispatchEvent(
      new MouseEvent('mousemove', { clientX, clientY, bubbles: true })
    );

    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      return;
    }

    const elAtPoint = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    if (!elAtPoint) return;

    // If hovering over an embedded player iframe, notify the iframe to wake up its internal controls
    if (elAtPoint.tagName === 'IFRAME') {
      const iframe = elAtPoint as HTMLIFrameElement;
      const rect = iframe.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const subX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const subY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
        try {
          iframe.contentWindow?.postMessage(
            { __cinemaCmd: 'hoverAt', normX: subX, normY: subY },
            '*'
          );
        } catch {
          // ignore
        }
      }
      return;
    }

    const focusable = elAtPoint.closest<HTMLElement>(FOCUSABLE_SELECTOR);
    if (focusable && isElementVisible(focusable)) {
      highlightFocusableElement(focusable);
      if (
        focusable !== active &&
        focusable.tagName !== 'INPUT' &&
        focusable.tagName !== 'TEXTAREA'
      ) {
        focusable.focus({ preventScroll: true });
      }
    }
  };

  // Expose Guaranteed Click Handler for Mouse / Air Mouse / Projector Mouse Mode
  window.__cinemaEnsureClickAt = (normX: number, normY: number): string => {
    const clientX = Math.round(normX * window.innerWidth);
    const clientY = Math.round(normY * window.innerHeight);

    // Wake up player controls
    window.dispatchEvent(
      new MouseEvent('mousemove', { clientX, clientY, bubbles: true })
    );

    const target = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    if (!target) return 'none';

    // NEVER synthesize clicks on modal backdrop overlays (prevents modal from instantly closing upon opening!)
    if (
      target.getAttribute('data-modal-scope') === 'true' ||
      target.getAttribute('data-modal-backdrop') === 'true' ||
      target.classList.contains('bg-black/85') ||
      target.classList.contains('bg-black/80')
    ) {
      return 'backdrop_ignored';
    }

    // If native click already fired within the last 220ms, skip duplicate click!
    if (Date.now() - lastNativeClickTime < 220) {
      return 'already_clicked';
    }

    // If clicking on an embedded player <iframe> (e.g., Rezka, Ashdi, Videasy, VidLink),
    // forward the exact relative coordinates into our injected iframe DocumentStart script!
    if (target.tagName === 'IFRAME') {
      const iframe = target as HTMLIFrameElement;
      const rect = iframe.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const subX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const subY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
        try {
          iframe.contentWindow?.postMessage(
            { __cinemaCmd: 'clickAt', normX: subX, normY: subY },
            '*'
          );
        } catch {
          // ignore
        }
        lastNativeClickTime = Date.now();
      }
      return 'iframe';
    }

    const focusable = target.closest<HTMLElement>(FOCUSABLE_SELECTOR);
    const interactive = focusable || target;

    // Handle seekbar click at exact horizontal position
    if (interactive.getAttribute('data-player-seekbar') === 'true') {
      const rect = interactive.getBoundingClientRect();
      if (rect.width > 0) {
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        interactive.dispatchEvent(
          new CustomEvent('cinema-seekbar-click-ratio', {
            bubbles: true,
            detail: { ratio },
          })
        );
        lastNativeClickTime = Date.now();
        lastClickedElement = interactive;
        return 'clicked';
      }
    }

    // Dispatch click with exact clientX/clientY coordinates (only highlight actual focusable controls)
    if (focusable) {
      highlightFocusableElement(focusable);
    }

    if (interactive.tagName === 'INPUT' || interactive.tagName === 'TEXTAREA') {
      (interactive as HTMLInputElement).readOnly = false;
      interactive.focus();
      interactive.click();
      try {
        if ((window as any).AndroidCinemaBridge && typeof (window as any).AndroidCinemaBridge.showKeyboard === 'function') {
          (window as any).AndroidCinemaBridge.showKeyboard();
        }
      } catch (e) {}
      window.dispatchEvent(new CustomEvent('cinema-input-focus', { detail: { target: interactive } }));
      return 'clicked';
    }

    if (interactive.tagName === 'SELECT') {
      interactive.focus();
      interactive.click();
      return 'clicked';
    }

    interactive.focus({ preventScroll: true });
    target.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      })
    );
    target.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      })
    );
    target.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      })
    );
    target.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      })
    );
    target.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      })
    );
    return 'clicked';
  };

  // Expose Mouse Wheel Handler for horizontal carousels & vertical containers
  window.__cinemaOnMouseWheel = (
    normX: number,
    normY: number,
    vScroll: number,
    hScroll: number
  ) => {
    const clientX = Math.round(normX * window.innerWidth);
    const clientY = Math.round(normY * window.innerHeight);
    const target = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    if (!target) return;

    const horizParent = getHorizontalScrollParent(target);
    if (horizParent && (Math.abs(hScroll) > 0.05 || Math.abs(vScroll) > 0.05)) {
      const delta = Math.abs(hScroll) > Math.abs(vScroll) ? hScroll : -vScroll;
      horizParent.scrollBy({ left: delta * 150, behavior: 'smooth' });
      return;
    }

    let vertContainer: HTMLElement | null = target;
    while (
      vertContainer &&
      vertContainer !== document.body &&
      vertContainer !== document.documentElement
    ) {
      const style = window.getComputedStyle(vertContainer);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        vertContainer.scrollHeight > vertContainer.clientHeight + 4
      ) {
        vertContainer.scrollBy({ top: -vScroll * 140, behavior: 'smooth' });
        return;
      }
      vertContainer = vertContainer.parentElement;
    }

    window.scrollBy({ top: -vScroll * 160, left: 0, behavior: 'smooth' });
  };

  // Standard DOM pointermove also highlights focusable elements under a desktop/USB mouse (ignoring stray jitter during D-Pad use)
  let lastDomMove = 0;
  let lastPointerX = -1;
  let lastPointerY = -1;
  const handlePointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const now = Date.now();
    if (now - lastDpadInteractionTime < 420) return;
    if (now - lastDomMove < 35) return;
    const moved = Math.hypot(e.clientX - lastPointerX, e.clientY - lastPointerY);
    if (lastPointerX >= 0 && moved < 6) return;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    lastDomMove = now;

    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;

    const target = e.target as HTMLElement | null;
    const focusable = target?.closest<HTMLElement>(FOCUSABLE_SELECTOR);
    if (focusable && isElementVisible(focusable)) {
      highlightFocusableElement(focusable);
      if (
        focusable !== active &&
        focusable.tagName !== 'INPUT' &&
        focusable.tagName !== 'TEXTAREA'
      ) {
        focusable.focus({ preventScroll: true });
      }
    }
  };

  const handleUserScrollInterrupt = (e: Event) => {
    cancelVertScrollAnim();
    cancelHorizScrollAnim();
    if (e.type === 'pointerdown' && (e as PointerEvent).pointerType === 'touch') {
      markRuntimeDpadUsed(false);
    }
  };

  window.addEventListener('click', handleGlobalClickCapture, true);
  window.addEventListener('focusin', handleGlobalFocusIn, true);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('pointermove', handlePointerMove, { passive: true });
  window.addEventListener('pointerdown', handleUserScrollInterrupt, { passive: true });
  window.addEventListener('wheel', handleUserScrollInterrupt, { passive: true });

  return () => {
    cancelVertScrollAnim();
    cancelHorizScrollAnim();
    window.removeEventListener('click', handleGlobalClickCapture, true);
    window.removeEventListener('focusin', handleGlobalFocusIn, true);
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerdown', handleUserScrollInterrupt);
    window.removeEventListener('wheel', handleUserScrollInterrupt);
    delete window.__cinemaHandleDpad;
    delete window.__cinemaHandleDpadEnter;
    delete window.__cinemaOnMouseHover;
    delete window.__cinemaEnsureClickAt;
    delete window.__cinemaOnMouseWheel;
  };
}
