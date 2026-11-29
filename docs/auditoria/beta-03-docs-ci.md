# Auditoría beta-03 — documentación, scripts, dependencias, CI y artefactos

> 28-nov-2026 · Auditoría **solo de lectura**. No se modificó código de producción,
> configuración, tests ni artefactos generados; el único archivo escrito es este informe.
> Alcance: documentación raíz y `docs/**`, `package.json`/locks/workspaces,
> `.github/workflows/**`, artefactos públicos de la raíz y verificación de suites.

**Instantánea:** el árbol de trabajo estaba siendo modificado por otros agentes durante la
auditoría (apareció el commit `e4ddd28` y cambios sin confirmar en
`protocol/index.js`, `protocol/index.d.ts`, `protocol/test/protocol.test.js` y
`server/src/room.js`). Los resultados de ejecución corresponden al estado observado entre
las 21:12 y 22:18 del 28-nov-2026. En la revalidación final (22:34) los cambios
concurrentes habían roto temporalmente 1 test del servidor (ver §3); las conclusiones de
código fuente deben revalidarse cuando esos cambios se confirmen.

## 1. Resumen ejecutivo

| Severidad | Cantidad | Temas |
| --- | --- | --- |
| **BLOQUEANTE** | 1 | Bloqueantes de red R1-R3 aún vigentes en `beta-03-red.md` §7 |
| **ALTA** | 5 | Versión `1.0.0-rc.0` en TODO; contradicción P0 pendiente/cerrado; deploy sin esperar E2E; publicación de todo el repo; DDT F5 «no implementado» |
| **MEDIA** | 7 | `@arcade/protocol` no declarado; `check`/CI omiten protocolo y E2E; recuentos de tests obsoletos; workflows descritos como rotos; CSP `ws: wss:`; riesgos legacy ya resueltos; miniaturas/CI |
| **BAJA** | 5 | `0.2.0-beta.0` residual; `ws` duplicado; dependencias lint huérfanas; `sitemap` `lastmod`; `plan-retirada-legacy` con cifras viejas |

**Estado de ejecución:** en la instantánea auditada todo pasó — `npm run check` (OK),
protocolo 2/2, E2E 20/20, `npm ci --dry-run` y `npm ls --depth=0` sin errores. En la
revalidación final (22:34) los tests del servidor quedaron en 10/11 por un cambio
concurrente aún en curso (§3). No hay fallos de build que bloqueen RC por sí solos; los
bloqueantes son de alcance documental/CI y los heredados de la auditoría de red.

---

## 2. Hallazgos

### BLOQUEANTE

#### B-01 — RC bloqueado por R1-R3 de la auditoría de red (heredado, sin cierre documentado)

- `docs/auditoria/beta-03-red.md:196-200`: «no está lista para RC mientras queden R1
  (snapshot `joined` inválido al migrar host sin jugadores), R2 (desconexión remota no
  gestionada / callbacks que pueden lanzar) y R3 (payload y ritmo sin límites)».
- `docs/auditoria/beta-03-red.md:19` los etiqueta como «Bloqueantes para RC».
- `docs/informe-caracteristicas-juegos.md:139` dice que la versión pasó a `0.3.0-beta.0`
  «para una última auditoría; no se promociona a `rc` sin la aprobación explícita del
  usuario tras esa auditoría»: coherente con no promocionar, pero **no registra** qué
  pasó con R1-R3. En la instantánea auditada no había cierre ni commit de fix (sí cambios
  sin confirmar en `protocol/index.{js,d.ts}`, `protocol/test/protocol.test.js` y
  `server/src/room.js`, aparentemente encaminados a R1/R3/R5, que aún dejaban 1 test del
  servidor en rojo a las 22:34 — ver §3).
- **Impacto:** no se puede declarar RC sin cerrar o aceptar explícitamente R1-R3.
- **Acción:** actualizar `beta-03-red.md` con el estado final de R1-R14 y añadir la
  resolución al informe consolidado antes de cualquier tag RC.

### ALTA

#### A-01 — `TODO.md` anuncia una versión que no existe

- `TODO.md:3`: «Versión `1.0.0-rc.0` (pre-release; `1.0.0` definitiva tras verificar el despliegue)».
- `TODO.md:24`: «promocionar `1.0.0-rc.0` → `1.0.0`».
- Realidad: `package.json:3` y `engine/package.json:3` = `0.3.0-beta.0`;
  `docs/estandar-juego-y-hub.md:8` = «No hay `rc` hasta cerrar los hallazgos de esta beta»;
  `docs/auditoria/beta-03-red.md:196` dice explícitamente que no está lista para RC.
