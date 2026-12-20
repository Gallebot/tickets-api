# Demo de Tickets API

Swagger UI permite probar la API con los roles customer, agent y admin. La raíz redirige a `/docs`. Las cuentas públicas usan estos datos por defecto.

| Rol | Correo | Contraseña |
| --- | --- | --- |
| customer | `customer@example.test` | `DemoTickets123!` |
| agent | `agent@example.test` | `DemoTickets123!` |
| admin | `admin@example.test` | `DemoTickets123!` |

En Swagger, ejecuta `POST /auth/login` con el correo y la contraseña del rol que quieras probar. Copia el valor de `accessToken` y pégalo en **Authorize**. Abre `GET /tickets` para consultar los tickets de ejemplo.

**Demo con datos ficticios; se reinicia periódicamente.** Usa solo información ficticia en usuarios, contraseñas, tickets y comentarios. Todos los visitantes comparten la base. Al arrancar se crea un clúster PostgreSQL nuevo en `/tmp`, se aplican las migraciones y se carga el seed. Cada seis horas se restablecen los datos y las sesiones anteriores pierden acceso.

Las cuentas demo conservan su rol y estado activo. Las rutas `POST /auth/change-password`, `POST /auth/tokens`, `DELETE /me`, `DELETE /users/{id}` y `GET /backups` o `POST /backups` devuelven `403 DEMO_ACTION_DISABLED`. El JWT temporal de `POST /auth/login` permite usar Swagger.

## Probar la imagen en local

Desde la raíz del repositorio, con Docker en modo de contenedores Linux:

```sh
docker build -f deploy/huggingface/Dockerfile -t tickets-api-demo .
docker run --rm -p 127.0.0.1:7860:7860 tickets-api-demo
```

Abre [Swagger UI local](http://localhost:7860/docs). Una compilación desde cero descarga la imagen base y los paquetes de npm y Debian. Una vez construida, la demo arranca con el PostgreSQL incluido y escucha en el puerto 7860.

## Crear el Space

1. Crea un Space público en Hugging Face y selecciona el SDK **Docker**.
2. Desde la raíz del repositorio, autentícate en la CLI de Hugging Face con `hf auth login` y ejecuta el script en Bash.

   ```sh
   bash deploy/huggingface/publish.sh TU_USUARIO/TU_SPACE
   ```

3. Espera a que termine la compilación del Space. Abre la pestaña **App** para usar Swagger y sustituye el enlace provisional del README principal por la URL del Space.

El script sube el README con el frontmatter de Spaces, el Dockerfile, el entrypoint, el código fuente, las migraciones y los archivos de compilación. El directorio temporal se elimina al salir.

## Variables y secretos

| Nombre | Dónde configurarlo | Comportamiento |
| --- | --- | --- |
| `JWT_SECRET` | Secret opcional del Space | Usa un valor aleatorio de al menos 32 caracteres cuando quieras configurar el secreto. Por defecto, la API genera uno al arrancar. |
| `DEMO_CUSTOMER_EMAIL`, `DEMO_AGENT_EMAIL`, `DEMO_ADMIN_EMAIL` | Variables opcionales del Space | Cambian los correos públicos. Deben ser distintos y ficticios. |
| `DEMO_PASSWORD` | Variable opcional del Space | Cambia la contraseña pública compartida. Usa entre 12 y 128 caracteres ficticios. Swagger muestra el valor. |

La imagen activa `DEMO_MODE=1` y configura el socket privado de PostgreSQL. La demo usa ese socket para conectarse a su base efímera.
