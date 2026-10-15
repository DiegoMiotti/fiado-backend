// Comprobación local/offline. Nunca consulta Gemini, Redis ni imprime secretos.
import { loadConfig, ensureAudio } from '../src/config.js';
try {
  const config = loadConfig();
  ensureAudio(config);
  console.log(JSON.stringify({
    status: 'configured',
    audio_key_present: Boolean(config.audioKey),
    audio_model: config.audioModel,
    inherits_gemini_key: !process.env.AUDIO_API_KEY && Boolean(config.audioKey),
    inherits_gemini_model: !process.env.AUDIO_MODEL && Boolean(config.audioModel),
    endpoint: 'Gemini generateContent (native)',
    android_mime: 'audio/mp4', gemini_mime: 'audio/m4a',
    note: 'Solo verifica configuración local. No comprueba permisos, cuota ni conectividad.',
  }, null, 2));
} catch {
  console.error('Configuración incompleta: revisar APP_TOKENS_JSON, Redis en producción y AUDIO_API_KEY/AUDIO_MODEL o herencia oficial de Gemini. No se realizaron llamadas externas.');
  process.exitCode = 1;
}