- **Impacto:** contradicción directa sobre el estado de release; el roadmap induce a
  promocionar una versión inexistente.
- **Acción:** cambiar TODO a `0.3.0-beta.0` y condicionar el salto a `rc` al cierre de B-01.

#### A-02 — La auditoría del HUB sigue marcando como P0 pendiente lo que el informe consolidado da por cerrado

- `docs/auditoria/hub-y-estandar.md:149-160`: lista P0-01…P0-10 como «bloqueantes antes
  de `rc`/`1.0.0`», con criterios como «32 miniaturas en `assets/thumbs/`» (P0-03) y
  `npm run test:e2e` **[NO VERIFICADO]** (P0-08).
- `docs/auditoria/hub-y-estandar.md:188`: «No ejecuté suites, builds ni navegador… Marcar
  [NO VERIFICADO]… hasta ejecutar `npm run check` y `npm run test:e2e`».
- `docs/informe-caracteristicas-juegos.md:116` da por cerradas las regresiones (incluye
  letterbox, fullscreen, capturas y temas) y `:123` informa 20/20 E2E con 36 000 ticks.
- `docs/arquitectura.md:60` ya describe las miniaturas generadas en navegador con
  `captureThumbnail` (no `assets/thumbs/`), y `assets/` solo contiene JS+CSS.
- **Impacto:** dos fuentes contradictorias sobre si hay bloqueantes de HUB; el documento
  más antiguo no está marcado como «histórico/superado» y su criterio P0-03 es
  inalcanzable tal como está redactado.
- **Acción:** añadir un encabezado «superado por `informe-caracteristicas-juegos.md` §7»
  y una tabla de cierre P0-01…P0-10 con commit/evidencia, o actualizar los criterios.

#### A-03 — El deploy puede publicarse aunque falle el E2E

- `.github/workflows/deploy.yml:1-10`: disparadores `push`/`pull_request`, job `validate`
  (`:19-41`) y job `deploy` (`:50-69`) con `needs: validate`.
- `.github/workflows/e2e.yml:1-5`: mismos disparadores, workflow **independiente**;
  `deploy.yml` no declara dependencia alguna de él.
- **Impacto:** un push con E2E rojo puede desplegar igualmente a GitHub Pages; la
  validación en navegador no es condición de publicación.
- **Acción:** unificar en un único workflow con `needs: [validate, e2e]`, o añadir una
  comprobación de estado antes de `deploy` (por ejemplo una única workflow con
  `needs: [validate, e2e]`).

#### A-04 — El artefacto de Pages publica el repositorio completo, no solo el sitio

- `.github/workflows/deploy.yml:62-64`: `actions/upload-pages-artifact@v3` con `path: '.'`.
- El checkout (`.gitignore:1-11` excluye `node_modules`, `engine/dist*`, reportes) contiene
  146 archivos de `engine/`, 135 de `.agents/`, `docs/`, `server/`, `protocol/`, `e2e/`,
  `opencode.json`, `skills-lock.json`, `package-lock.json`, etc.
- **Impacto:** se publica código fuente, documentación interna, skills de agente y
  configuración; además se infla el artefacto innecesariamente.
- **Acción:** publicar solo los archivos necesarios (`index.html`, `assets/`,
  `favicon.svg`, `robots.txt`, `sitemap.xml`) mediante un paso de staging o una lista
  explícita; verificar con `curl` tras el deploy que no aparezcan `/engine/`, `/.agents/`.

#### A-05 — `DDT-F5-online.md` afirma que el online no existe

- `docs/DDT-F5-online.md:1-3`: «(pendiente) … **Aún no implementado**: no existe
  `server/` ni `engine/src/net/`».
- Realidad: `server/src/{index,transport,room,protocol}.js`, `engine/src/net/**`,
  `protocol/`, 11 tests de servidor, 2 de protocolo y E2E de relay en `e2e/net.spec.js`.
- Ya señalado en `docs/auditoria/beta-03-red.md:130-132` (R8) y **sin corregir**.
- **Impacto:** documentación de diseño falsa sobre una funcionalidad activa; además
  `server/README.md:11` y `e2e/net.spec.js:2` siguen describiendo un «espejo» duplicado
  del contrato cuando `server/src/protocol.js:6` y `engine/src/net/protocol.ts:26,41`
  solo reexportan `@arcade/protocol`.
