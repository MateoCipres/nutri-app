# Hoja de ruta por bloques

Cada bloque va en su propia rama y su propio PR, y se une antes de empezar el siguiente. Este archivo se actualiza en
cada PR. Al retomar, seguir desde el primer bloque que no esté hecho.

| Bloque | Tema | Estado |
| --- | --- | --- |
| 1 | Parser offline (≥ 90 % sin Gemini) | ✅ Hecho |
| 2 | Seguridad de datos: respaldo semanal, "último respaldo hace X días", restaurar | ⏭️ Sigue |
| 3 | Check-in diario, disposición para entrenar y coach offline | Pendiente |
| 4 | Progreso con sentido: medidas, promedio semanal, meseta, patrones, alertas | Pendiente |
| 5 | Fotos corporales (solo en el teléfono, nunca a ninguna API) | Pendiente |
| 6 | Planificación: "te quedan X kcal", plan semanal, lista de compras | Pendiente |

## Bloque 1 — Parser offline ✅

- Precisión medida con `src/__tests__/parserAccuracy.test.ts`: **99,3 %** (141 de 142 frases con alimento y gramos
  correctos, sin Gemini). La prueba falla si baja de 90 %.
- Arreglado:
  - "queso crema" ya no es tybo;
  - "medio plato", "una porción" y "un plato" después de una coma son la cantidad del alimento anterior;
  - verbos de relleno: me clavé, me bajé, me morfé, picoteé…;
  - "media pizza" (4 porciones), "pizza entera" (8) y "un cuarto de helado" (250 g);
  - gramos pegados o al final ("180g", "de 300 g");
  - corte en "y" cuando las dos partes se reconocen;
  - "unos"/"unas" toman una porción típica;
  - "paquete", "bocha" y "pedazo" son medidas;
  - "media taza de avena" es una medida de sólido, no 100 ml;
  - lo genérico y simple gana a los platos compuestos y a variantes raras: pollo al horno, carne, bife de lomo, ravioles.
- Se sumaron unos 40 alimentos y marcas argentinas: Jorgito, Guaymallén, Havanna, Tita, Rhodesia, Bon o Bon, Oreo,
  Pepitos, Chocolinas, Serenito, Danette, Casancrem, Cindor, Cepita, Speed, Lays, Doritos, Paty, Vienissima, carne
  vacuna cocida, torta y otros. También hay alias como coca cola, Manaos y Quilmes.
- Comandos de edición sin internet en "Contame tu día": "sacá la banana de la merienda", "cambiá el arroz por 150 g",
  "cambiá el arroz por fideos" y "agregá una manzana a la cena" (este último abre la revisión). Todos tienen Deshacer.
- "No reconocido" nunca inventa: ofrece hasta 3 candidatos de un toque.
- Queda pendiente: errores de tipeo en palabras de 4 letras ("tuko"), que se resuelven con los candidatos.

## Lo que queda

- Bloque 2: aviso semanal (no bloqueante) para guardar el respaldo con Compartir (Archivos o iCloud), "último
  respaldo hace X días" en Perfil y restaurar desde un archivo.
- Bloques 3 a 6: ver la tabla.
