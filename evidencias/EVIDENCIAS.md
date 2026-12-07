# Evidências — latência acima do SLO em `GET /products` e `GET /search/products`

**Execução:** 07/12/2026, 19:13 (modelo fechado) e 19:14 (modelo aberto) · **Ferramenta:** k6 v2.4.0 · **Alvo:** API E-commerce em `http://localhost:3000`

**Critérios avaliados (por endpoint, na fase de carga):**
- **Latência:** p95 de `http_req_duration` **< 400 ms**.
- **Erros da aplicação:** taxa **< 1%**. Contam como erro da aplicação as respostas **HTTP 5xx** e as requests **sem resposta** (status 0: timeout ou conexão recusada). Respostas **4xx não contam**, porque indicam uma requisição inválida enviada pelo próprio teste, e não uma falha da API.

## 1. Resumo do problema

Com **50 usuários simultâneos** (modelo fechado), dois endpoints de catálogo ficaram acima do SLO de latência. Todos os outros endpoints da jornada continuaram abaixo de 140 ms:

| Endpoint | Métrica (tag k6) | p95 obtido | SLO | Excesso | Mediana | Erros da aplicação (5xx) |
|---|---|---|---|---|---|---|
| `GET /products` | `http_req_duration{phase:load,endpoint:products_list}` | **818 ms** | < 400 ms | **2,0×** | 806 ms | 0% (0 de 657) |
| `GET /search/products` | `http_req_duration{phase:load,endpoint:search_products}` | **2,02 s** | < 400 ms | **5,1×** | 2,01 s | 0% (0 de 646) |

Por causa disso, o k6 encerrou o modelo fechado com **exit code 99** (thresholds violados). Também estouraram dois limites derivados: o p95 total da fase de carga (2,01 s, para um limite de 1 s) e o p95 da jornada completa (2,87 s, para um limite de 2 s).

O critério de **erros da aplicação foi atendido** em todos os endpoints e nos dois modelos (0 erros em 3 341 e em 2 040 requests). O problema é **só de latência**: a API responde HTTP 200 com o corpo correto, mas devagar. Ele **depende da concorrência**: a mesma request leva cerca de 60 a 135 ms sem carga e cerca de 200 ms com 10 iterações/s (modelo aberto).

![p95 por endpoint](prints/p95-por-endpoint.png)

## 2. Endpoints localizados e request enviada

### 2.1 Código-fonte das requests

Cada endpoint tem um módulo próprio em `k6/requests/`. As requests que violaram o SLO são:

`k6/requests/products-list.js`
```js
export default function listarProdutos(queryString = '', tags = {}) {
  const suffix = queryString ? `?${queryString}` : '';
  return http.get(`${baseUrl}/products${suffix}`, { tags });
}
```

`k6/requests/products-search.js`
```js
export default function buscarProdutos(queryString = '', tags = {}) {
  return http.get(`${baseUrl}/search/products?${queryString}`, { tags });
}
```

### 2.2 Como a jornada monta a request e marca as métricas

Em `k6/common.js`, a query string vem da massa de dados (`massaDeDados.json`). Cada chamada recebe a tag `endpoint`, e é por essa tag que os thresholds são avaliados por endpoint:

```js
const query = fixtures[(__VU + __ITER - 1) % fixtures.length].catalogQuery;
const queryString  = `category=${...}&search=${...}&minPrice=${...}&maxPrice=${...}&page=${...}&limit=${...}`;
const searchString = `q=${...}&category=${...}&minPrice=${...}&maxPrice=${...}&page=${...}&limit=${...}`;
const tags = (endpoint) => ({ phase: 'load', endpoint, model });

check2xx(listarProdutos(queryString, tags('products_list')), 'products_list', model);
check2xx(buscarProdutos(searchString, tags('search_products')), 'search_products', model);
```

```js
// thresholds gerados para cada endpoint
thresholds[`http_req_duration{phase:load,endpoint:${endpoint}}`] = ['p(95)<400'];
thresholds[`ecommerce_app_errors{phase:load,endpoint:${endpoint}}`] = ['rate<0.01'];
```

### 2.3 Como os erros da aplicação são medidos

A métrica customizada `ecommerce_app_errors` (do tipo Rate) registra cada resposta da fase de carga. O valor é `true` só quando a falha é da aplicação:

```js
// Erros da aplicação: HTTP 5xx ou nenhuma resposta (status 0: timeout/conexão recusada).
// 4xx não entram aqui, pois indicam requisição inválida enviada pelo próprio teste.
export const ecommerceAppErrors = new Rate('ecommerce_app_errors');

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
```

Os dois cenários também têm o limite global `'ecommerce_app_errors{phase:load}': ['rate<0.01']`. Esse critério ficou no lugar do antigo `http_req_failed < 1%`. O `http_req_failed` padrão do k6 trata qualquer status fora de 200–399 como falha, inclusive os 4xx causados pelo próprio teste. Ele continua aparecendo no resumo, mas só como diagnóstico.

