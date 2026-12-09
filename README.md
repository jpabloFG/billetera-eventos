# Eventos · billetera personal de eventos

App web instalable (PWA) para Android que guarda los eventos de Santiago que encuentras en redes y sitios web. Aparece en el menú **Compartir** de Android, lee afiches y links con Gemini, guarda todo en tu Google Sheet y te avisa en Google Calendar solo de los eventos que marques.

- `docs/`: la app (HTML, CSS y JS sin dependencias, estilo Material Design 3).
- `apps-script/`: el backend que pegas en Google Apps Script.

Costo: $0. Tus datos quedan en tu cuenta Google. La clave de Gemini vive solo en el script.

---

## Guía de configuración (una sola vez, unos 30 minutos)

> **Usa tu cuenta Gmail personal**, no la del trabajo. Las cuentas de empresa suelen bloquear apps con acceso "Cualquier persona", y así tus datos personales quedan fuera de los sistemas del trabajo.
>
> Nunca pegues tu clave de Gemini en el chat ni en la app. Solo va en el script.

### Paso 1. Ten a mano la dirección de la app

La app queda publicada en GitHub Pages, en una dirección como:

`https://jpabloFG.github.io/billetera-eventos/`

Anota la parte `https://jpabloFG.github.io` (sin la ruta), la vas a usar en el paso 2.

### Paso 2. Crea el ID de cliente para "Iniciar sesión con Google"

