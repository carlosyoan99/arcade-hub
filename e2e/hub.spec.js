import { expect, test as base } from '@playwright/test';

/** Falla el test si el HUB escribe cualquier error en la consola del navegador. */
const test = base.extend({
  consoleErrors: async ({ page }, use) => {
    const errors = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    await use(errors);
    expect(errors, 'errores de consola del HUB').toEqual([]);
  },
});

test('la vitrina carga 33 juegos, sin iframes ni errores', async ({ page, consoleErrors }) => {
  await page.goto('/');

  await expect(page.locator('#grid > li')).toHaveCount(33);
  await expect(page.locator('#grid a.card')).toHaveCount(33);
  await expect(page.locator('#count')).toHaveText('33 títulos');
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.locator('#shelf')).toBeVisible();
  await expect(page.locator('#stage')).toBeHidden();

  expect(consoleErrors).toEqual([]);
});

test('la búsqueda filtra la vitrina y lo anuncia por aria-live', async ({ page, consoleErrors }) => {
  await page.goto('/');

  const search = page.locator('#search');
  await expect(search).toHaveAttribute('type', 'search');
  await search.fill('pong');

  await expect(page.locator('#grid > li')).toHaveCount(1);
  await expect(page.locator('#grid a.card')).toHaveAttribute('href', '#game/pong');
  await expect(page.locator('#count')).toHaveText('1 título');
  await expect(page.locator('#empty')).toBeHidden();

  const results = page.locator('#results');
  await expect(results).toHaveAttribute('aria-live', 'polite');
  await expect(results).toContainText('1 juego encontrado');

  await search.fill('zzz-no-existe');
  await expect(page.locator('#grid > li')).toHaveCount(0);
  await expect(page.locator('#empty')).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test('#game/pong muestra canvas, HUD y anuncia el juego activo', async ({ page, consoleErrors }) => {
  await page.goto('/#game/pong');

  await expect(page.locator('#stage')).toBeVisible();
  await expect(page.locator('#shelf')).toBeHidden();
  await expect(page.locator('#stage-title')).toHaveText('Pong');
  await expect(page.locator('#screen')).toBeVisible();
  await expect(page.locator('#hint')).toContainText('P pausa');

  // El HUD (marcador) se pinta dentro del canvas: buscamos píxeles no fondo
  // en la franja central superior donde Pong dibuja el resultado.
  const hudPixels = () =>
    page.locator('#screen').evaluate((canvas) => {
      const ctx = canvas.getContext('2d');
      const { data } = ctx.getImageData(canvas.width / 2 - 70, 12, 140, 56);
      let painted = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 40 || data[i + 1] > 40 || data[i + 2] > 40) painted++;
      }
      return painted;
    });
  await expect.poll(hudPixels, { timeout: 10_000 }).toBeGreaterThan(0);

  const status = page.locator('#status');
  await expect(status).toHaveAttribute('aria-live', 'polite');
  await expect(status).toHaveText('Juego activo: Pong');

  await page.locator('#back').click();
  await expect(page.locator('#shelf')).toBeVisible();
  await expect(status).toHaveText('Vitrina de juegos');

  expect(consoleErrors).toEqual([]);
});