- **Acción:** actualizar las tres fuentes apuntando a `@arcade/protocol` como fuente
  única e importar constantes en el E2E.

### MEDIA

#### M-01 — `@arcade/protocol` se importa en producción pero no se declara como dependencia

- `engine/src/net/protocol.ts:26,41` y `server/src/protocol.js:6` importan
  `@arcade/protocol`.
- `engine/package.json:20-26` (solo devDependencies) y `server/package.json:10-12`
  (solo `ws`) **no** lo declaran. `package-lock.json:41-43` solo tiene el enlace
  workspace; no hay arista de dependencia desde engine ni server.
- **Impacto:** funciona por el hoisting de npm workspaces (`npm ls` lo muestra), pero se
  rompe si engine o server se instalan/publican por separado; `npm ci` no garantiza la
  resolución semántica declarada.
- **Acción:** añadir `"@arcade/protocol": "*"` (o `^1.0.0`) a `dependencies` de engine y
  server y regenerar el lock.

#### M-02 — `check` y CI no cubren todo lo que documentan

- `package.json:21` define `check` = typecheck + `npm test` + `test:server` + `build` +
  `build:hub`; `README.md:24` y `AGENTS.md:23` lo presentan como «toda la verificación».
- Omite `npm test -w @arcade/protocol` (2 tests) y `npm run test:e2e` (20 tests).
- `.github/workflows/deploy.yml:29-41` tampoco ejecuta los 2 tests de protocolo; el E2E
  vive en otro workflow (ver A-03).
- **Acción:** incluir `npm test -w @arcade/protocol` en `check` y en `validate`, y
  documentar que E2E se ejecuta en su propio workflow.

#### M-03 — Recuentos de tests obsoletos y contradictorios

| Ubicación | Dice | Real medido |
| --- | --- | --- |
| `README.md:17`, `README.md:88`, `AGENTS.md:7`, `docs/arquitectura.md:56`, `docs/plan-retirada-legacy.md:15` | 334 tests | **457** (41 archivos) |
| `docs/informe-caracteristicas-juegos.md:108,134` | 455 tests | **457** |
| `docs/informe-caracteristicas-juegos.md:120` | 454 tests | **457** |
| `docs/informe-caracteristicas-juegos.md:113` | E2E **18/18**, relay 600 ticks | **20/20**, relay 36 000 ticks |
| `docs/informe-caracteristicas-juegos.md:120` | E2E 19/19 | **20/20** |
| `docs/informe-caracteristicas-juegos.md:8` | «334+ tests» | 457 |
| `docs/Arcade Hub — investigación completa.md:47` | «la suite actual corre ~390» (dato histórico) | 457 |

- Las cifras 20/20 y 36 000 ticks ya aparecen correctas en
  `docs/informe-caracteristicas-juegos.md:123,125`, por lo que el propio informe es
  internamente inconsistente.
- **Acción:** una sola tabla de cifras vigentes (457 / 11 / 2 / 20) y marcar el resto
  como histórico con fecha.

#### M-04 — `plan-retirada-legacy.md` describe workflows rotos y riesgos ya resueltos

- `docs/plan-retirada-legacy.md:39`: afirma que `deploy.yml` y `e2e.yml` «siguen
  invocando `npm run lint`, `npm run format`, `npm run verify` y `npx playwright test`,
  scripts/dependencias ya retirados: habrá que actualizarlos antes del próximo push».
  Los workflows actuales usan `npm run typecheck`, `npm test`, `npm test -w @arcade/server`,
  `npm run build && npm run build:hub` (`deploy.yml:32,35,38,41`) y `npm run test:e2e`
  (`e2e.yml:20`). **Los tres scripts no existen en ningún `package.json`** y ya no se
  invocan.
- `docs/plan-retirada-legacy.md:36`: «el sitemap devolverá 404» — `sitemap.xml` y
  `robots.txt` existen en la raíz y están referenciados en `index.html:16`.
- `docs/plan-retirada-legacy.md:40`: «Falta una E2E en navegador real del HUB nuevo» —
  existen `e2e/hub.spec.js` y `e2e/net.spec.js` con 20 casos en verde.
- `docs/plan-retirada-legacy.md:32,15` sigue citando 334 tests.
- **Acción:** convertir §5 en un registro histórico con estado «resuelto» y fecha.

#### M-05 — CSP con wildcard WebSocket

