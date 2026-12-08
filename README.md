# 🔒 Compartir Seguro

Manda un secreto dentro de un enlace. Sin servidores, sin cuentas y sin base de datos:
el contenido cifrado viaja en la propia URL, así que nada se guarda en ningún sitio.

**App:** https://adelafoofur82.github.io/CompartirSeguro/

## Qué hace

- Eliges el tipo de contenido: **campos con nombre** (email, contraseña, URL…), **texto libre** o **archivo**
  (cualquier tipo, sin filtro: lo que limita es el tamaño, no la extensión).
- En modo campos cada campo es solo **nombre y valor**: añades y quitas los que quieras (hasta 10).
  Si un valor es una URL (`http://` o `https://`) se detecta solo y al abrirlo sale como enlace, con
  botón «Abrir», sin dejar de poder copiarse. Cada campo tiene su botón de copiar y arriba hay un
  «Copiar todo».
- Le pones una **contraseña**.
- La app comprime, cifra y empaqueta todo en la URL, en el parámetro `?s=...`.
- Le pasas el enlace por donde quieras (cabe en un solo mensaje) y la contraseña **por otro canal**.
- Quien lo recibe abre el enlace, mete la contraseña y ve el texto o descarga el archivo.

Extra: botón de copiar en cada campo (y «Copiar todo»), **compartir nativo** del enlace con la hoja del sistema
(cuando el navegador soporta Web Share, es decir casi cualquier móvil), **recibir** contenido compartido
desde otras apps (Web Share Target: aparece en el menú «Compartir» de Android y abre el formulario con
lo compartido ya relleno), ojo 🙈/👁️ para ver la contraseña mientras la escribes,
historial local de lo que has compartido. La app se puede **instalar**
(botón 📲 Instálame cuando el navegador lo permite) y la página de ver invita a quien recibe el secreto
a crear el suyo. El logo y el favicon son el mismo monito con los ojos cerrados de la contraseña.

## Cómo funciona por dentro

Todo ocurre en el navegador, con Web Crypto:

1. **Comprimir** — el contenido pasa por `gzip` (si el navegador lo soporta y de verdad ahorra bytes).
2. **Cifrar** — `AES-GCM 256` con clave derivada de la contraseña con `PBKDF2-SHA256`, 600.000 iteraciones,
   `salt` de 16 bytes e `iv` de 12 bytes nuevos en cada enlace.
3. **Empaquetar** — el blob final es `salt (16) | iv (12) | ciphertext`, en Base64 URL-safe, detrás de `#`.

Lo que va cifrado por dentro:

```
0x01                  versión del formato
uint32 big-endian     longitud de la cabecera
JSON metadatos        {"v":1,"type":"fields","compressed":true}
payload               texto, JSON de campos o archivo (comprimido si "compressed" es true)
```

El payload de tipo `fields` es una lista JSON:

```json
[{"label":"Email","value":"adela@ejemplo.com"},
 {"label":"Contraseña","value":"P@ssw0rd"},
 {"label":"Web","value":"https://ejemplo.com"}]
```

En el modo texto libre el payload va tal cual, sin JSON.

No hay más metadatos: ni fecha de caducidad, ni marcas de tipo por campo.

## Límites de tamaño

El secreto va en la query, así que el techo lo pone el servidor que sirve la página: la línea de petición
no puede pasar de 8.192 caracteres (por encima responde `414 URI Too Long`). Medido en GitHub Pages, con
8.150 caracteres aún responde 200 y a partir de ~8.180, 414. La app corta en **7.500 caracteres de
URL**, lo que deja un payload útil de unos **5.500 bytes ya cifrados**, y permite pasar el enlace por un
acortador para mandar un mensaje corto.

| Contenido | Tamaño | Cabe |
|---|---|---|
| Unas líneas de texto normal | ~500 B | Sí, de sobra |
| Texto largo y repetitivo | 3.800 B | Sí: gzip lo deja en ~100 B |
| Texto aleatorio (claves, base64) | 4.000 B | No: no comprime, lo bloquea |
| Texto normal de ~5.000 caracteres | ~5 KB | Según lo compresible que sea |

La app te avisa antes de generar: la barra muestra el tamaño real ya comprimido y desactiva el botón
si no cabe, con el motivo visible. En modo campos, los nombres y el JSON de estructura también ocupan
(unos 30-40 bytes por campo), así que con campos muy cortos pesa más la estructura que el contenido.

## Seguridad: lo que protege y lo que no

**Protege:**

- El contenido no viaja en claro: el secreto y la contraseña siguen siendo invisibles para el servidor de
  GitHub, para el navegador por el que pasa el enlace y para la app de mensajería.