test('cada juego usa su mundo declarado: Pong 960×600 y Flappy 480×640', async ({
  page,
  consoleErrors,
}) => {
  for (const [id, width, height] of [
    ['pong', 960, 600],
    ['flappy', 480, 640],
  ]) {
    await page.goto(`/#game/${id}`);
    await expect(page.locator('#stage')).toBeVisible();
    await expect(page.locator('#screen')).toBeVisible();
    const metrics = await page.locator('#screen').evaluate((canvas) => {
      const box = JSON.parse(canvas.dataset.letterbox ?? '{}');
      return {
        worldWidth: Number(canvas.dataset.worldWidth),
        worldHeight: Number(canvas.dataset.worldHeight),
        aspect: canvas.style.aspectRatio.replace(/\s/g, ''),
        clientRatio: canvas.clientWidth / canvas.clientHeight,
        box,
      };
    });
    expect(metrics.worldWidth, `${id}: mundo lógico`).toBe(width);
    expect(metrics.worldHeight, `${id}: mundo lógico`).toBe(height);
    expect(metrics.aspect, `${id}: proporción CSS`).toBe(`${width}/${height}`);
    expect(metrics.clientRatio, `${id}: lienzo sin deformar`).toBeCloseTo(width / height, 2);
    expect(metrics.box.width / metrics.box.height, `${id}: letterbox`).toBeCloseTo(width / height, 3);
  }
  expect(consoleErrors).toEqual([]);
});
test('prefers-reduced-motion desactiva animaciones y Tab deja foco visible', async ({
  page,
  consoleErrors,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const card = page.locator('.card').first();
  await expect(card).toBeVisible();
  await expect(card).not.toHaveCSS('animation-name', 'none');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(page.locator('.card').first()).toHaveCSS('animation-name', 'none');
  await expect(page.locator('.card').first()).toHaveCSS('animation-duration', '0s');

  await page.keyboard.press('Tab');
  const skip = page.locator('.skip');
  await expect(skip).toBeFocused();
  await expect(skip).toHaveCSS('outline-style', 'solid');
  await expect(skip).toHaveCSS('outline-width', '2px');

  await page.keyboard.press('Tab');
  await expect(page.locator('#search')).toBeFocused();
  await expect(page.locator('#search')).toHaveCSS('outline-width', '2px');

  expect(consoleErrors).toEqual([]);
});

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
];

for (const viewport of VIEWPORTS) {
  test(`letterbox responsive ${viewport.width}×${viewport.height} sin recorte (scroll vertical permitido en móvil)`, async ({
    page,
    consoleErrors,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/#game/pong');
    await expect(page.locator('#stage')).toBeVisible();

    const metrics = await page.locator('#screen').evaluate((canvas) => {
      const rect = canvas.getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        worldWidth: Number(canvas.dataset.worldWidth),
        worldHeight: Number(canvas.dataset.worldHeight),
        box: JSON.parse(canvas.dataset.letterbox ?? '{}'),
      };
    });

    expect(metrics.scrollWidth).toBeLessThanOrEqual(viewport.width + 1);
    if (viewport.width > 700) {
      expect(metrics.scrollHeight, 'sin scroll vertical en escritorio').toBeLessThanOrEqual(
        metrics.innerHeight + 1,
      );
    } else {
      // En móvil se permite scroll, pero el canvas queda acotado al 52 % del alto.
      expect(metrics.rect.height).toBeLessThanOrEqual(viewport.height * 0.55);
    }
    expect(metrics.rect.x).toBeGreaterThanOrEqual(-1);
    expect(metrics.rect.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(metrics.worldWidth).toBe(960); // Pong declara 960×600, no el mundo compartido
    expect(metrics.worldHeight).toBe(600);
    expect(metrics.box.scale).toBeGreaterThan(0);
    // computeLetterbox conserva la proporción y centra el mundo.
    expect(metrics.box.width / metrics.box.height).toBeCloseTo(960 / 600, 3);
    expect(metrics.box.x).toBeGreaterThanOrEqual(-0.5);
    expect(metrics.box.y).toBeGreaterThanOrEqual(-0.5);
    expect(metrics.box.scale).toBeCloseTo(
      Math.min(metrics.rect.width / 960, metrics.rect.height / 600),
      2,
    );

    expect(consoleErrors).toEqual([]);
  });
}

test('pantalla completa: botón, tecla F, sin deformar y Esc devuelve el foco', async ({
  page,
  consoleErrors,
}) => {
  await page.goto('/#game/pong');
  const button = page.getByTestId('fullscreen');
  await expect(button).toBeVisible();
  const size = await button.boundingBox();
  expect(size.width).toBeGreaterThanOrEqual(44);
  expect(size.height).toBeGreaterThanOrEqual(24);

  await button.click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  const full = await page.locator('#screen').evaluate((canvas) => {
    const box = JSON.parse(canvas.dataset.letterbox ?? '{}');
    return { box, view: canvas.dataset.viewport };
  });
  expect(full.box.width / full.box.height).toBeCloseTo(960 / 600, 3);

  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(button).toBeFocused();

  await page.keyboard.press('KeyF');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await page.keyboard.press('KeyF');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);

  expect(consoleErrors).toEqual([]);
});

