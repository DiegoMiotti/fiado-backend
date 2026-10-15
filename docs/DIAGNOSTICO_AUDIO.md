# Diagnóstico de cuenta por audio — 15/10/2026

## Comparación de fuentes y despliegue

| Fuente | Commit inspeccionado | Resultado |
| --- | --- | --- |
| Backend master | 75b00f2e8d5ad08b2b21dd1568ba47f992947b8a | Solo admite image/text; rechaza la propiedad audio antes de reservar cuota |
| Backend codex/cuenta-por-audio, antes de este cambio | 523b12f8aa3b4abb3b39aaf0994d1e73258cdab2 | Un commit adelante, sin divergencias; agrega validación, configuración y proveedor nativo de audio |
| Android codex/cuenta-por-audio | 8da16c7085746b9be1bab670a53a08667afd831d | Graba AAC/MP4, 96 kbps, 44,1 kHz, hasta 60 s y 2 MB; manda audio/mp4 y clients=[] |
| Endpoint público /api/health | Inspección GET sin credenciales | HTTP 200, {"status":"ok","version":"0.1.0"}; no informa commit, capacidades ni configuración de audio |

GitHub informa builds Vercel exitosos para los commits de master y de la rama de audio. Eso demuestra que ambos fueron construidos, pero no cuál está asociado actualmente al alias de producción. No hay herramientas conectadas para leer proyectos, variables privadas o asignaciones de dominios en Vercel. La página pública del deployment no permitió obtener esos metadatos. Por tanto, **no se confirmó el SHA real de producción ni sus variables**.

El comportamiento informado es consistente con llamar desde Android de la rama nueva al despliegue anterior: master rechaza audio. Si ya estuviera desplegada la rama de audio, falta el código/status exacto del fallo para distinguir configuración ausente de rechazo de Gemini. El rechazo MIME por Gemini es otro riesgo concreto: la rama reenviaba audio/mp4, mientras la documentación de Gemini lista audio/m4a para M4A. No se hizo una llamada real para atribuirle el error observado.

## Cambios preparados

- Conserva POST /api/v1/readings con audio/mp4 y los bytes originales.
- Normaliza solo el MIME para Gemini a audio/m4a, usando generateContent nativo y salida JSON.
- Conserva fotos/texto en Chat Completions, Bearer del teléfono, Redis, cuotas y validación de resultados.
- Diferencia errores del proveedor sin reenviar cuerpos ni secretos.
- Publica versión 0.2.0, capacidades, estado de configuración de audio y commit en health.
- Añade comprobación de configuración offline y pruebas de integración HTTP con Gemini simulado.

## Validación

- Base de la rama: 22 pruebas correctas antes de los cambios.
- Resultado final: 28 pruebas correctas y comprobación de sintaxis correcta.
- Incluye flujo HTTP completo con payload Android, herencia de Gemini, conservación exacta de bytes, MIME normalizado, resultados y total 4300, rechazo previo a cuota, cuota agotada, regresión de fotos/texto y ausencia de secretos en health/errores.
- Los archivos mínimos de prueba validan transporte y firma; no prueban decodificación de un AAC real.
- No se consultó Gemini, no se usaron tokens del teléfono, no se consumió saldo/cuota y no se modificó producción.

## Pasos pendientes, antes de producción

1. Revisar el PR hacia master. No fusionarlo hasta autorizar el despliegue: la integración Git de Vercel puede publicar automáticamente al fusionar.
2. En Vercel, verificar Production Branch, commit asociado a fiado-backend.vercel.app y nombres de variables del entorno Production sin compartir valores.
3. Confirmar AI_BASE_URL en el dominio oficial generativelanguage.googleapis.com y AI_MODEL con entrada de audio. Si ya usa gemini-3.5-flash-lite puede heredarse. Alternativamente fijar AUDIO_MODEL con ese ID y AUDIO_API_KEY si no puede heredarse la clave de Google. No sustituir la configuración funcional de fotos.
4. Una clave restringida debe permitir Gemini Generative Language y generateContent. Revisar permisos en el panel, sin probar inferencias todavía.
5. Tras aprobación, fusionar y esperar el deployment Production. Verificar /api/health: version 0.2.0, capabilities.audio=true, audio_configured=true y commit aprobado.
6. Solo con autorización para inferencia real, enviar una grabación ficticia desde Android y revisar movimientos y total; probar también una foto. Hasta ese momento, la decodificación y calidad real siguen pendientes.

Rollback: volver al deployment anterior desde Vercel si aparece una regresión. Android debe conservar manejo del error de audio no disponible; las fotos y tokens mantienen el contrato anterior.
