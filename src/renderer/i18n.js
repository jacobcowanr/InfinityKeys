// Desktop localization is deliberately opt-in. Missing translations keep their English text.
export const LOCALE_KEY = 'infinitykeys.desktop-language';
export const LANGUAGES = Object.freeze({ en: 'English', es: 'Español' });

const spanish = Object.freeze({
  Sections: 'Secciones',
  Vault: 'Bóveda',
  'Universal Key': 'Clave universal',
  Usage: 'Uso',
  Spend: 'Gastos',
  'Unique Keys': 'Claves únicas',
  'Team Members': 'Miembros del equipo',
  'Keys Audit': 'Auditoría de claves',
  'Free Providers': 'Proveedores gratuitos',
  'Agents & MCP': 'Agentes y MCP',
  'Agent Monitor': 'Monitor de agentes',
  Diagnostics: 'Diagnóstico',
  Settings: 'Configuración',
  Language: 'Idioma',
  'Some screens and messages are still in English.': 'Algunas pantallas y mensajes siguen en inglés.',
  'vault · gateway · mcp': 'bóveda · pasarela · mcp',
  'Vault sections': 'Secciones de la bóveda',
  Keys: 'Claves',
  Tokens: 'Tokens',
  'Leak Scan': 'Búsqueda de filtraciones',
  'Check all': 'Comprobar todas',
  'Import files': 'Importar archivos',
  'Paste keys': 'Pegar claves',
  'Add key': 'Añadir clave',
  'Add a key': 'Añadir una clave',
  'Lock now': 'Bloquear ahora',
  Lock: 'Bloquear',
  'Local vault': 'Bóveda local',
  'Your vault is empty': 'Tu bóveda está vacía',
  'Browse free providers': 'Ver proveedores gratuitos',
  'Search vault': 'Buscar en la bóveda',
  'Show all keys': 'Mostrar todas las claves',
  'No keys match your filter.': 'Ninguna clave coincide con el filtro.',
  Key: 'Clave',
  Secret: 'Secreto',
  Status: 'Estado',
  Checked: 'Última comprobación',
  Valid: 'Válidas',
  Invalid: 'No válidas',
  'Rate-limited': 'Con límite de uso',
  'No credits': 'Sin créditos',
  'Provider down': 'Proveedor no disponible',
  Unchecked: 'Sin comprobar',
  Retired: 'Retiradas',
  Appearance: 'Apariencia',
  General: 'General',
  'Tailscale Settings': 'Configuración de Tailscale',
  Profiles: 'Perfiles',
  Security: 'Seguridad',
  'Export & Import Keys': 'Exportar e importar claves',
  'Recovery Backup': 'Copia de seguridad de recuperación',
  'Git Pre-commit Hook': 'Gancho de Git previo a la confirmación',
  'Danger zone': 'Zona de peligro',
  Save: 'Guardar',
  'Check for updates': 'Buscar actualizaciones',
  'Open data folder': 'Abrir carpeta de datos',
  'Command palette': 'Paleta de comandos',
  'Jump to…': 'Ir a…',
  'No matches': 'No hay coincidencias',
  'New unique key': 'Nueva clave única',
  'Create key': 'Crear clave',
  'Vault passphrase': 'Frase de contraseña de la bóveda',
  'InfinityKeys is locked': 'InfinityKeys está bloqueado',
  'Unlock vault': 'Desbloquear bóveda',
  'Drop to scan for API keys': 'Suelta aquí para buscar claves de API',
  'Allow local workflows (transcription and translation)': 'Permitir flujos de trabajo locales (transcripción y traducción)',
  'Requires Ollama as the only provider, explicit tagged models (no wildcards), an enabled local pipeline, and a loopback connection. No extra cloud access is granted.': 'Requiere Ollama como único proveedor, modelos explícitos con etiqueta (sin comodines), un flujo de trabajo local habilitado y una conexión de bucle local. No concede acceso adicional a la nube.'
});

export function normalizeLocale(value) {
  if (typeof value !== 'string') return 'en';
  const base = value.trim().toLowerCase().split(/[-_]/, 1)[0];
  return Object.hasOwn(LANGUAGES, base) ? base : 'en';
}

export function translate(locale, english) {
  return normalizeLocale(locale) === 'es' && Object.hasOwn(spanish, english) ? spanish[english] : english;
}

export function readLocale(storage) {
  try { return normalizeLocale(storage?.getItem(LOCALE_KEY)); } catch { return 'en'; }
}

export function writeLocale(storage, value) {
  const locale = normalizeLocale(value);
  try { storage?.setItem(LOCALE_KEY, locale); } catch { /* Keep the selection for this session. */ }
  return locale;
}
