import http from 'k6/http';

const baseUrl = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

export default function consultarPerfil(token = '', tags = {}) {
  return http.get(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    tags,
  });
}