- **Pero el sobre cifrado sí pasa por el servidor.** Al ir en la query (`?s=`), la URL completa (con el
  ciphertext, nunca el contenido legible) queda en los registros de GitHub y en los de cualquier acortador
  que uses. Antes, con el fragmento, eso no ocurría. Es el precio de tener enlaces que caben en un
  mensaje y que un acortador puede manejar.
- La contraseña nunca se envía ni se guarda: solo se usa en tu navegador para derivar la clave.
- `salt` e `iv` aleatorios por enlace, así que dos enlaces con el mismo texto y contraseña son distintos.

**No protege:**

- Si alguien tiene **el enlace y la contraseña**, tiene el secreto. El enlace *es* el secreto: no lo pegues
  en sitios públicos.
- Una contraseña débil se puede probar por fuerza bruta contra el propio enlace. 600.000 iteraciones de
  PBKDF2 encarecen cada intento, pero no lo hacen imposible.
- **No hay revocación ni caducidad.** Los datos están dentro del enlace: nadie puede borrarlos de un
  servidor porque no hay servidor. Un enlace funciona para siempre mientras alguien tenga sus bytes y la
  contraseña. Por eso la app no ofrece fecha de caducidad: prometerla sería mentir, ya que el control
  se haría en el propio navegador de quien abre el enlace y bastaría con editarlo para saltárselo.
  Caducidad real exige un servidor que borre el contenido, y eso es justo lo que esta app no tiene.
- **El registro de aperturas es local.** El historial marca "abierto" cuando *ese* enlace se abre en
  *este* navegador. Para saber si otra persona lo abrió haría falta un servidor que lo apunte, y eso
  rompería la promesa de "sin servidores".
- El historial vive en el `localStorage` del navegador: si borras los datos del sitio, pierdes los enlaces.

## Cómo usarla

1. Abre la app y escribe el secreto (o elige el archivo).
2. Pon una contraseña de verdad (mínimo 4 caracteres; mejor una frase larga).
3. Pulsa **Generar Enlace** y copia el resultado.
4. Manda el enlace por un canal y la contraseña por otro distinto.
5. Quien lo recibe abre el enlace, escribe la contraseña y listo.

La app funciona como PWA: se puede instalar y abrir sin conexión (los secretos se generan en local;
solo la primera carga necesita red).

## Desarrollo

Sin build, sin dependencias instaladas: tres archivos y ya.

```
index.html      toda la app (Vue 3 desde CDN)
manifest.json   metadatos de la PWA
sw.js           service worker (caché de los archivos)
tailwind.css    CSS compilado que sirve la página (tema claro/oscuro)
estilos.css     fuente del CSS (Tailwind + paleta); se compila a tailwind.css
fuentes/        Cuprum y Rajdhani en woff2, servidas en local
icon.svg        logo/favicon: el monito con los ojos cerrados
icons/          PNG 192/512/maskable + apple-touch, mismo dibujo
tools/          make-icons.py, el generador de iconos (sin dependencias)
tests/          pruebas automatizadas con jsdom
```

Servirla en local:

```bash
python3 -m http.server 8099
# http://127.0.0.1:8099
```

**Importante al publicar:** `sw.js` es cache-first. Cada vez que cambies `index.html` hay que subir
`CACHE_NAME` (`share-secure-v4` → `v5`), o quien ya la haya abierto seguirá viendo la versión vieja.

### Recibir contenido compartido

El manifiesto declara un `share_target` (GET, params `title` / `text` / `url`): al compartir un texto o un
enlace desde otra app, Compartir Seguro aparece en la hoja de compartir y abre el formulario con ese
contenido repartido en los campos (texto en el primero, enlace en el segundo). Esa URL se limpia después
con `history.replaceState`, para no dejar el contenido compartido en el historial del navegador.

Detalle importante: **el share target solo existe si la app está instalada** (Chrome registra los targets
de las web apps instaladas, no de una pestaña cualquiera). En Android: menú ⋮ → «Instalar aplicación» o
el botón 📲 Instálame, y a partir de ahí aparece en el menú Compartir del sistema.

### Instalación como app

El botón 📲 Instálame solo aparece si el navegador ofrece la instalación: Chrome y Edge disparan
`beforeinstallprompt` cuando la PWA cumple los requisitos (manifest con iconos de 192 y 512, service
worker y HTTPS). Firefox no lo soporta, así que ahí el botón no se muestra. En iPhone/iPad y en el
Chrome de iOS tampoco: allí se instala a mano desde *Compartir → Añadir a pantalla de inicio*.

Los iconos son PNG generados con `tools/make-icons.py` (matemática pura, sin Pillow) a partir del mismo
dibujo que `icon.svg`:

