# Tickets API

API REST de mesa de ayuda para abrir tickets, dar seguimiento a su resolución y conversar con el equipo de soporte. Incluye un panel interactivo de OpenAPI en [Swagger UI](http://localhost:3000/docs/).

## Demo en vivo

[Abrir Tickets API en Hugging Face Spaces](https://huggingface.co/spaces/TU_USUARIO/TU_SPACE) (enlace provisional). La demo usa datos ficticios y muestra en Swagger las credenciales públicas de cada rol. Consulta la [guía de la demo](docs/demo.md).

## Capturas

[La carpeta docs/](docs/) contiene un marcador para agregar capturas de Swagger UI y del flujo de un ticket.

## Stack y arquitectura

Node.js 22 y TypeScript estricto, Fastify con Pino, PostgreSQL 17 con Drizzle ORM, Zod, JWT y Argon2id. Swagger genera OpenAPI a partir de los esquemas de las rutas. Docker Compose levanta la API y PostgreSQL. Vitest usa `fastify.inject()` para probar HTTP sin abrir puertos.

- `src/app.ts` configura Fastify, los plugins y el formato de errores. `src/config.ts` valida las variables de entorno al arrancar.
- `src/users.ts` implementa registro, login, autenticación y administración de usuarios. `src/tickets.ts` implementa tickets, comentarios y asignación.
- `src/db/` contiene el esquema, la conexión, el migrador y el seed. `drizzle/` guarda el historial SQL versionado.

## Cómo correrlo localmente

Con Node.js 22.13 o posterior dentro de la rama 22, npm y Docker Compose, copia `.env.example` a `.env`. En PowerShell usa `Copy-Item .env.example .env`.

```sh
npm install
docker compose up -d --wait db
npm run db:migrate
npm run db:seed
npm run dev
```

También puedes arrancar ambos servicios con `docker compose up --build -d`. Compose aplica las migraciones al iniciar la API. Para cargar los datos de muestra en ese modo, ejecuta `docker compose exec api node dist/db/seed.js`.

La API escucha en `http://localhost:3000`. Abre [Swagger UI](http://localhost:3000/docs/) o consulta [OpenAPI en JSON](http://localhost:3000/docs/json). `GET /health` devuelve `200` cuando PostgreSQL responde y `503` si la conexión falla.

El seed crea tres cuentas ficticias con la contraseña `DemoTickets123!`.

| Rol | Correo |
| --- | --- |
| Customer | `customer@example.test` |
| Agent | `agent@example.test` |
| Admin | `admin@example.test` |

En Swagger, ejecuta `POST /auth/login`, copia el valor de `accessToken` y pégalo en **Authorize**. Los clientes HTTP envían el encabezado `Authorization: Bearer <accessToken>`.

## Endpoints y permisos

| Método y ruta | Acceso |
| --- | --- |
| `POST /auth/register`, `POST /auth/login` | Públicos. El registro crea cuentas `customer`. |
| `GET /me` | Usuario autenticado. |
| `POST /tickets` | Cualquier usuario autenticado puede abrir un ticket propio. |
| `GET /tickets`, `GET /tickets/:id` | Customers ven sus tickets. Agents y admins ven todos. |
| `PATCH /tickets/:id` | Customers editan título, descripción y prioridad de sus tickets abiertos. Agents y admins también pueden cambiar el estado. |
| `DELETE /tickets/:id` | Admin. Borra el ticket y sus comentarios. |
| `GET /tickets/:id/comments`, `POST /tickets/:id/comments` | Usuarios con acceso al ticket. |
| `PATCH /tickets/:id/assignee` | Un agent se asigna un ticket libre con `{"agentId":"<uuid>"}`. Un admin puede asignarlo a cualquier agent activo o quitar la asignación con `{"agentId":null}`. |
| `GET /users`, `GET /users/:id`, `POST /users`, `PATCH /users/:id` | Admin. Puede crear cuentas, editar el nombre, asignar roles y desactivar o reactivar cuentas. |
| `GET /health`, `GET /docs/` | Públicos. |

En las listas, `page` empieza en 1 y `pageSize` va de 1 a 100 con un valor predeterminado de 20. La respuesta incluye `data` y `pagination.hasMore`. Los tickets admiten `status` (`open`, `in_progress`, `resolved`, `closed`), `priority` (`low`, `medium`, `high`, `urgent`) y `q` para buscar texto en el título y la descripción sin distinguir mayúsculas. Por ejemplo, `GET /tickets?status=open&priority=high&q=invoice&pageSize=10`.

Los errores HTTP usan un código estable y un mensaje en inglés.

```json
{
  "error": {
    "code": "TICKET_NOT_FOUND",
    "message": "Ticket not found"
  }
}
```

## Scripts

| Script | Acción |
| --- | --- |
| `npm run dev` | Arranca la API y recarga al editar TypeScript. |
| `npm run build` | Compila la API en `dist/`. |
| `npm start` | Arranca la API compilada. |
| `npm run db:migrate` | Aplica las migraciones pendientes. |
| `npm run db:seed` | Carga datos ficticios una vez en la base de desarrollo. |
| `npm run lint` | Ejecuta ESLint. |
| `npm run typecheck` | Comprueba los tipos de la API y las pruebas. |
| `npm test` | Ejecuta las pruebas unitarias sin PostgreSQL. |
| `npm run test:integration` | Ejecuta las pruebas HTTP con PostgreSQL y aplica las migraciones en un esquema temporal. |

Para la integración, inicia PostgreSQL con `docker compose up -d --wait db` y configura `TEST_DATABASE_URL` en `.env`. El usuario de esa conexión necesita permiso para crear esquemas. GitHub Actions usa su propio servicio PostgreSQL y ejecuta lint, typecheck, ambas suites y build.

## Decisiones técnicas

- El JWT de acceso dura 15 minutos. Cada solicitud autenticada consulta el rol y el estado actuales de la cuenta. Desactivar una cuenta invalida su acceso de inmediato y quitarle el rol de agent libera sus tickets.
- Los cambios de asignación bloquean la fila del ticket para resolver solicitudes concurrentes. Los tickets ajenos devuelven `404` a un customer para preservar su privacidad.
- Argon2id almacena hashes de las contraseñas. Helmet agrega encabezados de seguridad, CORS usa los orígenes definidos en `CORS_ORIGINS` y el límite por IP es más estricto en login y registro. En producción configura un secreto JWT aleatorio propio y ejecuta las migraciones antes de arrancar la API. [Guía de almacenamiento de contraseñas de OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- Las migraciones se escriben en SQL y se aplican con el migrador de Drizzle. Para cambiar el modelo, actualiza `src/db/schema.ts`, agrega un archivo SQL nuevo en `drizzle/` y registra su nombre e índice con una marca de tiempo creciente en `drizzle/meta/_journal.json`.
- Las listas usan paginación por desplazamiento y un desempate estable por ID. Los `POST` de tickets y comentarios crean un recurso en cada llamada exitosa, así que confirma el resultado antes de reintentar una solicitud que perdió la respuesta.

Licencia [MIT](LICENSE).

## English summary

A help desk REST API built with Node.js 22, TypeScript, Fastify and PostgreSQL. It includes role-based access, ticket assignment, comments, OpenAPI documentation, Docker Compose, demo data, and unit and PostgreSQL integration tests.
