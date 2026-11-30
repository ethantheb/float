/** The sources the palette can be narrowed to (a chip in the bar), with their names. */
export const SCOPES = { tabs: 'Tabs', bookmarks: 'Bookmarks', history: 'History' } as const;
export type ScopeKey = keyof typeof SCOPES;

/** Favicon size in pixels (16px at up to 2x). */
export const ICON_PX = 32;

export type ResultKind = 'tab' | 'bookmark' | 'history' | 'chrome' | 'url' | 'search' | 'options' | 'setting' | 'scope' | 'note';

/** Editing a setting's text in the bar. */
export interface SettingEdit {
  key: string;
  /** Shown in the bar's chip while editing. */
  label: string;
  /** Current value, prefilled. */
  raw: string;
  placeholder: string;
  /** The color being edited, previewed as it's typed. */
  color?: string;
}

/** A row in the palette's options mode. */
export interface Setting {
  key: string;
  /** What Enter does: flip, step, edit text, open `url`, or open the submenu `key`. */
  control: 'toggle' | 'choice' | 'text' | 'link' | 'menu';
  /** Dimmed and inert; `help` says why. */
  disabled?: boolean;
  /** A submenu's name, shown in the bar's chip. */
  label?: string;
  /** Current value, shown on the right. */
  value: string;
  swatch?: string;
  /** Shown in the footer while the row is selected. */
  help: string;
  /** Enter edits this instead of stepping (e.g. a custom URL). */
  edit?: SettingEdit;
  /** Enter copies this to the clipboard before acting. */
  copy?: string;
}

export interface Result {
  kind: ResultKind;
  title: string;
  /** Muted text shown after the title. */
  sub: string;
  /** Target URL. For `search` results this is the query text. */
  url: string;
  /** For a `search` result from a bang: the site's search URL, opened directly. */
  target?: string;
  /** Favicon as base64 RGBA pixels (ICON_PX square), for kinds that show one. */
  icon?: string;
  tabId?: number;
  windowId?: number;
  /** For a `tab` result: the tab is pinned. */
  pinned?: boolean;
  setting?: Setting;
}

/** Where to open a non-tab result. */
export type Where = 'new' | 'current';

export type Message =
  // palette -> SW, answered with QueryResponse; `options` lists settings (or `menu`'s) instead,
  // `replace` (editing the page's URL) leaves out open tabs
  | { type: 'query'; id: number; text: string; options?: boolean; menu?: string; replace?: boolean; scope?: ScopeKey }
  | { type: 'older'; id: number; text: string; exclude: string[] } // palette -> SW, answered with QueryResponse
  | { type: 'open'; result: Result; where: Where; tabId?: number } // palette -> SW; `tabId`: the tab the fallback page edits
  | { type: 'set'; key: string; step?: number; value?: string } // palette -> SW, answered once saved
  | { type: 'close' } // palette page -> SW, answered with whether the tab was closed
  | { type: 'zoom' } // content script -> SW, answered with the sender tab's browser zoom factor
  // SW -> content script / palette page (answered with true). Carry the empty-query
  // results so the palette is complete in its first visible frame.
  // `edit`: the page's URL, to edit; Enter then changes the page.
  | { type: 'toggle'; results: Result[]; zoom: number; edit?: string; scope?: ScopeKey }
  | { type: 'focus'; tabId: number; results: Result[]; scope?: ScopeKey };

export interface QueryResponse {
  id: number;
  results: Result[];
  /** Few matches: worth asking for history older than the index (an `older` message). */
  more?: boolean;
  /** The query starts with this bang: the palette shows it as a chip once a space follows. */
  bang?: Bang;
}

export interface Bang {
  trigger: string;
  name: string;
}