- `index.html:11-14`: `connect-src 'self' ws: wss:` permite conexiones a **cualquier**
  host WebSocket, no solo al relay previsto. Ya reportado como R14 en
  `docs/auditoria/beta-03-red.md:155-157`; sigue abierto.
- `'unsafe-inline'` en `script-src`/`style-src` está justificado por el comentario de
  `index.html:10` (JSON-LD en línea y anti-FOUC).
- **Acción:** restringir `connect-src` al relay previsto o documentar la decisión como
  riesgo aceptado antes de RC.

#### M-06 — Artefactos públicos sin fecha de contenido actualizada

- `sitemap.xml:5`: `<lastmod>2026-11-26</lastmod>` mientras el contenido y el build
  cambiaron el 28-nov-2026 (commit `95468c1`, `e4ddd28`).
- `robots.txt`, canonical, favicon y OG/Twitter/JSON-LD apuntan todos a
  `https://carlosyoan99.github.io/arcade-hub/` y son coherentes entre sí
  (`index.html:17,29,32,43`, `sitemap.xml:4`, `robots.txt:4`).
- **Acción:** actualizar `lastmod` a la fecha del último despliegue y automatizarlo en
  `build:hub`.

#### M-07 — Criterio de miniaturas en CI no implementado

- `docs/auditoria/hub-y-estandar.md:154` (P0-03) y `:174` (P2-04) piden miniaturas en
  `assets/thumbs/` y que `build:hub` falle si falta alguna.
- `engine/package.json:12` (`build:hub`: `vite build --config vite.hub.config.ts`) no
  incluye ninguna comprobación; las miniaturas se generan en el navegador
  (`docs/arquitectura.md:60`) y `assets/` contiene solo 2 archivos JS+CSS.
- **Acción:** reconciliar el estándar con la implementación real (generación en
  navegador) o implementar la validación en build.

### BAJA

#### C-01 — Referencia residual a `0.2.0-beta.0`

- `docs/DDT-F0-fundamentos.md:37`: «las regresiones … quedaron corregidas en
  `0.2.0-beta.0`». Es el único hallazgo del patrón `0.2.0-beta.0` en la documentación
  objetivo (ocupación ya actualizada en los otros 6 archivos por `e4ddd28`).
- `README.md:103` ya apunta a `0.3.0-beta.0`.
- **Acción:** marcar como histórico con fecha o eliminar si se quiere cero referencias.

#### C-02 — `ws` duplicado entre root y servidor

- `package.json:31` (`"ws": "^8.21.3"` en devDependencies) y
  `server/package.json:11` (misma versión en dependencies).
- `package-lock.json:4409` tiene una sola entrada `node_modules/ws` (sin flag `dev`,
  porque la requiere el workspace `server`); `npm ls` muestra `ws@8.21.3` en root y
  `deduped` en `@arcade/server`.
- **Impacto:** `npm ci --dry-run` y `npm ls` pasan; es ruido de mantenimiento y una
  dependencia de runtime "de desarrollo" que podría eliminarse por error.
- **Acción:** quitar `ws` de las devDependencies raíz.

#### C-03 — Dependencias de lint/format huérfanas

- `package.json:24-30`: `@eslint/js`, `eslint`, `eslint-config-prettier`,
  `eslint-plugin-prettier`, `globals`, `prettier`.
- No hay `eslint.config.*`, `.prettierrc*`, `.editorconfig` ni scripts `lint`/`format`
  (búsqueda en raíz y workspaces: 0 resultados). Única mención: un comentario
  `/* eslint-disable no-console */` en `server/src/index.js:2` y `"globals": true` de
  Vitest en `engine/vite.config.ts:13` (no relacionados).
- **Impacto:** instalación innecesaria; además explica por qué `plan-retirada-legacy.md:39`
  sigue mencionando scripts inexistentes.
- **Acción:** eliminar esas 6 devDependencies o crear la configuración y los scripts.

#### C-04 — Versionado de workspaces heterogéneo sin justificación documentada

- `package.json:3` y `engine/package.json:3`: `0.3.0-beta.0`;
  `server/package.json:3`: `0.1.0-alpha.0`; `protocol/package.json:3`: `1.0.0`.
- **Acción:** documentar que `protocol` sigue semver de contrato y `server` va en alpha,
  o alinear antes de RC.

#### C-05 — Enlaces y referencias: resultado limpio

