# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Chat web de ADA

Instala las dependencias con `npm ci`. Para probar el chat con Node.js 22.9 o posterior, ejecuta:

```sh
npm run chat:build
npm run chat:server
```

Abre http://127.0.0.1:8787. El modo demo transmite una respuesta de muestra sin credenciales. Durante el desarrollo puedes dejar el servidor de Node activo y levantar Expo con `npm run web` en otra terminal.

El chat web guarda el historial por cuenta en SQLite en la laptop. La cuenta admin importa el historial anterior de IndexedDB al entrar desde el navegador y la dirección originales. Si subes para revisar mensajes, toca la flecha sobre el cuadro de escritura para volver al final y seguir la respuesta en curso.

El chat usa el primer mensaje como título y muestra la fecha de la última consulta. Admite HTML sanitizado, Markdown, imágenes HTTPS o embebidas como PNG, JPEG, WebP y GIF, bloques de código, Mermaid y fórmulas KaTeX. Los botones de copia conservan la indentación del código y exportan las tablas como HTML y texto tabulado.

Selecciona el idioma de respuesta en el chat. Abre **Configuración** en la barra lateral para editar la personalidad de ADA, elegir el tema claro u oscuro y cambiar los colores de tablas y textos de avisos y botones. Estas preferencias se guardan en el navegador.

Desde una conversación, abre **Exportar** para descargar un Word o un respaldo JSON, o elige **Guardar como PDF** y selecciona PDF en el diálogo de impresión del navegador. En el historial, **Importar conversación** abre un respaldo JSON como copia independiente. El botón de papelera borra la conversación tras confirmar. Los respaldos incluyen los mensajes, imágenes adjuntas, vistas previas de fuentes y métricas guardadas.

Las respuestas pueden mostrar vistas previas de documentos desplegables con título, sección, página y fragmento. Se modelan como un evento de streaming `{"sources":[{"title":"Documento","section":"Apartado","page":2,"excerpt":"Texto del fragmento"}]}`. El modo demo muestra una vista ilustrativa. La integración con el servicio personalizado de vistas previas queda pendiente.

Los espacios se muestran como carpetas desplegables. El botón **Nuevo chat** abre un borrador en **Default** y el **＋** de cada carpeta abre uno en ese espacio. Los chats importados y los anteriores sin espacio aparecen en **Default**. Usa **Seleccionar** para marcar conversaciones de una o varias carpetas y elige un destino para moverlas. El borrado muestra la lista de chats antes de confirmar.

Para mover un solo chat, arrástralo sobre el nombre de la carpeta de destino. En una pantalla táctil, usa el asa a la izquierda del chat.

Pide a ADA una gráfica de barras o de líneas. La respuesta muestra la gráfica y permite consultar sus datos. Al guardar como PDF, la gráfica se incluye como imagen vectorial. El modo demo contiene una gráfica de ejemplo.

Cada bloque de respuesta ofrece **Descargar**. Las tablas admiten PNG, CSV y XLSX. Las gráficas admiten PNG, SVG y CSV. El código se descarga como TXT o con la extensión de su lenguaje cuando se reconoce. Las imágenes se guardan en su formato original cuando está disponible. Si un sitio externo bloquea la descarga directa, el menú permite abrir la imagen en su origen.

El compositor estima los tokens del texto antes de enviarlo. El uso real incluye el contexto que recibe el modelo y aparece después de la respuesta si el proveedor lo reporta. **Consumo** reúne los registros del historial local por conversación, con los totales de entrada y salida. El historial previo a esta función y las conversaciones de demo no tienen métricas retroactivas.

### Minutas y proyectos

En la barra lateral del chat, abre **Minutas**. Desde ahí puedes crear una minuta, abrir las recientes o reunirlas por proyecto. Dentro de un proyecto puedes elegir tarjetas o tabla, ordenar y filtrar por fecha de sesión y agrupar por mes o año.

La primera vez que abras esta versión de Minutas en un navegador encontrarás dos minutas de ejemplo editables, cada una en su propio proyecto.

Sube una transcripción PDF, Word (.docx o .doc) o TXT de hasta 10 MB. Elige una de las cuatro plantillas o sube un documento PDF o Word como referencia de estructura. Puedes agregar notas y hasta cinco archivos de apoyo, incluidas hasta tres imágenes. Los documentos deben tener texto seleccionable y el envío admite hasta 30 MB en conjunto.

La vista previa se abre en cuanto termina la generación. Puedes pedir ajustes a ADA o editar el contenido en Markdown y agregar imágenes, gráficas o cronogramas. Descarga Word o elige **Guardar como PDF** en el diálogo del navegador, desde la vista previa o la tarjeta. Los proyectos y minutas se guardan en IndexedDB. Si activas un proveedor real, ADA le envía el texto extraído y las imágenes para generar o revisar la minuta.

### Conectar un modelo

Copia `.env.example` como `.env` y reinicia el servidor tras cambiar la configuración.

- **OpenAI**. Configura `CHAT_PROVIDER=openai` y `OPENAI_API_KEY`. El modelo predeterminado es `gpt-4o`.
- **Azure OpenAI**. Configura `CHAT_PROVIDER=azure`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY` y `AZURE_OPENAI_DEPLOYMENT` con el nombre del despliegue de GPT-4o.

Las claves se leen en Node. Solo usa `EXPO_PUBLIC_ADA_API_URL` si necesitas configurar la dirección pública del servidor. Al conectar un proveedor real, se envían los mensajes y adjuntos de la conversación a ese proveedor. El servidor escucha en loopback y esta configuración está pensada para desarrollo local.

### Consultar bases de conocimiento

Configura `CHAT_SOURCES` como un arreglo JSON para consultar varias fuentes en paralelo. Cada entrada incluye `name`, `type`, `endpoint` y opcionalmente `keyEnv`, `titleField` y `contentField`. El adaptador `azure-search` requiere también `index`. Por defecto los campos de resultado son `title` y `content`.

El adaptador `custom` envía por POST `{"query":"pregunta del usuario","limit":4}` y espera `{"documents":[{"title":"Título","content":"Fragmento"}]}`. Si se configura `keyEnv`, envía su valor como token Bearer. Los fragmentos alimentan el contexto de GPT-4o. Para conectar otro contrato, ajusta el adaptador en `server/chat.mjs`.

### Concurrencia en ADA Local

Con el servidor de inferencia activo en el puerto 8000, ejecuta `node scripts/test-parallel.mjs` para comparar una solicitud con cinco simultáneas. La prueba arranca una copia temporal del servidor web en la interfaz local y usa cuentas desechables. Consume capacidad real de la GPU durante la medición.

El perfil de la laptop usa un único modelo de texto con procesamiento por lotes continuo. Hasta cinco solicitudes comparten el cómputo según la carga. Cada una tiene 8192 tokens de contexto. Una sexta espera un espacio disponible. Las solicitudes de visión requieren cambiar el modelo cargado en la GPU, lo que puede añadir espera.

## Get started

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **src/app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **example** directory and create a blank **src/app** directory where you can start developing.

### Other setup steps

- To set up ESLint for linting, run `npx expo lint`, or follow our guide on ["Using ESLint and Prettier"](https://docs.expo.dev/guides/using-eslint/)
- If you'd like to set up unit testing, follow our guide on ["Unit Testing with Jest"](https://docs.expo.dev/develop/unit-testing/)
- Learn more about the TypeScript setup in this template in our guide on ["Using TypeScript"](https://docs.expo.dev/guides/typescript/)

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
