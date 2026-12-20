# Tickets API

API de mesa de ayuda: los clientes abren tickets, el equipo de soporte los toma, comenta y los va cerrando.

**Demo:** https://tickets-api-demo.onrender.com (Swagger, datos ficticios que se reinician cada 6 horas; si estaba dormida, la primera carga tarda cerca de un minuto).

Node 22 · TypeScript · Fastify · PostgreSQL · Drizzle · Zod · JWT · Vitest · Docker

## Correrla en local

```sh
cp .env.example .env
npm install
docker compose up -d --wait db
npm run db:migrate
npm run db:seed
npm run dev
```

La API queda en `http://localhost:3000` y la documentación en `/docs`. El seed crea tres cuentas de prueba con la contraseña `DemoTickets123!`: `customer@example.test`, `agent@example.test` y `admin@example.test`. Para usarlas en Swagger, haz login, copia el `accessToken` y pégalo en *Authorize*.

## Roles

- **customer**: abre tickets y solo ve los suyos. Si pide uno ajeno recibe 404, no 403, para no confirmar que existe.
- **agent**: ve todos, se asigna los que están libres, cambia el estado y comenta.
- **admin**: además administra usuarios, reasigna y borra tickets.

Las listas aceptan `page`, `pageSize`, `status`, `priority` y `q` (búsqueda en título y descripción), por ejemplo `GET /tickets?status=open&priority=high&q=factura`. Todos los errores tienen la misma forma: `{ "error": { "code": "...", "message": "..." } }`.

## Algunas decisiones

- El token dura 15 minutos y en cada petición se vuelve a leer el rol y el estado de la cuenta: si un admin desactiva a alguien, pierde acceso de inmediato.
- Al asignar un ticket se bloquea la fila, así dos agentes no pueden tomar el mismo al mismo tiempo.
- Contraseñas con Argon2id, rate limit más estricto en login y registro, Helmet y CORS por lista de orígenes.
- Las migraciones son SQL versionado en `drizzle/`, no se generan solas al arrancar.

## Pruebas

```sh
npm test                    # unitarias, sin base de datos
npm run test:integration    # HTTP contra PostgreSQL (usa TEST_DATABASE_URL)
```

La CI corre lint, tipos, las dos suites (con un PostgreSQL de servicio) y el build.

La demo arranca PostgreSQL dentro del mismo contenedor; los detalles están en [docs/demo.md](docs/demo.md).

MIT