- No se encontraron enlaces Markdown rotos en `README.md`, `AGENTS.md`, `CLAUDE.md`,
  `CONTRIBUTING.md`, `TODO.md`, `docs/**` ni `server/README.md` (0 enlaces locales a
  archivos inexistentes; tampoco hay enlaces de referencia `[id]: ruta`).
- No aparece `docs/mejoras-plan.md` en ninguno de esos archivos.
- `games/`, `shared/` e `iframe` aparecen solo como referencias históricas explícitas
  (por ejemplo `AGENTS.md:10`, `CLAUDE.md:40`, `docs/plan-retirada-legacy.md:14,22-23`,
  `docs/auditoria/*.md`) o como negación («sin iframes», `README.md:7,89`).
  **Excepción a revisar:** `README.md:51` y `docs/Arcade Engine — definición del proyecto (v0).md:52`
  muestran un árbol con `games/`, y `docs/DDT-F2-primeros-juegos.md:36` y
  `docs/arquitectura.md:8` usan `games/<id>/game.ts` como ruta de trabajo vigente
  (la ruta real es `engine/src/games/<id>/game.ts`).
- `npm run verify`, `npm run lint`, `npm run format`: una sola referencia, la ya citada
  `docs/plan-retirada-legacy.md:39`. Ningún workflow ni test invoca scripts inexistentes.

---

## 3. Verificación ejecutada

| Comando | Resultado |
| --- | --- |
| `npm run check` | **EXIT 0** — `typecheck` limpio; Vitest **41 archivos / 457 tests**; servidor **11/11**; `build` OK (95 módulos); `build:hub` OK (100 módulos, aviso de `outDir` padre) |
| `npm test -w @arcade/protocol` | **2/2 OK** (EXIT 0) |
| `npm run test:e2e` | **20 passed** (Firefox, ~3 min; incluye 36 000 ticks sin desync) — EXIT 0 |
| `npm ci --dry-run` | **EXIT 0**, «up to date»; solo avisos del entorno sobre scripts de instalación bloqueados (esbuild) |
| `npm ls --depth=0` | **EXIT 0**, sin invalid ni missing |
| Búsqueda de enlaces rotos | 0 |
| Búsqueda de `docs/mejoras-plan.md` | 0 |
| `git status` tras ejecuciones | Sin cambios en `index.html` ni `assets/` (los hashes regenerados son idénticos: `index-Cbq6DQwn.js`, `index-DNNXxL-O.css`) |
| **Revalidación 22:34** (`npm test -w @arcade/server`) | **10/11, EXIT 1** — `server/test/room.test.js:110` falla con `ProtocolError: bad-id` desde `protocol/index.js:275` vía `server/src/room.js:57` (`snapshotFor`). Causa: cambios sin confirmar de otro agente en `protocol/**` y `server/src/room.js` tras la corrida principal. `npm test -w @arcade/protocol` sigue 2/2. **Reejecutar `npm run check` tras confirmar esos cambios.** |

**Artefactos públicos revisados:** `index.html:15-17,29,32,43,47,58,69,75,99-100`,
`robots.txt:1-4`, `sitemap.xml:1-9`, `favicon.svg`. Coherentes: canonical = og:url =
JSON-LD `url` = sitemap = robots. `assets/` contiene **exactamente** los dos archivos
referenciados por `index.html`; no hay huérfanos. No hay `<iframe>` en el HTML publicado.

---

## 4. Bloqueantes para RC (resumen)

1. **B-01** — R1-R3 de `docs/auditoria/beta-03-red.md:196-200` siguen sin cierre documentado.
2. **A-01** — `TODO.md:3,24` anuncia `1.0.0-rc.0` cuando la versión real es `0.3.0-beta.0`.
3. **A-02** — `hub-y-estandar.md:149-160,188` declara 10 P0 pendientes / sin verificar
   frente al cierre documentado en `informe-caracteristicas-juegos.md:116-123`.
4. **A-03** — `deploy.yml` puede publicar con E2E en rojo (`e2e.yml` es independiente).
5. **A-04** — `deploy.yml:64` publica el repo completo, no solo el sitio.
6. **A-05** — `DDT-F5-online.md:1-3` afirma que el servidor no existe (R8 abierto).

**Recomendación:** no promocionar a RC hasta cerrar B-01 y A-01/A-05 (documentación),
y hasta corregir A-03/A-04 en CI. El resto puede entrar como seguimiento post-RC siempre
que quede registrado como riesgo aceptado.
