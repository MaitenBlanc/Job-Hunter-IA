# Job Hunter IT

Buscador y evaluador automatizado de ofertas laborales IT (Trainee, Junior y Semi-Senior) orientado a Argentina, LATAM y modalidades remotas. Recolecta vacantes desde múltiples portales, planillas y alertas por correo electrónico, filtra localmente las propuestas incompatibles y evalúa el ajuste contra tu perfil usando **Gemini Flash-Lite** con una interfaz web local para gestionar las postulaciones.

## Características principales

- **Recolección multi-fuente en paralelo (`Promise.allSettled`):**
  - **Get on Board:** API pública de programación (remoto / LATAM / Argentina).
  - **Computrabajo Argentina:** scraping directo de avisos recientes (`pubdate=7`) en `ar.computrabajo.com`.
  - **LinkedIn Empleos (sin autenticación):** consulta los endpoints públicos `/jobs-guest`, con respaldo automático vía Google/Serper ante límites (`429`/`999`).
  - **Portales locales e Indeed (vía Serper):** Bumeran, ZonaJobs, Computrabajo, EmpleosIT, Indeed Argentina y publicaciones de LinkedIn.
  - **Google Sheet IT:** lectura directa vía exportación CSV con filtrado por ubicación y seniority.
  - **Alertas por correo (IMAP):** lectura en modo solo lectura de una carpeta configurada (por ejemplo `Alertas-IT`), enriquecimiento desde el enlace compartido (incluido `/jobs-guest` para LinkedIn) y marcado automático como leído o movido a Papelera una vez analizadas todas sus ofertas.
  - **whatIDO (opcional):** integración con API REST si se configuran sus credenciales.
- **Ahorro de tokens y filtrado local:**
  - Descarta antes de llamar a la IA vacantes cerradas, puestos Senior/Lead/Staff/Architect, avisos con más de 4 años de experiencia requerida, publicaciones de candidatos buscando empleo, ubicaciones restringidas fuera de LATAM/Worldwide y avisos exclusivos de otros mercados/stacks.
  - Normaliza URLs, elimina redirecciones de Google (`/goto`, `/url`, `/aclk`) y deduplica vacantes entre fuentes mediante hash SHA-256.
  - Intercala candidatos en round-robin entre todas las fuentes e implementa evaluación por lotes (`BATCH_SIZE = 9`, `MAX_JOBS_PER_RUN = 25`) usando `systemInstruction` y `responseJsonSchema`.
- **Resiliencia ante cuotas:** reintentos escalonados, pausa preventiva ante errores `429` (`60` min) o `503` (`2` min), y tope diario configurable (`150` llamadas/día).
- **Panel web local:** permite lanzar búsquedas, filtrar por puesto/tecnología/estado (`Pendientes`, `Postuladas`, `Descartadas`), cambiar el estado de cada oferta y ejecutar **"Limpiar vencidas"** sin gastar tokens de Gemini.

## Requisitos

- **Node.js** 20 o superior
- **GEMINI_API_KEY** (Google AI Studio)
- Opcionales según las fuentes que desees habilitar:
  - `SERPER_API_KEY` para búsquedas en Google (Bumeran, ZonaJobs, Indeed, EmpleosIT, LinkedIn Posts y fallback de LinkedIn Jobs)
  - Credenciales IMAP de Gmail (con verificación en 2 pasos y Contraseña de aplicación) para alertas por correo
  - `WHATIDO_API_URL` y `WHATIDO_ANON_KEY` para consultar whatIDO

## Instalación y configuración

1. Clonar el repositorio e instalar dependencias:

```bash
git clone https://github.com/MaitenBlanc/Job-Hunter-IA.git
cd job-hunter
npm install
```

2. Crear el archivo `.env` a partir de `.env.example`:

```bash
cp .env.example .env
```

3. Completar las variables necesarias en `.env`:

