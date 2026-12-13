import { req } from '../lib/registry.mjs';
import { enterOptions, selectRow } from '../lib/helpers.mjs';

const DARK = 'rgb(28, 28, 28)';
const LIGHT = 'rgb(251, 251, 251)';
const panelColor = (view) => view.eval((root) => getComputedStyle(root.querySelector('.panel')).backgroundColor);
const prefer = (view, scheme) => view.page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
const waitColor = async (t, view, want) => {
  await t.waitFor(async () => (await panelColor(view)) === want, { what: `panel color ${want}` });
  t.equal(await panelColor(view), want);
};

/** The overlay on a page with other tabs (rows to move between), with motion allowed, counting the highlight's slides. */
async function rowsOverlay(t) {
  for (const n of [1, 2, 3]) await t.open(t.server.url(`/p/Other${n}`), { active: false });
  const { page, tabId } = await t.open(t.server.url('/p/Home'));
  // This machine may be set to reduce motion (R805 is that case).
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  const ov = await t.overlay(page);
  const open = async () => {
    await t.command('open-palette', tabId);
    await t.waitFor(() => ov.isOpen(), { what: 'overlay open' });
    await ov.waitRows((r) => r.length >= 4, 'rows');
  };
  await open();
  // Each slide starts a transition of the highlight's transform.
  await ov.eval((root) => {
    const hl = root.querySelector('.hl');
    hl.slides = 0;
    hl.addEventListener('transitionrun', () => hl.slides++);
  });
  return { page, ov, open };
}
const slides = (ov) => ov.eval((root) => root.querySelector('.hl').slides);
/** The highlight covers the selected row (not somewhere on its way there). */
const onSelected = (ov) =>
  ov.eval((root) => {
    const hl = root.querySelector('.hl').getBoundingClientRect();
    const row = root.querySelector('.row.selected')?.getBoundingClientRect();
    return !!row && Math.abs(hl.top - row.top) < 0.5 && Math.abs(hl.height - row.height) < 0.5;
  });
const selectedIndex = async (ov) => (await ov.rows()).findIndex((r) => r.selected);

req('R801', 'With Theme on Follow browser the palette follows the browser\'s light or dark mode; Light and Dark override it.', async (t) => {
  const v = await t.palettePage();
  // Follow browser (the default).
  await prefer(v, 'light');
  await waitColor(t, v, LIGHT);
  await prefer(v, 'dark');
  await waitColor(t, v, DARK);
  // Overrides win over the browser's mode.
  await t.settings({ theme: 'light' });
  await waitColor(t, v, LIGHT);
  await prefer(v, 'light');
  await t.settings({ theme: 'dark' });
  await waitColor(t, v, DARK);
  // Back to following it.
  await t.settings({ theme: 'auto' });
  await waitColor(t, v, LIGHT);
});

req('R802', 'A color override applies to an already-open palette without a reload.', async (t) => {
  const color = 'rgb(1, 2, 3)';
  // The palette page.
  const v = await t.palettePage();
  await v.page.evaluate(() => (window.sameDocument = true));
  t.notEqual(await panelColor(v), color);
  await t.settings({ colors: { bg: color } });
  await waitColor(t, v, color);
  t.equal(await v.page.evaluate(() => window.sameDocument), true, 'the page was not reloaded');
  await t.settings({ colors: {} });
  await t.waitFor(async () => (await panelColor(v)) !== color, { what: 'override removed' });

  // The overlay, while it is open.
  const { page, tabId } = await t.open(t.server.url('/p/Home'));
  const ov = await t.overlay(page);
  await t.command('open-palette', tabId);
  await t.waitFor(() => ov.isOpen(), { what: 'overlay open' });
  await t.settings({ colors: { bg: color } });
  await waitColor(t, ov, color);
  t.ok(await ov.isOpen(), 'still open');
});

