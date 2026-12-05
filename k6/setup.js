import autenticarUsuario from './requests/auth-login.js';

const adminEmail = __ENV.ADMIN_EMAIL || 'admin@ecommerce.local';
const adminPassword = __ENV.ADMIN_PASSWORD || '123456';

export function setup() {
  if (!adminPassword) {
    throw new Error('Configure ADMIN_PASSWORD no ambiente antes da execução.');
  }

  const response = autenticarUsuario(adminEmail, adminPassword, {
    phase: 'setup',
    endpoint: 'admin_login',
  });

  let body = {};
  try { body = response.json(); } catch (_) { /* token check below reports the failure */ }
  if (response.status < 200 || response.status >= 300 || !body.token) {
    throw new Error(`Admin login falhou (HTTP ${response.status}); JWT não retornado.`);
  }

  return { adminToken: body.token, runId: Date.now().toString(36) };
}
