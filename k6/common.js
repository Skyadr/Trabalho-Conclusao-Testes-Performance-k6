import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';
import cadastrarUsuario from './requests/auth-register.js';
import autenticarUsuario from './requests/auth-login.js';
import listarProdutos from './requests/products-list.js';
import buscarProdutos from './requests/products-search.js';
import listarCategorias from './requests/categories-list.js';
import consultarPerfil from './requests/auth-me.js';
import consultarCarrinho from './requests/cart-get.js';

const NEW_USER_PASSWORD = __ENV.NEW_USER_PASSWORD || 'LoadTest123!';
// open() resolve caminhos relativos a partir deste arquivo (pasta k6/), por isso o "../".
const DATA_FILE = __ENV.DATA_FILE || '../massaDeDados.json';

export const fixtures = new SharedArray('ecommerce test data', () => JSON.parse(open(DATA_FILE)));
export const ecommerceRequestSuccess = new Rate('ecommerce_request_success');
export const ecommerceJourneyDuration = new Trend('ecommerce_journey_duration', true);
export const ecommerceUsersRegistered = new Counter('ecommerce_users_registered');
export const ecommerceJourneys = new Counter('ecommerce_journeys');
// Erros da aplicação: HTTP 5xx ou nenhuma resposta (status 0: timeout/conexão recusada).
// 4xx não entram aqui, pois indicam requisição inválida enviada pelo próprio teste.
export const ecommerceAppErrors = new Rate('ecommerce_app_errors');

const endpointNames = [
  'auth_register', 'customer_login', 'products_list',
  'search_products', 'categories_list', 'admin_profile', 'cart_read',
];
export const endpointSloThresholds = endpointNames.reduce((thresholds, endpoint) => {
  thresholds[`http_req_duration{phase:load,endpoint:${endpoint}}`] = ['p(95)<400'];
  thresholds[`ecommerce_app_errors{phase:load,endpoint:${endpoint}}`] = ['rate<0.01'];
  thresholds[`ecommerce_request_success{endpoint:${endpoint}}`] = ['rate>0.99'];
  return thresholds;
}, {});

let customerToken = '';
let customerRegistered = false;

function isApplicationError(response) {
  return response.status === 0 || response.status >= 500;
}

function recordAppError(response, endpoint, model) {
  const appError = isApplicationError(response);
  check(response, { [`${endpoint} sem erro da aplicação (5xx)`]: () => !appError }, {
    phase: 'load', endpoint, model,
  });
  ecommerceAppErrors.add(appError, { phase: 'load', endpoint, model });
}

function check2xx(response, endpoint, model) {
  recordAppError(response, endpoint, model);
  const ok = response.status >= 200 && response.status < 300;
  check(response, { [`${endpoint} returns 2xx`]: () => ok }, {
    phase: 'load', endpoint, model,
  });
  ecommerceRequestSuccess.add(ok, { endpoint, model });
  return ok;
}

function registerOneCustomer(data, model) {
  if (customerRegistered) return;

  const customer = fixtures[(__VU - 1) % fixtures.length].customer;
  const email = `${customer.emailPrefix}.${model}.${data.runId}.${__VU}@ecommerce.local`;
  const name = `${customer.name} ${model}-${data.runId}-${__VU}`;
  const registerTags = { phase: 'load', endpoint: 'auth_register', model };
  const registration = cadastrarUsuario(name, email, NEW_USER_PASSWORD, data.adminToken, registerTags);
  const created = check2xx(registration, 'auth_register', model);
  if (created) ecommerceUsersRegistered.add(1, { model });

  const loginTags = { phase: 'load', endpoint: 'customer_login', model };
  const login = autenticarUsuario(email, NEW_USER_PASSWORD, loginTags);
  recordAppError(login, 'customer_login', model);
  let loginBody = {};
  try { loginBody = login.json(); } catch (_) { /* invalid response is reported by check */ }
  const hasToken = login.status >= 200 && login.status < 300 && Boolean(loginBody.token);
  check(login, { 'customer_login returns 2xx with token': () => hasToken }, {
    phase: 'load', endpoint: 'customer_login', model,
  });
  ecommerceRequestSuccess.add(hasToken, { endpoint: 'customer_login', model });
  if (hasToken) customerToken = loginBody.token;
  customerRegistered = true;
}

export function runEcommerceJourney(data, model) {
  const startedAt = Date.now();
  registerOneCustomer(data, model);

  const query = fixtures[(__VU + __ITER - 1) % fixtures.length].catalogQuery;
  const queryString = `category=${encodeURIComponent(query.category)}&search=${encodeURIComponent(query.search)}&minPrice=${query.minPrice}&maxPrice=${query.maxPrice}&page=${query.page}&limit=${query.limit}`;
  const searchString = `q=${encodeURIComponent(query.search)}&category=${encodeURIComponent(query.category)}&minPrice=${query.minPrice}&maxPrice=${query.maxPrice}&page=${query.page}&limit=${query.limit}`;
  const tags = (endpoint) => ({ phase: 'load', endpoint, model });

  check2xx(listarProdutos(queryString, tags('products_list')), 'products_list', model);
  check2xx(buscarProdutos(searchString, tags('search_products')), 'search_products', model);
  check2xx(listarCategorias(tags('categories_list')), 'categories_list', model);
  check2xx(consultarPerfil(data.adminToken, tags('admin_profile')), 'admin_profile', model);
  check2xx(consultarCarrinho(customerToken || data.adminToken, tags('cart_read')), 'cart_read', model);

  ecommerceJourneyDuration.add(Date.now() - startedAt, { phase: 'load', model });
  ecommerceJourneys.add(1, { phase: 'load', model });
  sleep(1);
}
