import css from './palette.css';

/** Creates the `<float-root>` element with a styled shadow root to mount the palette into. */
export function createHost(mode: ShadowRootMode): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement('float-root');
  const root = host.attachShadow({ mode });
  try {
    // Constructed sheets aren't subject to the page's style-src CSP.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);
  }
  return { host, root };
}

export interface Sizer {
  /** Sizes the palette for the tab's `zoom` and follows changes until `stop`. */
  start(zoom: number): void;
  stop(): void;
  /** Reads the tab's zoom again. */
  measure(): void;
}

/**
 * Keeps the palette one size whatever the page zoom and display scale, by undoing the zoom.
 * A zoom and a move to a display with another scale both change `devicePixelRatio` (a move maybe
 * without a `resize`, hence the media query). Only the tab's zoom, which a move keeps, tells them
 * apart for sure; `getZoom` reads it, asynchronously.
 */
export function sizer(host: HTMLElement, getZoom: () => Promise<number>): Sizer {
  /** `devicePixelRatio` at 100% zoom. */
  let screenDpr = 1;
  /** `devicePixelRatio` and `innerWidth` as last seen. */
  let dpr = 1;
  let width = 0;
  let query: MediaQueryList | undefined;
  const set = (factor: number) => host.style.setProperty('--float-zoom', String(factor));
  const watch = () => {
    if (query) query.onchange = null;
    query = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    query.onchange = changed;
  };
  const measure = () => {
    const d = devicePixelRatio;
    getZoom().then((zoom) => {
      if (!zoom) return;
      screenDpr = d / zoom;
      set(screenDpr / devicePixelRatio);
    }, () => {});
  };
  function changed(): void {
    const d = devicePixelRatio;
    if (d === dpr) {
      width = innerWidth;
      return;
    }
    watch();
    // Until the tab's zoom says: a zoom keeps the viewport's device pixels, so undo it at once;
    // a move keeps its CSS pixels (roughly), and the palette's size with them.
    if (Math.abs(innerWidth * d - width * dpr) < Math.abs(innerWidth - width) * d) set(screenDpr / d);
    dpr = d;
    width = innerWidth;
    measure();
  }
  return {
    start(zoom) {
      dpr = devicePixelRatio;
      width = innerWidth;
      screenDpr = dpr / zoom;
      set(1 / zoom);
      watch();
      addEventListener('resize', changed);
    },
    stop() {
      if (query) query.onchange = null;
      query = undefined;
      removeEventListener('resize', changed);
    },
    measure,
  };
}
