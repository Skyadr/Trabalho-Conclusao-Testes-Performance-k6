import http from 'k6/http';

const baseUrl = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

export default function listarProdutos(queryString = '', tags = {}) {
  const suffix = queryString ? `?${queryString}` : '';
  return http.get(`${baseUrl}/products${suffix}`, { tags });
}