### 2.4 Request real reproduzida fora do k6 (curl)

Para isolar o endpoint, enviamos a mesma request que o k6 envia com a primeira linha da massa (`Electronics` / `Notebook`), em dois momentos: **antes** do teste e **durante o patamar de 50 VUs**. O payload é o mesmo (1 860 bytes, mesmo ETag); só o tempo de resposta muda:

![curl sem carga x sob carga](prints/term-curl.png)

| Request | Sem carga | Sob carga (50 VUs) | Aumento |
|---|---|---|---|
| `GET /products?category=Electronics&search=Notebook&minPrice=0&maxPrice=6000&page=1&limit=10` | 135 ms | **810 ms** | ~6× |
| `GET /search/products?q=Notebook&category=Electronics&minPrice=0&maxPrice=6000&page=1&limit=10` | 58 ms | **2 028 ms** | ~35× |

Quase todo o tempo é de espera no servidor (TTFB 0,809 s e 2,028 s). Isso descarta rede e tamanho de payload como causa. Saída completa: `curl-baseline.txt` e `curl-sob-carga.txt`.

## 3. Métricas acima do esperado (saída do k6)

### 3.1 Thresholds de latência violados (✗)

![thresholds de latência](prints/term-thresholds.png)

### 3.2 Thresholds de erros da aplicação (atendidos)

![thresholds de erros da aplicação](prints/term-app-errors.png)

### 3.3 Distribuição da latência e dos erros por endpoint

![métricas HTTP por endpoint](prints/term-http.png)

O que a distribuição mostra:
- **`search_products`:** mediana, p90 e p95 ficam todos em cerca de 2,0 s, e o mínimo é 53 ms. Com carga, quase toda request leva ~2 s: o tempo fica concentrado nesse patamar, em vez de crescer aos poucos.
- **`products_list`:** mediana de 806 ms, p90 de 816 ms e p95 de 818 ms, com picos de até 2,5 s. É outro patamar fixo, em ~800 ms.
- **Os outros endpoints** (`categories_list`, `admin_profile`, `cart_read`), que rodam no mesmo servidor e na mesma iteração, ficaram com p95 entre 9 e 68 ms. A lentidão está **nesses dois endpoints**, não na API inteira nem no gerador de carga.
- **`ecommerce_app_errors` = 0%** em todos os endpoints: a API não devolve erro, só responde devagar.

### 3.4 Arquivo de resumo (JSON)

O `summary-modelo-fechado.json`, gerado com `--summary-export`, traz os mesmos valores em milissegundos. Neste formato do k6, `"thresholds": { "p(95)<400": true }` quer dizer que **o threshold foi violado**, e `false` quer dizer que foi atendido:

```json
"http_req_duration{phase:load,endpoint:products_list}": {
  "min": 55.65, "med": 806.31, "avg": 650.92, "p(90)": 816.24, "p(95)": 818.37, "max": 2515.5,
  "thresholds": { "p(95)<400": true }
},
"http_req_duration{phase:load,endpoint:search_products}": {
  "min": 53.3, "med": 2007.3, "avg": 1447.1, "p(90)": 2017.6, "p(95)": 2020.3, "max": 2155.6,
  "thresholds": { "p(95)<400": true }
},
"ecommerce_app_errors{phase:load,endpoint:search_products}": {
  "passes": 0, "fails": 646, "value": 0,
  "thresholds": { "rate<0.01": false }
}
```

(Em uma métrica Rate, `passes` conta os valores `true`, ou seja, os erros da aplicação: aqui, 0 de 646.)

## 4. Web dashboard do k6 (relatório HTML)

Os relatórios HTML foram gerados pelo próprio k6 com `K6_WEB_DASHBOARD_EXPORT`:
- `dashboard-modelo-fechado.html`: execução que comprova o problema;
- `dashboard-modelo-aberto.html`: execução de comparação.

> O dashboard padrão do k6 mostra as métricas **agregadas** de todas as requests, não por endpoint. A separação por endpoint está nas seções 3.1 a 3.4 (thresholds com tag `endpoint`). No dashboard, o efeito aparece no p95 geral, que fica em cerca de 2 s durante todo o patamar.

### Modelo fechado (50 VUs): overview

O p95 da duração das requests (linha azul do gráfico de cima) sobe para cerca de 2 s quando os VUs passam de ~25 (por volta de 19:13:55) e fica nesse nível até a descida. A linha de "Request Failed" fica em zero o tempo todo. O gráfico "HTTP Request Duration" mostra p90, p95 e p99 em cerca de 2 s, enquanto a média fica em torno de 400 ms: a maior parte das requests da jornada é rápida, mas uma fatia (as duas de catálogo) é muito lenta.