req('R803', 'Blur webpage is off by default. Turning it on blurs the page behind the open overlay, and turning it off clears the blur.', async (t) => {
  const open = async (title) => {
    const { page, tabId } = await t.open(t.server.url(`/p/${title}`));
    const overlay = await t.overlay(page);
    await t.command('open-palette', tabId);
    await t.waitFor(() => overlay.isOpen(), { what: 'overlay open' });
    return overlay;
  };
  const toggleBlur = async (overlay) => {
    await enterOptions(overlay);
    await selectRow(overlay, 'Blur webpage');
    await overlay.press('Enter');
  };
  const blur = (overlay) => overlay.eval((root) => getComputedStyle(root.querySelector('.backdrop')).backdropFilter);

  const first = await open('Home');
  t.equal(await blur(first), 'none');
  await toggleBlur(first);
  await t.waitFor(async () => (await blur(first)) === 'blur(6px)', { what: 'webpage blur enabled' });

  const fresh = await open('Fresh');
  await t.waitFor(async () => (await blur(fresh)) === 'blur(6px)', { what: 'saved blur on a fresh page' });
  await toggleBlur(fresh);
  await t.waitFor(async () => (await blur(fresh)) === 'none', { what: 'webpage blur disabled' });
  t.ok(await fresh.isOpen(), 'the setting applies without closing the overlay');
});

req('R804', 'The selection highlight slides to a row selected with the arrow keys or the mouse and ends on it, but is on the selected row without sliding when the palette opens or new results replace the rows.', async (t) => {
  const { page, ov, open } = await rowsOverlay(t);
  t.ok(await onSelected(ov), 'on the first row as it opens');

  // The arrow keys.
  await ov.press('ArrowDown');
  await t.waitFor(async () => (await slides(ov)) === 1, { what: 'a slide' });
  await t.waitFor(() => onSelected(ov), { what: 'highlight on the selected row' });
  t.equal(await selectedIndex(ov), 1);

  // The mouse.
  const third = await ov.eval((root) => {
    const r = root.querySelectorAll('.row:not([hidden])')[2].getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(third.x, third.y);
  await t.waitFor(async () => (await slides(ov)) === 2, { what: 'a slide to the hovered row' });
  await t.waitFor(() => onSelected(ov), { what: 'highlight on the hovered row' });
  t.equal(await selectedIndex(ov), 2);

  // New results select their first row: the highlight is there at once.
  await ov.type('other');
  await ov.waitRows((r) => r[0]?.selected && r.some((x) => x.title.startsWith('Other')), 'results for "other"');
  t.ok(await onSelected(ov), 'on the first new row');
  t.equal(await slides(ov), 2, 'no slide for new results');

  // Reopening selects the first row: from the third, without a slide.
  await ov.press('ArrowDown', 'ArrowDown');
  await t.waitFor(async () => (await slides(ov)) === 4, { what: 'two more slides' });
  await ov.press('Escape');
  await t.waitFor(async () => !(await ov.isOpen()), { what: 'overlay closed' });
  await open();
  t.equal(await selectedIndex(ov), 0);
  t.ok(await onSelected(ov), 'on the first row as it reopens');
  t.equal(await slides(ov), 4, 'no slide as it reopened');
});

req('R805', 'With the system set to reduce motion, the selection highlight moves to the selected row without sliding.', async (t) => {
  const { page, ov } = await rowsOverlay(t);
  // Positive control: with motion allowed, it slides.
  await ov.press('ArrowDown');
  await t.waitFor(async () => (await slides(ov)) === 1, { what: 'a slide' });
  await t.waitFor(() => onSelected(ov), { what: 'highlight on the selected row' });

  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await ov.press('ArrowDown');
  t.ok(await onSelected(ov), 'already on the next row');
  await ov.press('ArrowUp');
  t.ok(await onSelected(ov), 'already back on the previous row');
  t.equal(await slides(ov), 1, 'no slides');
});

req('R806', 'With Animations on Follow system the selection highlight slides unless the system is set to reduce motion; On slides it even then, and Off never does.', async (t) => {
  const { page, ov } = await rowsOverlay(t);
  const reduce = (on) => page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }]);
  const motion = async (value) => {
    await t.settings({ motion: value });
    await t.waitFor(() => ov.eval((root, v) => root.host.dataset.motion === v, value), { what: `Animations: ${value}` });
  };
  /** Moves the selection, and says whether the highlight slid there. */
  const moved = async (key) => {
    const before = await slides(ov);
    await ov.press(key);
    const at = await onSelected(ov);
    await t.waitFor(() => onSelected(ov), { what: 'highlight on the selected row' });
    return !at && (await slides(ov)) === before + 1;
  };

  // Follow system (the default): slides, unless the system reduces motion.
  t.ok(await moved('ArrowDown'), 'Follow system: slides');
  await reduce(true);
  t.equal(await moved('ArrowUp'), false, 'Follow system, reduced motion: no slide');

  // On: slides even with reduced motion.
  await motion('on');
  t.ok(await moved('ArrowDown'), 'On, reduced motion: slides');

  // Off: never, even without reduced motion.
  await reduce(false);
  t.ok(await moved('ArrowUp'), 'On: slides');
  await motion('off');
  t.equal(await moved('ArrowDown'), false, 'Off: no slide');
  await motion('system');
  t.ok(await moved('ArrowUp'), 'Follow system again: slides');
});