| Variable | Obligatoria | Descripción |
| --- | --- | --- |
| `GEMINI_API_KEY` | Sí | Clave de API de Google Gemini (`gemini-3.5-flash-lite`). |
| `PORT` | No | Puerto del servidor web local (por defecto `3000`). |
| `SERPER_API_KEY` | No | Clave de [Serper.dev](https://serper.dev/) para búsquedas indexadas en Google. |
| `GOOGLE_SHEET_CSV_URL` | No | URL de exportación CSV de Google Sheets (`export?format=csv&gid=...`). |
| `WHATIDO_API_URL` | No | Endpoint REST de whatIDO. |
| `WHATIDO_ANON_KEY` | No | Clave pública (`apikey`) para whatIDO. |
| `EMAIL_HOST` | No | Servidor IMAP (por defecto `imap.gmail.com`). |
| `EMAIL_USER` | No | Dirección de correo para lectura IMAP. |
| `EMAIL_APP_PASSWORD` | No | Contraseña de aplicación de 16 caracteres (sin espacios o con espacios). |
| `EMAIL_MAILBOX` | No | Carpeta o etiqueta IMAP a monitorear (por defecto `Alertas-IT`). |
| `EMAIL_AFTER_PROCESS` | No | Acción tras procesar un correo: `read` (marcar leído, por defecto), `trash` (mover a Papelera) o `none`. |

## Uso

### Interfaz web (recomendado)

```bash
npm run web
```

Luego abrir `http://localhost:3000` en el navegador. El script usa `tsx watch` para recargar automáticamente ante cambios en el código.

### Ejecución por consola (CLI)

```bash
npm start
```

### Verificación de tipos

```bash
npm run typecheck
```

## Personalización del perfil y filtros

Antes de usar el proyecto con tu propio perfil, adapta estos archivos:

- **`src/schema.ts` (`MY_PROFILE`):** define tu seniority, roles objetivo, stack tecnológico, nivel de idiomas y reglas de descarte para Gemini.
- **`src/filters/job-filter.ts`:** ajusta `CORE_KEYWORDS`, `EXCLUDED_TITLE_WORDS`, `EXCLUDED_LOCATIONS` y `MAX_REQUIRED_YEARS`.
- **`src/runner.ts` y `src/services/gemini-runner.ts`:** configura límites como `MAX_JOBS_PER_RUN`, `BATCH_SIZE`, `MIN_SCORE` y `DAILY_CALL_LIMIT`.
- **`src/sources/index.ts`:** habilita, deshabilita o reordena las fuentes de búsqueda.

## Estructura del proyecto

```text
├── public/
│   └── index.html               # Interfaz web local
├── src/
│   ├── filters/
│   │   └── job-filter.ts        # Filtrado local de stack, seniority, años e idioma
│   ├── lib/
│   │   ├── http.ts              # Headers HTTP y utilidades de espera
│   │   ├── storage.ts           # Lectura y escritura de archivos JSON
│   │   └── url.ts               # Normalización, resolución de redirects y hash SHA-256
│   ├── repositories/
│   │   ├── jobs-repo.ts         # Persistencia de data/seen.json y data/matches.json
│   │   └── run-state-repo.ts    # Estado de cuota diaria y bloqueos en data/run-state.json
│   ├── services/
│   │   ├── enrichment.ts        # Chequeo concurrente de URLs y enriquecimiento web
│   │   ├── gemini-runner.ts     # Ejecución por lotes, reintentos y manejo de errores API
│   │   └── maintenance.ts       # Limpieza de ofertas pendientes cerradas/vencidas
│   ├── sources/
│   │   ├── index.ts             # Registro central de fuentes
│   │   ├── argentina-portals.ts # Bumeran, ZonaJobs, EmpleosIT e Indeed vía Serper
│   │   ├── computrabajo.ts      # Scraping directo de Computrabajo Argentina
│   │   ├── email.ts             # Lectura IMAP y marcado de correos procesados
│   │   ├── getonbrd.ts          # API pública de Get on Board
│   │   ├── google-sheet.ts      # Importación CSV desde Google Sheets
│   │   ├── linkedin-jobs.ts     # Endpoints públicos /jobs-guest de LinkedIn
│   │   ├── linkedin-posts.ts    # Posts y fallback de LinkedIn vía Serper
│   │   ├── serper.ts            # Cliente compartido para Serper
│   │   └── whatido.ts           # Conector opcional para whatIDO
│   ├── analyzer.ts              # Integración con @google/genai (single y batch)
│   ├── availability.ts          # Detección de vacantes cerradas y authwalls
│   ├── index.ts                 # Punto de entrada CLI
│   ├── runner.ts                # Orquestador principal de búsqueda
│   ├── schema.ts                # Esquemas Zod y perfil del candidato
│   ├── server.ts                # Servidor HTTP nativo y API REST local
│   └── types.ts                 # Interfaces de dominio y contrato JobSource
└── data/                        # Generado en tiempo de ejecución (ignorado por Git)
```

## Privacidad y seguridad

El archivo `.gitignore` ya excluye `.env`, `node_modules/` y `data/` para evitar exponer claves de API, credenciales de correo o tu historial local de postulaciones al subir el proyecto a GitHub. Antes de hacer el primer commit, verifica con `git status` que ningún archivo sensible esté en seguimiento.

## Licencia

ISC