test('las 33 tarjetas muestran capturas reales no vacías con alt', async ({
  page,
  consoleErrors,
}) => {
  await page.goto('/');
  const images = page.locator('#grid img.card__thumb');
  await expect(images).toHaveCount(33);
  const details = await images.evaluateAll((elements) =>
    elements.map((element) => ({
      src: element.getAttribute('src') ?? '',
      alt: element.getAttribute('alt') ?? '',
      naturalWidth: element.naturalWidth,
    })),
  );
  expect(new Set(details.map((image) => image.src)).size, 'capturas repetidas').toBe(33);
  for (const image of details) {
    expect(image.src.startsWith('data:image/png;base64,')).toBe(true);
    expect(image.src.length).toBeGreaterThan(1000);
    expect(image.alt.length).toBeGreaterThan(0);
    expect(image.naturalWidth).toBeGreaterThan(0);
  }

  expect(consoleErrors).toEqual([]);
});

function contrast(foreground, background) {
  const channel = (color) => {
    const value = Number.parseInt(color.slice(1), 16);
    const component = ((value >> 8) & 255) / 255;
    const red = ((value >> 16) & 255) / 255;
    const blue = (value & 255) / 255;
    return [red, component, blue].map((c) =>
      c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
    );
  };
  const luminance = (color) => {
    const [r, g, b] = channel(color);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [luminance(foreground), luminance(background)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

test('temas claro/oscuro/retro: toggle accesible, persistente y con contraste AA', async ({
  page,
  consoleErrors,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const themeButton = page.getByTestId('theme');

  const tokens = async () =>
    page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        theme: document.documentElement.dataset.theme,
        bg: style.getPropertyValue('--bg').trim(),
        panel: style.getPropertyValue('--panel').trim(),
        ink: style.getPropertyValue('--ink').trim(),
        muted: style.getPropertyValue('--muted').trim(),
        accent: style.getPropertyValue('--accent').trim(),
        label: document.querySelector('#theme').textContent.trim(),
        stored: localStorage.getItem('arcadehub_theme'),
      };
    });

  const seen = new Set();
  for (const expected of ['dark', 'light', 'retro']) {
    const state = await tokens();
    expect(state.theme).toBe(expected);
    expect(state.label).toContain(expected === 'dark' ? 'Oscuro' : expected === 'light' ? 'Claro' : 'Retro');
    expect(contrast(state.ink, state.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(state.muted, state.panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(state.accent, state.panel)).toBeGreaterThanOrEqual(3);
    seen.add(state.accent);

    const box = await themeButton.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(24);
    await themeButton.click();
  }
  expect(seen.size).toBe(3);

  // Retro persistido y aplicado antes del primer pintado tras recargar.
  await themeButton.click(); // oscuro → claro
  await themeButton.click(); // claro → retro
  expect((await tokens()).stored).toBe('{"v":1,"data":"retro"}');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'retro');
  await expect(page.getByTestId('theme')).toHaveAttribute('aria-label', /Retro/);
  const script = await page.locator('script:not([type])').first().textContent();
  expect(script).toContain('arcadehub_theme');

  expect(consoleErrors).toEqual([]);
});

test('R reinicia la simulación con la misma semilla y anuncia el hash del tick 0', async ({
  page,
  consoleErrors,
}) => {
  await page.goto('/#game/tetris?seed=4242');
  const hash = page.getByTestId('hash');
  const initial = await hash.getAttribute('data-initial-hash');
  expect(initial).toMatch(/^[0-9a-f]{8}-[0-9a-f]+$/);
  await expect.poll(async () => (await hash.textContent()) !== initial).toBe(true);

  await page.keyboard.press('KeyR');
  await expect(page.locator('#status')).toContainText(
    `Tetris reiniciado · semilla 4242 · hash ${initial}`,
  );
  await expect(hash).toHaveAttribute('data-initial-hash', initial);
  await expect(page.getByTestId('seed')).toHaveText('4242');
  await expect.poll(async () => (await hash.textContent()) !== initial).toBe(true);

  expect(consoleErrors).toEqual([]);
});

test('Cell Swarm: split/eject/boost llegan a InputFrame por teclado y a botones táctiles', async ({
  page,
  consoleErrors,
}) => {
  await page.goto('/#game/cell-swarm?seed=99');
  const actions = page.getByTestId('actions');

  for (const [code, action] of [
    ['KeyZ', 'eject'],
    ['KeyX', 'boost'],
    ['Space', 'split'],
  ]) {
    await page.keyboard.down(code);
    await expect.poll(() => actions.textContent()).toContain(action);
    await page.keyboard.up(code);
  }

  for (const action of ['split', 'eject', 'boost']) {
    const button = page.locator(`#touch-actions button[data-action="${action}"]`);
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(24);
    await button.hover();
    await page.mouse.down();
    await expect.poll(() => actions.textContent()).toContain(action);
    await page.mouse.up();
  }

  expect(consoleErrors).toEqual([]);
});

test('Cell Swarm: E/Q y doble tap alcanzan eject/boost', async ({ page, consoleErrors }) => {
  await page.goto('/#game/cell-swarm?seed=99');
  const actions = page.getByTestId('actions');

  await page.keyboard.down('KeyE');
  await expect.poll(() => actions.textContent()).toContain('eject');
  await page.keyboard.up('KeyE');
  await page.keyboard.down('KeyQ');
  await expect.poll(() => actions.textContent()).toContain('boost');
  await page.keyboard.up('KeyQ');

  await page.locator('#screen').dblclick();
  await expect.poll(() => actions.textContent()).toContain('boost');

  expect(consoleErrors).toEqual([]);
});

test('Neon Nexus: 1/2/3 cartas y mejoras/tienda por teclado', async ({ page, consoleErrors }) => {
  await page.goto('/#game/neon-nexus?seed=99');
  const actions = page.getByTestId('actions');

  for (const [key, action] of [
    ['1', 'card1'],
    ['2', 'card2'],
    ['3', 'card3'],
    ['4', 'upgradeAtk'],
    ['5', 'upgradeHp'],
    ['6', 'upgradeSpd'],
    ['b', 'shop'],
    ['7', 'buyMaxHp'],
    ['8', 'buyAtkBonus'],
    ['9', 'buyStartShield'],
    ['0', 'buyRegenBonus'],
    ['c', 'closeShop'],
  ]) {
    await page.keyboard.down(key);
    await expect.poll(() => actions.textContent()).toContain(action);
    await page.keyboard.up(key);
  }

  expect(consoleErrors).toEqual([]);
});

test('Q*bert: cuatro diagonales accesibles por teclado y táctil', async ({
  page,
  consoleErrors,
}) => {
  await page.goto('/#game/qbert?seed=99');
  const actions = page.getByTestId('actions');

  for (const [code, action] of [
    ['KeyQ', 'upLeft'],
    ['KeyE', 'upRight'],
    ['KeyA', 'downLeft'],
    ['KeyD', 'downRight'],
  ]) {
    await page.keyboard.down(code);
    await expect.poll(() => actions.textContent()).toContain(action);
    await page.keyboard.up(code);
  }

  for (const action of ['upLeft', 'upRight', 'downLeft', 'downRight']) {
    const button = page.locator(`#touch-actions button[data-action="${action}"]`);
    await expect(button).toBeVisible();
    await button.hover();
    await page.mouse.down();
    await expect.poll(() => actions.textContent()).toContain(action);
    await page.mouse.up();
  }

  expect(consoleErrors).toEqual([]);
});

test('CSP sin bloquear JSON-LD y foco visible con forced-colors', async ({
  page,
  consoleErrors,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');

  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("'unsafe-inline'");
  expect(csp).toContain("img-src 'self' data:");
  expect(await page.locator('#website-schema').textContent()).toContain('WebSite');
  expect(await page.locator('#itemlist-schema').textContent()).toContain('numberOfItems');

  const hasForcedColorsRule = await page.evaluate(() =>
    [...document.styleSheets].some((sheet) =>
      [...sheet.cssRules].some((rule) => rule.conditionText?.includes('forced-colors')),
    ),
  );
  expect(hasForcedColorsRule).toBe(true);

  await page.keyboard.press('Tab');
  const skip = page.locator('.skip');
  await expect(skip).toBeFocused();
  await expect(skip).toHaveCSS('outline-style', 'solid');
  const outlineWidth = await skip.evaluate((element) => getComputedStyle(element).outlineWidth);
  expect(Number.parseFloat(outlineWidth)).toBeGreaterThanOrEqual(2);

  expect(consoleErrors).toEqual([]);
});

test('semilla compartible: URL y dos contextos producen el mismo hash inicial', async ({
  page,
  browser,
  consoleErrors,
}) => {
  await page.goto('/#game/tetris?seed=4242');
  await expect(page.getByTestId('seed')).toHaveText('4242');
  expect(page.url()).toContain('#game/tetris?seed=4242');
  const first = await page.getByTestId('hash').getAttribute('data-initial-hash');

  await page.getByTestId('copy-seed').click();
  await expect(page.locator('#status')).toContainText('4242');

  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await other.goto('/#game/tetris?seed=4242');
    expect(await other.getByTestId('hash').getAttribute('data-initial-hash')).toBe(first);
  } finally {
    await context.close();
  }

  expect(consoleErrors).toEqual([]);
});

test('cada sesión sin semilla estrena semilla y hash distintos', async ({
  page,
  browser,
  consoleErrors,
}) => {
  await page.goto('/#game/pong');
  const seedA = await page.getByTestId('seed').textContent();
  const hashA = await page.getByTestId('hash').getAttribute('data-initial-hash');
  expect(page.url()).toContain('?seed=');

  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await other.goto('/#game/pong');
    const seedB = await other.getByTestId('seed').textContent();
    const hashB = await other.getByTestId('hash').getAttribute('data-initial-hash');
    expect(seedB).not.toBe(seedA);
    expect(hashB).not.toBe(hashA);
  } finally {
    await context.close();
  }

  expect(consoleErrors).toEqual([]);
});

test('P1-1: Flappy y Pole Position caben a 1280×800 sin scroll vertical ni deformación', async ({
  page,
  consoleErrors,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [id, width, height] of [
    ['flappy', 480, 640],
    ['pole-position', 480, 640],
  ]) {
    await page.goto(`/#game/${id}?seed=99`);
    await expect(page.locator('#stage')).toBeVisible();

    const metrics = await page.locator('#screen').evaluate((canvas) => {
      const rect = canvas.getBoundingClientRect();
      return {
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom },
        hintBottom: document.querySelector('#hint').getBoundingClientRect().bottom,
        worldWidth: Number(canvas.dataset.worldWidth),
        worldHeight: Number(canvas.dataset.worldHeight),
        box: JSON.parse(canvas.dataset.letterbox ?? '{}'),
        objectFit: getComputedStyle(canvas).objectFit,
      };
    });

    expect(metrics.scrollHeight, `${id}: scroll vertical`).toBeLessThanOrEqual(
      metrics.innerHeight + 1,
    );
    expect(metrics.rect.bottom, `${id}: canvas bajo el pliegue`).toBeLessThanOrEqual(
      metrics.innerHeight + 1,
    );
    expect(metrics.hintBottom, `${id}: controles bajo el pliegue`).toBeLessThanOrEqual(
      metrics.innerHeight + 1,
    );
    expect(metrics.worldWidth, `${id}: mundo`).toBe(width);
    expect(metrics.worldHeight, `${id}: mundo`).toBe(height);
    expect(metrics.rect.width / metrics.rect.height, `${id}: lienzo sin deformar`).toBeCloseTo(
      width / height,
      2,
    );
    expect(metrics.box.width / metrics.box.height, `${id}: letterbox`).toBeCloseTo(
      width / height,
      3,
    );
    expect(metrics.objectFit, `${id}: contención`).toBe('contain');
  }

  // En móvil se admite scroll vertical controlado, pero el mundo sigue sin
  // deformarse y el canvas no crece más allá del 52 % del alto del viewport.
  await page.setViewportSize({ width: 360, height: 640 });
  for (const [id, width, height] of [
    ['flappy', 480, 640],
    ['pole-position', 480, 640],
  ]) {
    await page.goto(`/#game/${id}?seed=99`);
    await expect(page.locator('#stage')).toBeVisible();
    const metrics = await page.locator('#screen').evaluate((canvas) => {
      const rect = canvas.getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        rect: { width: rect.width, height: rect.height },
        worldWidth: Number(canvas.dataset.worldWidth),
        worldHeight: Number(canvas.dataset.worldHeight),
      };
    });
    expect(metrics.scrollWidth, `${id}: scroll horizontal en móvil`).toBeLessThanOrEqual(
      metrics.innerWidth + 1,
    );
    expect(metrics.rect.height, `${id}: canvas móvil acotado`).toBeLessThanOrEqual(640 * 0.52 + 1);
    expect(metrics.rect.width / metrics.rect.height, `${id}: móvil sin deformar`).toBeCloseTo(
      width / height,
      2,
    );
    expect(metrics.worldWidth, `${id}: mundo móvil`).toBe(width);
    expect(metrics.worldHeight, `${id}: mundo móvil`).toBe(height);
  }

  expect(consoleErrors).toEqual([]);
});

