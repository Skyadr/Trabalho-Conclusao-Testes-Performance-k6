import http from 'k6/http';

const baseUrl = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

export default function cadastrarUsuario(nome, email, password, token, tags = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  return http.post(
    `${baseUrl}/auth/register`,
    JSON.stringify({ name: nome, email, password }),
    { headers, tags },
  );
}