```bash
python3 tools/make-icons.py
```

Si cambias el monito, cambia el SVG y el generador a la vez, o el icono instalado y el favicon no
coincidirán.

### Acortar el enlace

Tras generar un enlace, la app ofrece acortarlo con el servicio propio de `l.eines.net`:

- pide **opcionalmente una ruta personalizada** (`path`); si se deja vacía, el servidor genera una
  aleatoria y devuelve `https://l.eines.net/<ruta>`;
- el enlace corto se puede copiar o compartir como el largo;
- si la ruta está ocupada, se muestra el mensaje que devuelve el servidor;
- el **`creatorId` que devuelve el acortador se guarda con el enlace** en el historial, y al borrar el
  secreto se borra también el enlace corto (`DELETE https://l.eines.net/<ruta>` con `{ creatorId, domain }`).
  Sin ese identificador el acortador responde 403, así que no se pierde.

El servicio vive en `POST https://l.eines.net/shorten` con `{ url, path?, creatorId? }` y responde
`{ url, shortUrl, originalUrl, creatorId, domain, creationDate }`. La página se sirve desde
`adelafoofur82.github.io`, así que ese endpoint tiene que permitir ese origen en CORS.

### Guardar en remoteStorage

El historial vive por defecto en el `localStorage` del navegador. Si conectas una cuenta
remoteStorage (`usuario@servidor`), los enlaces se guardan además en tu propio almacén y se pueden
recuperar desde otro dispositivo.

- **Descubrimiento por WebFinger** (`/.well-known/webfinger`), sin direcciones de almacén a mano.
- **Permiso con código + PKCE (S256)**. Nunca el flujo implícito: el token no viaja en el fragmento,
  que se pierde en PWAs instaladas.
- **Varias cuentas**: se pueden conectar varias, elegir cuál está activa (la que guarda y sincroniza)
  y quitar las que sobren. Los tokens se quedan en el `localStorage` de este navegador.
- **Un documento por enlace** en `compartirseguro/enlaces/<id>.json`, no un JSON gigante con todo.
- **Con un almacén conectado manda el almacén**: al sincronizar, el historial se reconstruye con lo que
  hay allí y desaparece lo que se haya borrado desde otro sitio. El `localStorage` solo se usa como
  historial propio cuando **no** hay ninguna cuenta conectada (o si la petición falla, para no dejarte
  sin nada a la vista). Las aperturas («abierto aquí») son siempre locales.
- En el historial, la ruta corta es una píldora que **copia el enlace corto** al pulsarla.
- El scope que se pide es `compartirseguro:rw`; el servidor debe permitir el origen de esta página
  en CORS (`Access-Control-Allow-Origin`) y aceptar `Authorization` en el preflight.

El servidor de referencia es RemoteMongo, que ya implementa WebFinger, la pantalla de permiso y el
canje del código con PKCE. Si tu almacén está en una red privada (Tailscale), el móvil necesita estar
en esa red para sincronizar.

### Modo oscuro

Claro y oscuro con la paleta del tema: por defecto sigue al sistema, y el botón 🌙/☀️ de la cabecera
lo cambia y lo recuerda en `localStorage`. Un script mínimo en el `<head>` aplica `data-theme` antes de
pintar, así que no hay fogonazo blanco al abrir.

### Estilos

La interfaz usa Tailwind con una paleta propia (claro y oscuro según el sistema). `estilos.css` es la
fuente — define las variables de color y las clases de componente (`.caja`, `.campo`, `.boton`) — y
`tailwind.css` es el resultado compilado, que es lo único que enlaza el HTML. Si cambias estilos, edita
`estilos.css` y vuelve a compilar:

```bash
npx @tailwindcss/cli -i estilos.css -o tailwind.css --minify
```

Las tipografías van en `fuentes/` y se cargan desde ahí, sin depender de ningún CDN.

### Pruebas

Las pruebas montan la página real en jsdom y la manejan como un usuario: rellenan el formulario,
pulsan los botones y comprueban lo que se ve (texto descifrado, portapapeles, el historial,
historial).

```bash
npm install --no-save jsdom vue@3
node tests/verify-app.js
```

Requieren Node 18+ (usan `CompressionStream` y `crypto.subtle`, igual que el navegador).

### Publicación

GitHub Pages sirve la rama `main` en la raíz. Un `push` a `main` publica solo; el build tarda
alrededor de un minuto.

## Navegadores

Chrome/Edge 80+, Firefox 113+, Safari 16.4+. Necesita Web Crypto, `CompressionStream` y
`navigator.clipboard` (el portapapeles solo funciona en HTTPS o `localhost`; en el resto la app te pide
copiar a mano).