1. Entra a [console.cloud.google.com](https://console.cloud.google.com) con tu Gmail personal.
2. Arriba, en el selector de proyectos, elige **Proyecto nuevo**. Nombre: `billetera-eventos`. Crear.
3. Menú ☰ → **APIs y servicios** → **Pantalla de consentimiento de OAuth** (puede llamarse **Google Auth Platform**). Toca **Comenzar**:
   - Nombre de la app: `Eventos`. Correo de asistencia: tu Gmail.
   - Público: **Externo**.
   - Correo de contacto: tu Gmail. Acepta y crea.
4. En **Público** (o **Usuarios de prueba**), agrega tu Gmail como usuario de prueba. La app queda en modo "Prueba", que es lo correcto para uso personal.
5. Ve a **Clientes** (o **Credenciales**) → **Crear cliente** → tipo **Aplicación web**:
   - Nombre: `Eventos PWA`.
   - **Orígenes autorizados de JavaScript**: `https://jpabloFG.github.io`
   - No necesitas URI de redireccionamiento. Crear.
6. Copia el **ID de cliente** (termina en `.apps.googleusercontent.com`). No es secreto, pero tampoco necesitas compartirlo.

### Paso 3. Crea la clave de Gemini

1. Entra a [aistudio.google.com](https://aistudio.google.com) con tu Gmail personal.
2. **Get API key** → **Crear clave de API** → elige el proyecto `billetera-eventos`.
3. Copia la clave y guárdala para el paso 4. No la pegues en ningún otro lugar.

Ojo con la capa gratuita: Google puede usar lo que envías para mejorar sus productos. La app solo manda afiches y páginas públicas de eventos, nunca tus datos personales. Las cuotas gratuitas cambian; puedes verlas en [aistudio.google.com/rate-limit](https://aistudio.google.com/rate-limit).

### Paso 4. Crea el script

1. Entra a [script.google.com](https://script.google.com) → **Proyecto nuevo**. Ponle de nombre `Billetera de eventos`.
2. Borra lo que trae `Código.gs` y pega todo el contenido de `apps-script/Code.gs`. Guarda (Ctrl+S).
3. ⚙ **Configuración del proyecto**:
   - Marca **Mostrar el archivo de manifiesto "appsscript.json"**.
   - Zona horaria: `(GMT-03:00) Santiago` (el manifiesto también la fija).
4. Vuelve al editor (`<>`), abre `appsscript.json`, reemplaza su contenido por el de `apps-script/appsscript.json` y guarda.
5. ⚙ **Configuración del proyecto** → **Propiedades del script** → **Agregar propiedad del script**, una por una:

   | Propiedad | Valor |
   |---|---|
   | `OWNER_EMAIL` | tu Gmail, el mismo con que iniciarás sesión en la app |
   | `CLIENT_ID` | el ID de cliente del paso 2 |
   | `GEMINI_API_KEY` | la clave del paso 3 |

   Guarda.
6. En el editor, arriba, elige la función **configurar** y toca **Ejecutar**.
   - Google pedirá permisos. Verás "Google no verificó esta app": es normal porque la app es tuya. Toca **Configuración avanzada** → **Ir a Billetera de eventos** → **Permitir**.
   - Esto crea la hoja **Billetera de eventos** en tu Drive, la carpeta privada **Billetera de eventos · capturas** y el aviso diario de las 8:00.
   - En el registro debe decir `Listo` y `Faltan propiedades:` vacío.

### Paso 5. Publica el script como app web

1. **Implementar** → **Nueva implementación** → ⚙ tipo **Aplicación web**.
2. Descripción: `v1`.
3. **Ejecutar como: Yo**.
4. **Quién tiene acceso: Cualquier persona** (no "Cualquier persona con cuenta de Google").
5. **Implementar** y copia la **URL de la aplicación web** (termina en `/exec`).

¿Por qué "Cualquier persona" es seguro? Es lo que permite que la app llame al script desde tu teléfono. El script rechaza toda llamada que no traiga un inicio de sesión válido de **tu** Gmail (verifica la firma con Google, el ID de cliente y el correo). Si alguien abre la URL, solo ve `{"ok":true}` sin datos.

### Paso 6. Instala la app en tu Android

1. Abre la dirección de la app (paso 1) en **Chrome** en tu teléfono.
2. Menú ⋮ → **Instalar app** (o **Agregar a pantalla principal** → Instalar).
3. Abre **Eventos** desde el ícono. Toca el ícono de ajustes (arriba).
4. Pega la **URL del script** (paso 5) y el **ID de cliente** (paso 2). **Guardar**.
5. Toca **Iniciar sesión con Google** y elige tu Gmail.
6. Toca **Probar conexión**. Debe decir "Conexión correcta como tu@gmail.com".

### Paso 7. Prueba los tres caminos

- **Compartir**: en Instagram, toca ➤ en una publicación → **Compartir en…** → **Eventos**. En Chrome: ⋮ → Compartir → Eventos.
  - Si Eventos no aparece, abre la app una vez después de instalarla y vuelve a intentar; Android tarda un poco en registrarla.
  - Instagram suele compartir solo el link y no deja leerlo desde afuera. En ese caso la app te pide una captura: haz la captura y compártela a Eventos (o súbela con **Agregar**).
- **Captura**: **Agregar** → **Subir captura o afiche**.
- **Link**: **Agregar** → **Pegar link** → **Leer link**.

En la ficha borrador, los datos dudosos aparecen en amarillo con la marca "Revisar". Corrige y toca **Guardar en billetera**.

### Paso 8. Avisos

En el detalle de un evento activa **Avisarme** y elige **Un día antes** o **Mismo día**. El script crea un evento en tu Google Calendar con notificación:

- Un día antes: 24 horas antes de la hora del evento.
- Mismo día: 3 horas antes.
- Si el evento no tiene horario: a las 9:00 del día anterior.

Si cambias la fecha u hora, el recordatorio se rehace. Si archivas el evento, se borra.

---

## Mantenimiento

- **Actualizar el script** después de cambiar el código: **Implementar** → **Administrar implementaciones** → ✏ → Versión: **Nueva versión** → Implementar. La URL no cambia.
- **Actualizar la app**: se actualiza sola al abrirla con internet.
- **Ver tus datos**: abre la hoja **Billetera de eventos** en Drive. Los eventos archivados quedan con estado `archivado`.
- **Respaldo de acceso**: si el inicio de sesión con Google fallara, agrega la propiedad `SHARED_SECRET` en el script con una clave larga y pon la misma en Ajustes → "Clave de respaldo". Úsala solo si es necesario.
- **Modelo de Gemini**: por defecto `gemini-flash-latest`. Si Gemini responde error 404 o 429 de forma persistente, agrega la propiedad `GEMINI_MODEL` con otro modelo Flash disponible en tu capa gratuita (por ejemplo `gemini-2.5-flash`).

## Problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| "El script no respondió como se esperaba" | Acceso del despliegue no es "Cualquier persona", o la URL no es la `/exec` | Revisa el paso 5 |
| "Sesión inválida o vencida" | `CLIENT_ID` distinto en script y app | Copia el mismo ID en ambos |
| "Esta cuenta no tiene acceso" | Iniciaste sesión con otra cuenta | Usa el Gmail de `OWNER_EMAIL` |
| El botón de Google no aparece o da error de origen | Falta el origen en el paso 2.5 | Agrega `https://jpabloFG.github.io` exacto, sin `/` final |
| "Se alcanzó el límite gratuito de Gemini" | Cuota diaria agotada | Espera unas horas o completa la ficha a mano |
| Error de permisos de Drive al leer una captura | Tu cuenta no aceptó el permiso reducido de Drive | En `appsscript.json` cambia `drive.file` por `drive`, guarda y vuelve a ejecutar `configurar` |

## Camino a app real (Play Store)

La PWA ya cumple lo que pide una Trusted Web Activity: manifiesto, íconos, service worker y HTTPS. Para publicarla se empaqueta con [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap) y se agrega el archivo `.well-known/assetlinks.json`. Antes de abrirla a otras personas habría que sumar política de privacidad y consentimiento (Ley 21.719), una capa pagada de Gemini y una base de datos en lugar de Sheets.