const TOUCH_GAMES = [
  ['frogger', ['up', 'left', 'down', 'right']],
  ['pac-man', ['up', 'left', 'down', 'right']],
  ['out-run', ['left', 'right', 'accel', 'brake', 'turbo']],
  ['pole-position', ['left', 'right', 'accel', 'brake', 'turbo']],
  ['defender', ['fire', 'bomb', 'hyperspace', 'nuclear']],
  ['double-dragon', ['punch', 'kick', 'combo']],
  ['moon-patrol', ['jump', 'fireUp']],
  ['missile-command', ['aimLeft', 'aimRight', 'aimUp', 'aimDown', 'fire']],
  [
    'neon-nexus',
    [
      'card1', 'card2', 'card3', 'upgradeAtk', 'upgradeHp', 'upgradeSpd', 'shop',
      'buyMaxHp', 'buyAtkBonus', 'buyStartShield', 'buyRegenBonus', 'closeShop',
    ],
  ],
];

test('P1-2/P1-3: los 9 juegos tienen botones táctiles visibles que producen acciones', async ({
  page,
  consoleErrors,
}) => {
  // Nueve juegos × todas sus acciones: con los workers en paralelo el recorrido
  // completo supera el minuto por defecto cuando el relay está muy cargado.
  test.setTimeout(120_000);
  const actions = page.getByTestId('actions');
  for (const [id, expected] of TOUCH_GAMES) {
    await page.goto(`/#game/${id}?seed=99`);
    await expect(page.locator('#stage')).toBeVisible();
    const buttons = page.locator('#touch-actions button');
    await expect(buttons).toHaveCount(expected.length);

    for (const action of expected) {
      const button = page.locator(`#touch-actions button[data-action="${action}"]`);
      await expect(button, `${id}: ${action} visible`).toBeVisible();
      expect(await button.getAttribute('aria-label'), `${id}: ${action} aria-label`).toMatch(
        /^Acción .+/,
      );
      const box = await button.boundingBox();
      expect(box?.width, `${id}: ${action} ancho`).toBeGreaterThanOrEqual(24);
      expect(box?.height, `${id}: ${action} alto`).toBeGreaterThanOrEqual(24);

      await button.hover();
      await page.mouse.down();
      await expect.poll(() => actions.textContent(), `${id}: ${action} no llegó`).toContain(action);
      await page.mouse.up();
    }

    // El foco por teclado sigue siendo visible en la barra táctil.
    const first = buttons.first();
    await first.focus();
    await page.keyboard.press('ArrowRight');
    expect(await first.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('solid');
  }

  expect(consoleErrors).toEqual([]);
});

test('P2-2: abrir un juego no genera miniaturas y reentrar reutiliza las cacheadas', async ({
  page,
  consoleErrors,
}) => {
  await page.goto('/#game/flappy?seed=99');
  await expect(page.locator('#stage')).toBeVisible();
  await expect(page.locator('#grid img.card__thumb')).toHaveCount(0);

  await page.locator('#back').click();
  await expect(page.locator('#shelf')).toBeVisible();
  const images = page.locator('#grid img.card__thumb');
  await expect(images).toHaveCount(33);
  const before = await images.evaluateAll((elements) => elements.map((element) => element.src));
  expect(new Set(before).size).toBe(33);

  // Navegación por hash (sin recarga): la caché del dataURL sobrevive.
  await page.evaluate(() => {
    location.hash = '#game/pong?seed=99';
  });
  await expect(page.locator('#stage')).toBeVisible();
  await page.locator('#back').click();
  await expect(images).toHaveCount(33);
  const after = await images.evaluateAll((elements) => elements.map((element) => element.src));
  expect(after).toEqual(before);

  expect(consoleErrors).toEqual([]);
});

test('campaña de Tetris: panel en la vitrina, lanzamiento y slot persistente', async ({
  page,
  consoleErrors,
}) => {
  await page.goto('/');
  const panel = page.getByTestId('campaign');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('campaign-progress')).toHaveText('0 de 3 niveles');
  await expect(page.getByTestId('campaign-credits')).toHaveText('0 créditos');
  await expect(page.getByTestId('campaign-play')).toHaveText('Jugar: Taller de barrio');
  await expect(page.locator('#campaign-shop button')).toHaveCount(3);
  await page.locator('#campaign-shop button[data-item="skin.neon"]').click();
  await expect(page.locator('#campaign-shop button[data-item="skin.neon"]')).toHaveText(
    'Comprado',
  );

  await page.getByTestId('campaign-play').click();
  await expect(page.locator('#stage')).toBeVisible();
  await expect(page.locator('#stage-title')).toHaveText('Tetris');
  await expect(page.getByTestId('hash')).not.toHaveText('—');

  const saved = await page.evaluate(() => localStorage.getItem('arcade.saves.tetris.1'));
  expect(saved).not.toBeNull();
  const slot = JSON.parse(saved).data;
  expect(slot.gameId).toBe('tetris');
  expect(slot.data.active).toBe('taller');

  await page.locator('#back').click();
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('campaign-progress')).toHaveText('0 de 3 niveles');
  expect(consoleErrors).toEqual([]);
});

