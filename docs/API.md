# Contrato v1

`GET /api/health`: respuesta `200 {"status":"ok","version":"0.1.0"}` cuando la configuración puede cargarse.

`POST /api/v1/readings`: `Content-Type: application/json`, `Authorization: Bearer <token del teléfono>`.

Enviar exactamente uno de `image` o `text`:

```json
{
  "image": {"mimeType": "image/jpeg", "base64": "<base64 sin prefijo data:>"},
  "clients": [{"id": "contacto-local-1", "name": "Leonardo", "aliases": ["Leo"]}]
}
```

`clients` es opcional (máximo 300; IDs únicos; hasta 10 apodos por cliente). `text` permite hasta 12.000 caracteres. `clients` no puede contener teléfonos ni otras propiedades.

Ejemplo de respuesta (IDs ficticios):

```json
{
  "request_id": "uuid",
  "moneda": "ARS",
  "unidad": "pesos_enteros",
  "requiere_confirmacion": true,
  "clientes": [{
    "cliente": "Leo",
    "cliente_requiere_revision": false,
    "coincidencia": {
      "estado": "coincidencia_exacta",
      "candidatos": [{"id": "contacto-local-1", "name": "Leonardo"}]
    },
    "operaciones": [{
      "tipo": "cargo",
      "referencia": "lunes tarde",
      "detalle": null,
      "importe": 13000,
      "requiere_revision": false
    }],
    "total_calculado": 13000,
    "requiere_revision": true,
    "advertencias": []
  }],
  "advertencias": []
}
```

`cliente`, `referencia`, `detalle` e `importe` pueden ser `null`. El modelo devuelve importes positivos enteros; el servidor resta los de tipo `pago`. No acepta el tipo `total`: la IA debe excluir subtotales y totales de los movimientos. Un saldo anterior se suma una sola vez. Más de un saldo anterior, operaciones dudosas/nulas, ninguna operación, advertencias de la hoja o un total fuera de 0..999999999 dejan `total_calculado=null`.

`coincidencia.estado`: `coincidencia_exacta`, `ambiguo` o `sin_coincidencia`. Se normalizan tildes, mayúsculas y separadores. No hay coincidencia difusa: agregar apodos explícitos para vincular “Leo” con “Leonardo”. Los candidatos siempre requieren confirmación. Varios bloques de un mismo cliente no se fusionan automáticamente.

La app debe mostrar una revisión aun con `cliente_requiere_revision=false` y operaciones sin dudas: esas banderas reflejan lo informado por IA, no una certeza. `requiere_revision=true` y `requiere_confirmacion=true` son obligatorios en la salida.

## Errores

```json
{"error":{"code":"MONTHLY_LIMIT","message":"Se alcanzó el límite mensual de lecturas."},"request_id":"uuid"}
```

| HTTP | Códigos habituales | Acción |
| --- | --- | --- |
| 400 | INVALID_REQUEST, INVALID_JSON | Corregir datos |
| 401 | UNAUTHORIZED | Reconfigurar credencial personal |
| 404 / 405 | NOT_FOUND, METHOD_NOT_ALLOWED | Corregir ruta o método |
| 413 | IMAGE_TOO_LARGE, BODY_TOO_LARGE | Comprimir foto |
| 415 | UNSUPPORTED_MEDIA_TYPE | Enviar JSON |
| 429 | RATE_LIMIT, MONTHLY_LIMIT | Esperar o revisar cuota; RATE_LIMIT incluye Retry-After |
| 502 | AI_UNAVAILABLE, AI_INVALID_RESPONSE | No completar campos; permitir reintento manual |
| 503 | SERVER_NOT_CONFIGURED, AI_NOT_CONFIGURED, VISION_DISABLED, QUOTA_UNAVAILABLE, AI_UNAVAILABLE | Revisar configuración o servicio |
| 504 | AI_TIMEOUT | No completar campos; revisar antes de reintentar |

Los errores de configuración del entrypoint Vercel pueden no incluir `request_id`. No reintentar en bucle: cada intento reservado puede contar en la cuota.
