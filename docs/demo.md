# Demo de Tickets API

La demo pública permite probar la API desde Swagger UI con datos ficticios compartidos. Usa la contraseña `DemoTickets123!` con cualquiera de estas cuentas.

| Rol | Correo |
| --- | --- |
| customer | `customer@example.test` |
| agent | `agent@example.test` |
| admin | `admin@example.test` |

Ejecuta `POST /auth/login` y pega el `accessToken` en **Authorize**. Puedes empezar con `GET /tickets`.

Los datos y las sesiones se restablecen al arrancar y cada 6 horas. En el plan gratuito de Render, la demo se duerme tras 15 minutos sin uso. Si estaba dormida, la primera visita puede tardar ~1 min.

## Prueba local

Desde la raíz del repositorio, con Docker en modo de contenedores Linux, ejecuta estos comandos.

```sh
docker build -f deploy/demo/Dockerfile -t tickets-api-demo .
docker run --rm -p 127.0.0.1:7860:7860 tickets-api-demo
```

Abre [Swagger UI](http://localhost:7860/docs). La imagen arranca su propio PostgreSQL y la API escucha en `PORT` o en `7860` por defecto.

## Despliegue en Render

En Render, abre **New > Blueprint**, elige el repositorio y aplica el Blueprint de la raíz. Render creará el servicio web gratuito con Docker. La demo genera el secreto JWT al arrancar.