req('R807', "In options mode, a row selected out of view scrolls into view smoothly, along with the highlight's slide, or at once with Animations off; new results start at the top at once.", async (t) => {
  const { page, tabId } = await t.open(t.server.url('/p/Home'));
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  const ov = await t.overlay(page);
  await t.command('open-palette', tabId);
  await t.waitFor(() => ov.isOpen(), { what: 'overlay open' });
  await enterOptions(ov);
  const scrollTop = () => ov.eval((root) => root.querySelector('.list').scrollTop);
  /** Waits until the list stops scrolling. */
  const settled = async () => {
    let last;
    await t.waitFor(async () => {
      const now = await scrollTop();
      const same = now === last;
      last = now;
      return same;
    }, { what: 'scrolling done' });
  };
  /**
   * Presses ↓ until the list scrolls. Returns the scroll position before, right after in the same
   * task (a smooth scroll hasn't moved yet; an instant one has), and once done.
   */
  const scrollDown = async () => {
    for (let i = 0; i < 20; i++) {
      await settled();
      const [before, sync] = await ov.eval((root) => {
        const list = root.querySelector('.list');
        const b = list.scrollTop;
        root.querySelector('.input').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        return [b, list.scrollTop];
      });
      await settled();
      const after = await scrollTop();
      if (after !== before) return { before, sync, after };
    }
    throw new Error('the list never scrolled');
  };
  const motion = async (value) => {
    await t.settings({ motion: value });
    await t.waitFor(() => ov.eval((root, v) => root.host.dataset.motion === v, value), { what: `Animations: ${value}` });
  };

  // Follow system (motion allowed): the scroll starts after the key, and goes on to show the row.
  let s = await scrollDown();
  t.ok(s.after > s.before, 'scrolled down');
  t.equal(s.sync, s.before, 'smoothly: not yet moved in the key press');

  // New results go back to the top at once, even with motion allowed (seen as they render).
  await ov.eval((root) => {
    const list = root.querySelector('.list');
    window.atRender = null;
    new MutationObserver((_, observer) => {
      window.atRender ??= list.scrollTop;
      observer.disconnect();
    }).observe(list, { subtree: true, childList: true, characterData: true });
  });
  // A filter matching most options: results shorter than the list would snap it to the top anyway.
  await ov.type('e');
  const atRender = await t.waitFor(() => ov.eval(() => (window.atRender === null ? null : { at: window.atRender })), { what: 'new results' });
  t.ok((await ov.rows()).length > 8, 'more results than fit');
  t.equal(atRender.at, 0, 'at the top as the new results render');

  // Off: at once. Then Follow system again: smoothly again.
  const reopen = async () => {
    for (let i = 0; i < 4 && (await ov.isOpen()); i++) await ov.press('Escape');
    await t.waitFor(async () => !(await ov.isOpen()), { what: 'overlay closed' });
    await t.command('open-palette', tabId);
    await t.waitFor(() => ov.isOpen(), { what: 'overlay open' });
    await enterOptions(ov);
  };
  await motion('off');
  await reopen();
  s = await scrollDown();
  t.ok(s.sync > s.before, 'Off: at once, moved in the key press');
  await motion('system');
  s = await scrollDown();
  t.equal(s.sync, s.before, 'Follow system again: smoothly');
});
