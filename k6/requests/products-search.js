import http from 'k6/http';

const baseUrl = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

export default function buscarProdutos(queryString = '', tags = {}) {
  return http.get(`${baseUrl}/search/products?${queryString}`, { tags });
}