test('Sala online: dos páginas comparten roster y 0 desync (opción explícita)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  const first = await context.newPage();
  const second = await context.newPage();
  const errors = [];
  for (const page of [first, second]) {
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`${page.url()}: ${message.text()}`);
    });
    page.on('pageerror', (error) => errors.push(`${page.url()}: ${error.message}`));
  }

  try {
    // Misma semilla y dificultad: misma curva de progresión en ambos clientes.
    await Promise.all([
      first.goto('/#game/pong?seed=4242'),
      second.goto('/#game/pong?seed=4242'),
    ]);
    await expect(first.locator('#online-panel')).toBeHidden();
    await expect(first.locator('#stage')).toBeVisible();

    await first.locator('#online-toggle').click();
    await second.locator('#online-toggle').click();
    await expect(first.locator('#online-panel')).toBeVisible();
    await expect(first.locator('#online-toggle')).toHaveAttribute('aria-expanded', 'true');

    await first.getByTestId('room-code').fill('HUB426');
    await second.getByTestId('room-code').fill('HUB426');
    await first.getByTestId('player-name').fill('Ada');
    await second.getByTestId('player-name').fill('Bob');

    // El socket se crea al pulsar Conectar: el evento se arma antes del clic.
    const socketEvents = [first.waitForEvent('websocket'), second.waitForEvent('websocket')];
    await Promise.all([
      first.getByTestId('online-connect').click(),
      second.getByTestId('online-connect').click(),
    ]);
    const sockets = await Promise.all(socketEvents);
    expect(sockets[0].url()).toMatch(/^ws:\/\/[^/]+:8787\/?$/);
    expect(sockets[1].url()).toBe(sockets[0].url());

    // Roster compartido: ambos nombres visibles en las dos páginas.
    for (const page of [first, second]) {
      await expect(page.getByTestId('roster')).toContainText('Ada');
      await expect(page.getByTestId('roster')).toContainText('Bob');
      await expect(page.getByTestId('online-state')).toContainText('HUB426');
    }

    // La cinta lockstep avanza y se comparte el hash cada HASH_INTERVAL ticks.
    for (const page of [first, second]) {
      await expect
        .poll(async () => Number(await page.getByTestId('net-tick').textContent()), {
          timeout: 60_000,
        })
        .toBeGreaterThan(30);
      await expect(page.getByTestId('net-hash')).not.toHaveText('—');
    }
    await expect
      .poll(async () => await second.getByTestId('net-hash').textContent(), { timeout: 30_000 })
      .toBe(await first.getByTestId('net-hash').textContent());
    await expect(first.getByTestId('desync')).toHaveText('0');
    await expect(second.getByTestId('desync')).toHaveText('0');

    await first.getByTestId('online-leave').click();
    await expect(first.getByTestId('online-state')).toHaveText('Desconectado');
    await expect(first.getByTestId('roster')).toContainText('Jugadores: —');
  } finally {
    await context.close();
  }
  expect(errors).toEqual([]);
});

test('cada tarjeta muestra récord y logros del juego', async ({ page }) => {
  await page.goto('/');
  const stats = page.getByTestId('card-stats');
  await expect(stats).toHaveCount(33);
  await expect(stats.first()).toContainText('logros');
  await expect(stats.first()).toContainText(/Récord \d+|Sin récord/);
});
