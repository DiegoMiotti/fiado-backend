# Integración con Fiado Android

Este repositorio implementa el servidor. No se modificó fiado-app ni se generó un APK nuevo.

## Cambios necesarios en la app

1. Agregar permiso `android.permission.INTERNET` y cliente HTTP (o usar HttpURLConnection desde Dispatchers.IO).
2. Configuración inicial: URL HTTPS y token personal ingresado por el usuario. Guardarlo con cifrado respaldado por Android Keystore, excluido de backups. No incluir claves del proveedor ni tokens en BuildConfig, fuentes o APK.
3. Capturar/seleccionar una foto; comprimir JPEG a menos de 2,8 MB; enviar base64 sin el prefijo `data:`. Si falla, mantener los campos actuales.
4. Pedir lectura y mostrar estado de carga. Usar timeout cliente superior a 50 segundos; evitar envíos duplicados y reintentos automáticos.
5. Mostrar imagen original, nombre, movimientos, importes inciertos y advertencias. Permitir corregir tipos/importes, excluir líneas y confirmar total. Recalcular localmente con BigDecimal tras editar.
6. Resolver y confirmar el contacto. Solo entonces aplicar datos al ViewModel y preparar el mensaje con MessageRules.

El selector actual usa ACTION_PICK para un contacto elegido por el usuario; no proporciona una agenda completa al backend. Para sugerir contactos por nombre sin pedir lectura de toda la agenda, se puede mantener un catálogo local de clientes confirmados y sus apodos. Ese catálogo es trabajo pendiente de Android. Otra opción es pedir permiso explícito para leer contactos; no agregarlo silenciosamente.

Enviar a `clients` únicamente ID local, nombre y aliases. El teléfono se resuelve y normaliza en Android con `MessageRules.internationalPhone`, conservando la restricción actual al área 11. El backend no devuelve enlaces WhatsApp ni realiza envíos.

## Mapeo al ViewModel existente

| Lectura confirmada | Aplicación |
| --- | --- |
| Un cargo positivo, sin saldo ni pagos | `complicated(false)`, `amount(MessageRules.formatInput(importe.toString()))` |
| Saldo anterior positivo + cargos positivos, sin pagos | `complicated(true)`, `previous(...)`, reemplazar additions con cargos |
| Varios cargos sin saldo | Sumar tras revisión y usar modo simple; el modo detallado actual exige saldo positivo |
| Pagos, saldo cero, o total cero | No copiar a additions como importes positivos. Agregar primero soporte de esos casos en Android, o confirmar el total positivo y usar modo simple |
| `total_calculado=null` | No autocompletar: corregir líneas y recalcular antes |
| Contacto confirmado | `contact(nombre, telefono)` |

El modo “Complicados” actual requiere un saldo positivo y solo suma positivos: no admite pagos negativos. Mantener esta diferencia explícita evita cargar un pago como nueva deuda. El ViewModel también necesita un método para reemplazar la lista completa de additions al aplicar una lectura, evitando sumar a datos que ya estaban cargados.

## Prueba manual antes del uso familiar

- Hoja conocida con 13.000 y 3.000; comparar línea por línea con el papel.
- Nombre/apodo, homónimos y cliente desconocido.
- Imagen borrosa, corrección tachada, total escrito al pie y saldo anterior.
- Pago anotado, saldo cero y falta de conexión.
- Token incorrecto y cuota agotada.
- Confirmar que cancelar no modifica el monto/contacto y que WhatsApp conserva la confirmación manual.
