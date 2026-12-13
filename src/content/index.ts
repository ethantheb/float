import type { Message } from '../shared/messages';
import { applyAppearance, loadSettings, onSettingsChanged } from '../shared/settings';
import { createHost, type Sizer, sizer } from '../ui/host';
import { Palette } from '../ui/palette';

/**
 * Announced by each copy of this script as it starts. Copies meet when one is injected on demand
 * (the tab loaded before the extension, or hadn't finished loading) and the declared one runs later,
 * or when the extension is reloaded or updated under the page. A copy still connected to the
 * extension cancels the event and keeps the page; an orphaned one hands it over.
 */
const TAKEOVER = 'float:takeover';

/** Events that must not reach the page while the palette has them (e.g. YouTube's `k` hotkey). */
const ISOLATED = [
  'keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'paste', 'copy', 'cut',
  'compositionstart', 'compositionupdate', 'compositionend', 'focusin', 'focusout',
  'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
];
const stop = (e: Event) => e.stopPropagation();

type Toggle = Extract<Message, { type: 'toggle' }>;

let host: HTMLElement | undefined;
let palette: Palette | undefined;
let previousFocus: HTMLElement | null = null;
/** Whether it showed a focus ring: a focus() right after a key press (Esc) would draw one on any element. */
let previousFocusVisible = false;
/** An Esc reached the palette since the input last lost focus to nowhere. */
let escaped = false;
let open = false;
/** Keeps the palette one size while open, whatever the zoom and display scale. */
let sizing: Sizer | undefined;
/** Live, so finding an open modal dialog doesn't scan the page. */
const dialogs = document.getElementsByTagName('dialog');

/** A modal dialog makes everything outside it inert, so the palette goes inside the topmost one. */
function place(): void {
  let parent: Element = document.documentElement;
  for (const d of dialogs) if (d.matches(':modal')) parent = d;
  if (host!.parentNode !== parent) parent.append(host!);
}

function build(): void {
  if (host) return;
  const created = createHost('closed');
  host = created.host;
  host.popover = 'manual'; // Top layer: above any page z-index, dialogs, and fullscreen elements.
  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  backdrop.addEventListener('mousedown', () => hide(false));
  created.root.append(backdrop);
  palette = new Palette(created.root, { page: false, onClose: (restoreFocus, to) => (restoreFocus ? hide(true) : blurred(to)) });
  // A page can't read its tab's zoom; the worker can. (Async, so an orphaned copy's throw becomes a rejection.)
  sizing = sizer(host, async () => chrome.runtime.sendMessage<Message, number>({ type: 'zoom' }));
  for (const type of ISOLATED) host.addEventListener(type, stop);
  host.addEventListener('keydown', (e) => (escaped ||= e.key === 'Escape'));
  document.documentElement.append(host);
  void loadSettings().then((s) => host && applyAppearance(host, s));
}

/** The focused element, inside shadow roots too (closed ones as well: only its host would keep no focus ring). */
function deepActiveElement(): HTMLElement | null {
  let a = document.activeElement as HTMLElement | null;
  for (;;) {
    const inner = a && chrome.dom.openOrClosedShadowRoot(a)?.activeElement;
    if (!inner) return a;
    a = inner as HTMLElement;
  }
}

/** Returns false if the palette couldn't keep focus (e.g. the page traps it), and is closed. */
function show({ results, zoom, edit, scope }: Toggle): boolean {
  build();
  if (!open) place();
  // Switching modes while open keeps the focus saved at the first open (now it's the palette's).
  const wasOpen = open;
  if (!wasOpen) {
    previousFocus = deepActiveElement();
    previousFocusVisible = !!previousFocus?.matches(':focus-visible');
  }
  open = true;
  sizing!.start(zoom);
  // One task: results render and the panel shows in the same frame.
  if (!wasOpen) host!.showPopover();
  palette!.open(results, edit, scope);
  // A focus trap takes focus straight back (the blur already closed it); an inert page never gives it.
  if (palette!.focused) {
    // Keyboard extensions like Vimium see only the focused host, not the input in our closed root:
    // an editable host makes them pass keys through. Set after focusing, or Vimium's "Don't let
    // pages steal the focus" setting takes the focus right back.
    host!.contentEditable = 'plaintext-only';
    return true;
  }
  hide(false);
  return false;
}

/** The input lost focus, to `to`. */
function blurred(to?: EventTarget | null): void {
  // Vimium handles Esc in an editable element by blurring it, and the page never sees the key.
  // Focus going nowhere while the window keeps it is that (or a page script's blur): act as Esc.
  // Focus moving into a frame also has no target here. The frame becomes the active element later
  // in this task (a cross-site one after even microtasks), so decide in the next.
  if (open && !to && document.hasFocus()) {
    escaped = false;
    setTimeout(() => {
      if (!open || palette!.focused) return;
      const a = document.activeElement;
      if (a && a !== document.body && a !== document.documentElement) return hide(false);
      // A page that blurs on Esc but lets the key through: the palette already went up a level.
      if (!escaped) palette!.escape();
      if (!open) return; // Esc at the top level closes.
      palette!.focus();
      if (!palette!.focused) hide(false);
    });
    return;
  }
  hide(false);
}

function hide(restoreFocus: boolean): void {
  // Hiding blurs the input, which re-enters here.
  if (!open) return;
  open = false;
  sizing!.stop();
  // The page may have removed the host (or the dialog holding it), which hides it.
  if (host!.matches(':popover-open')) host!.hidePopover();
  host!.removeAttribute('contenteditable');
  // Leave the dialog `place()` put it in: page code owns that subtree.
  if (host!.parentNode !== document.documentElement) document.documentElement.append(host!);
  palette!.reset();
  if (restoreFocus) previousFocus?.focus?.({ preventScroll: true, focusVisible: previousFocusVisible });
  previousFocus = null;
}

const onMessage = (msg: Message, _sender: chrome.runtime.MessageSender, sendResponse: (r: boolean) => void) => {
  if (msg.type !== 'toggle') return;
  // The same shortcut closes the palette; another one switches it to that mode.
  // Answers false when it couldn't show, so the worker opens the fallback.
  if (open && palette!.mode === (msg.edit ? 'edit' : (msg.scope ?? ''))) {
    hide(true);
    sendResponse(true);
  } else sendResponse(show(msg));
};

function onTakeover(e: Event): void {
  // Still connected (e.g. injected before the declared copy ran, maybe already open): keep the page.
  if (chrome.runtime?.id) return e.preventDefault();
  document.removeEventListener(TAKEOVER, onTakeover);
  sizing?.stop();
  host?.remove();
  host = undefined;
  open = false;
  try {
    chrome.runtime.onMessage.removeListener(onMessage);
  } catch {
    // Context already invalidated.
  }
}

/** Lays the palette out once, unpainted (show, layout, hide in one task), to set up fonts ahead of the first open. */
function warm(): void {
  if (!host?.isConnected || open) return;
  host.showPopover();
  palette!.warm();
  host.hidePopover();
}

function start(): void {
  chrome.runtime.onMessage.addListener(onMessage);
  document.addEventListener(TAKEOVER, onTakeover);
  onSettingsChanged(() => void loadSettings().then((s) => host && applyAppearance(host, s)));
  // Build the hidden palette while the page is idle so opening is just a visibility toggle,
  // then warm it up only when the page is idle again (no timeout: an open does this anyway).
  requestIdleCallback(
    () => {
      build();
      requestIdleCallback(warm);
    },
    { timeout: 3000 },
  );
}

if (document.dispatchEvent(new CustomEvent(TAKEOVER, { cancelable: true }))) start();
