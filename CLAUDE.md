# KCALA (nutri-app) — reglas del proyecto

App de nutrición (React + TS + Vite + Dexie, PWA) publicada en Vercel desde `main`: https://nutri-app-nine-phi.vercel.app
Textos de la app en español rioplatense (voseo). Hablarle a Mateo en español, con voseo.

## Flujo de trabajo (pedido explícito de Mateo)

- Cada cambio en su rama `claude/...`, con PR a `main`. **Cuando todo pasa, unir el PR sin preguntar** y comprobar que
  Vercel terminó (`gh api repos/MateoCipres/nutri-app/commits/<sha>/statuses`, contexto "Vercel" = success).
- Commits y PRs sin `Co-Authored-By` ni ninguna atribución a Claude.
- No correr prettier sobre archivos enteros.

## Antes de unir: el gate completo (todo tiene que pasar)

```
npx tsc --noEmit -p .
npx vitest run
npm run build                      # incluye el control de secretos en dist/
VITE_GEMINI_API_KEY= npx vite build && (npx vite preview --port 4173 &) && npx playwright test --trace off --workers 3; pkill -f "vite preview"
npm run check:update               # actualización automática de punta a punta (ver abajo)
```

## Actualización automática: NO romperla nunca

Mateo usa la app en el iPhone (Safari) y **nunca tiene que hacer nada para tener la última versión**. Así funciona y así
tiene que seguir:

- La página (`index.html`) se pide **siempre al servidor** (ruta NetworkFirst del service worker, `vite.config.ts`). El
  precache la guarda sólo como respaldo sin conexión (`directoryIndex` inexistente + `precacheFallback`). No volver a
  poner `navigateFallback: '/index.html'` ni dejar que el precache atienda "/".
- Cada build lleva su id (`__BUILD_ID__`) y publica `/version.json` (sin caché, `vercel.json`). `src/services/swUpdate.ts`
  lo compara al abrir, al volver a la app (`visibilitychange`, `focus`, `pageshow` de Safari) y cada minuto; si es otro,
  se actualiza sola, esperando si hay un campo en edición o un modal abierto. Si el service worker viejo no suelta en
  15 s, lo saca y recarga desde el servidor. Los datos (IndexedDB) no se tocan nunca.
- Perfil muestra "Publicada el … · <commit> · se actualiza sola" y el botón **Buscar actualización** (salida de
  emergencia en un toque).
- Cualquier cambio en `vite.config.ts`, `vercel.json`, `src/services/swUpdate.ts`, `src/main.tsx` o el service worker:
  correr `npm run check:update` (arma 4 versiones, las publica una tras otra y comprueba con un navegador real que se
  actualiza sola, que recargar abre lo último, el botón, los datos y sin conexión). Si falla, no se publica.
- Para ver qué hay publicado: `curl https://nutri-app-nine-phi.vercel.app/version.json` (el entorno de Claude tiene ese
  host permitido) y comparar con el commit de `main`.

## No cambiar

- Esquemas de Dexie v15 (campos indexados), contratos del parser offline y de `/api/parse-log`, reglas de seguridad
  renal (Dieta Recetada), `data-testid` / ARIA / textos que usan las pruebas, capas de z-index.
- El fondo del QR, blanco puro. `GEMINI_API_KEY` sólo en el servidor (nunca en el cliente ni en `dist/`).

## Lo propio de la persona manda

- En "Contame tu día", lo que la persona cargó (alimentos, combinadas, **suplementos**) va antes que cualquier genérico:
  "proteína" / "creatina" son sus suplementos (`src/services/supplementFoods.ts`), y al guardar se marca la toma del día.
- Una combinada guardada + lo que se dijo de ella: lo dicho reemplaza el ingrediente (`src/utils/comboFold.ts`); nunca
  dos leches ni la combinada entera más lo mismo suelto.
- Toda frase real que mande Mateo y salga mal se agrega como prueba (unitaria y, si aplica, E2E a 375×812 y 360×800).