![dashboard fechado - overview](prints/dashboard-modelo-fechado-1-overview.png)

![dashboard fechado - timings](prints/dashboard-modelo-fechado-2-timings.png)

![dashboard fechado - summary](prints/dashboard-modelo-fechado-3-summary.png)

### Modelo aberto (10 iterações/s): comparação

Com uma taxa de chegada controlada e no máximo 20 VUs ativos, os mesmos endpoints ficaram dentro do SLO: `products_list` com p95 de 215 ms e `search_products` com 67 ms. Não houve erros da aplicação, o teste terminou com exit code 0 e nenhuma iteração foi descartada.

No dashboard, a taxa de requests sobe até cerca de 50 req/s e fica estável no patamar, com só ~13 VUs ativos, porque cada iteração termina rápido. O p95 da duração das requests fica em torno de 200 ms durante todo o teste, abaixo da metade do SLO, e a taxa de falhas fica em zero. Os gráficos de Timings mostram que quase todo o tempo é "Request Waiting" (processamento no servidor); conexão, envio e recebimento ficam abaixo de 3 ms.

![dashboard aberto - overview](prints/dashboard-modelo-aberto-1-overview.png)

![dashboard aberto - timings](prints/dashboard-modelo-aberto-2-timings.png)

![dashboard aberto - summary](prints/dashboard-modelo-aberto-3-summary.png)

## 5. Comparação entre os dois modelos

| | Modelo fechado (50 VUs) | Modelo aberto (10 it/s) |
|---|---|---|
| Iterações / requests HTTP | 629 / 3 342 (66 req/s) | 399 / 2 041 (40 req/s) |
| p95 `products_list` | **818 ms ✗** | 215 ms ✓ |
| p95 `search_products` | **2,02 s ✗** | 67 ms ✓ |
| p95 da jornada | **2,87 s ✗** | 285 ms ✓ |
| Erros da aplicação (5xx), limite < 1% | 0% ✓ | 0% ✓ |
| Exit code do k6 | **99** | 0 |

## 6. Conclusão

1. **Endpoints com problema:** `GET /products` e `GET /search/products`.
2. **Sintoma:** com 50 usuários simultâneos, o p95 fica de 2 a 5 vezes acima do SLO de 400 ms (818 ms e 2,02 s). A causa é tempo de processamento no servidor (TTFB), não rede nem tamanho de resposta.
3. **Erros:** o critério de < 1% de erros da aplicação (5xx ou sem resposta) foi atendido, com 0% em todos os endpoints. O problema não aparece como erro, então só um teste de carga com thresholds de latência por endpoint consegue detectá-lo.
4. **Gatilho:** concorrência. A mesma request responde em menos de 140 ms isolada e em menos de 220 ms (p95) a 10 it/s. As latências se concentram em patamares fixos (~0,8 s e ~2,0 s), o que indica um gargalo na camada de catálogo/busca ao atender várias requests em paralelo: por exemplo, uma consulta sem índice, fila ou lock no acesso aos dados, ou um limite de concorrência. A causa raiz precisa ser confirmada no lado da API (logs, plano de execução das consultas, APM).
5. **Impacto:** a jornada completa do usuário passa de 285 ms para 2,87 s no p95.

## 7. Como reproduzir

```powershell
# 1) baseline (sem carga)
curl.exe -s -o NUL -w "%{http_code} %{time_total}s`n" "http://localhost:3000/search/products?q=Notebook&category=Electronics&minPrice=0&maxPrice=6000&page=1&limit=10"

# 2) teste de carga + dashboard HTML + resumo JSON
$env:K6_WEB_DASHBOARD = 'true'
$env:K6_WEB_DASHBOARD_EXPORT = 'evidencias/dashboard-modelo-fechado.html'
k6 run --summary-export evidencias/summary-modelo-fechado.json .\k6\modelo-fechado.js

# 3) repita o passo 1 em outro terminal durante o patamar de 50 VUs (entre 10 s e 40 s do teste)
```

## Arquivos da pasta `evidencias/`

| Arquivo | Conteúdo |
|---|---|
| `EVIDENCIAS.pdf` | Este documento em PDF |
| `dashboard-modelo-fechado.html` / `dashboard-modelo-aberto.html` | Relatórios do web dashboard do k6 (abrir no navegador) |
| `console-modelo-*.txt` | Saída do `k6 run` no terminal (sem as linhas de progresso) |
| `summary-modelo-*.json` | Resumo de métricas gerado com `--summary-export` |
| `curl-baseline.txt` / `curl-sob-carga.txt` | Request e resposta reproduzidas com curl, sem carga e sob carga |
| `prints/` | Capturas dos dashboards, trechos do terminal e o gráfico de p95 por endpoint |
