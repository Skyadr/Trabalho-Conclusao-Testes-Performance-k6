# Testes de performance — API E-commerce

Dois cenários k6 para `http://localhost:3000`: modelo fechado com 50 VUs e modelo aberto com taxa de chegada configurável. O Swagger da API deve documentar os endpoints usados abaixo.

## Estrutura do projeto

```text
k6/
  modelo-fechado.js       # entrada do cenário de 50 VUs
  modelo-aberto.js        # entrada do cenário por throughput
  setup.js                # login administrativo feito uma vez antes da carga
  common.js               # jornada, checks, massa, métricas e think time
  requests/               # um módulo HTTP por chamada/endpoint
    auth-login.js
    auth-register.js
    products-list.js
    products-search.js
    categories-list.js
    auth-me.js
    cart-get.js
massaDeDados.json
```

Cada módulo em `k6/requests/` importa `http` de `k6/http`, define `baseUrl` a partir de `__ENV.BASE_URL || 'http://localhost:3000'`, contém uma função dedicada à chamada HTTP e a exporta como `default`. Os módulos de endpoints protegidos recebem o token JWT e enviam `Authorization: Bearer ...`. O registro recebe token opcional e segue o contrato da API (`name`, `email`, `password`).

## Conceitos aplicados

| Conceito | Onde está aplicado |
| --- | --- |
| Módulo por tipo de chamada | `k6/requests/`: cada arquivo representa uma operação HTTP independente e exporta sua função default. |
| Reuso dos módulos | `k6/common.js` orquestra a jornada importando cada operação; `k6/setup.js` reutiliza o módulo de login. |
| Variável `BASE_URL` | Lida por cada módulo de request via `__ENV.BASE_URL`; fallback para `http://localhost:3000`. |
| Rampa e duração | `modelo-fechado.js` e `modelo-aberto.js`: stages 10 s de ramp-up, 30 s de patamar, 10 s de ramp-down (50 s no total). |
| Modelo fechado | `modelo-fechado.js`: executor `ramping-vus`, subindo de 0 até 50 VUs. |
| Modelo aberto | `modelo-aberto.js`: executor `ramping-arrival-rate`, taxa configurável por `TARGET_RATE` (padrão 10 iterações/s). |
| Think time | `sleep(1)` ao final da jornada em `k6/common.js`. |
| Checks 2xx | `check2xx()` em `k6/common.js` verifica status de 200 a 299 para cada chamada da carga; login também verifica token JWT. |
| Thresholds | p95 por endpoint abaixo de 400 ms; erros da aplicação abaixo de 1% por endpoint e no total; checks e sucesso de negócio acima de 99%; iterações descartadas abaixo de 1 no modelo aberto. |
| Erros da aplicação (< 1%) | `ecommerce_app_errors` em `k6/common.js`: conta só HTTP 5xx e requests sem resposta (status 0: timeout ou conexão recusada). Respostas 4xx ficam de fora porque indicam requisição inválida enviada pelo próprio teste. Esse critério substitui o `http_req_failed < 1%`, que contaria também os 4xx; o `http_req_failed` continua no resumo apenas como diagnóstico. |
| Dados dinâmicos | `common.js` usa modelo, ID temporal da execução e VU no nome/email, evitando colisões entre execuções e VUs. |
| Reuso de resposta | `setup.js` autentica a conta administrativa, extrai o JWT e o compartilha; `common.js` reutiliza o token no perfil e nos pedidos. Após cadastrar cliente, extrai outro JWT e o usa no carrinho. |
| Variáveis de ambiente | `BASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NEW_USER_PASSWORD`, `DATA_FILE` e `TARGET_RATE`. |
| Data Driven Test | `massaDeDados.json` é carregado uma vez via `SharedArray` em `common.js`; fornece dados de cadastro e parâmetros de catálogo. |
| Função `setup()` | Implementada em `k6/setup.js`, chamada uma vez antes da carga pelos dois entrypoints. Faz login administrativo e devolve JWT e identificador da execução. |
| Métricas customizadas | `ecommerce_request_success` e `ecommerce_app_errors` (Rate), `ecommerce_journey_duration` (Trend), `ecommerce_users_registered` e `ecommerce_journeys` (Counter), em `common.js`. |

## Endpoints cobertos

- `POST /auth/register`
- `POST /auth/login` (setup e login do cliente de teste)
- `GET /products`
- `GET /search/products`
- `GET /categories`
- `GET /auth/me` (protegido por JWT)
- `GET /cart` (protegido por JWT)

## Configuração e execução

Na raiz do projeto, rode um cenário por vez. Não é preciso definir nenhuma variável de ambiente:

```powershell
k6 run .\k6\modelo-fechado.js
k6 run .\k6\modelo-aberto.js
```

Os scripts usam valores padrão definidos no código:

| Variável | Padrão |
| --- | --- |
| `BASE_URL` | `http://localhost:3000` |
| `ADMIN_EMAIL` | `admin@ecommerce.local` |
| `ADMIN_PASSWORD` | `123456` |
| `NEW_USER_PASSWORD` | `LoadTest123!` |
| `DATA_FILE` | `../massaDeDados.json` (relativo à pasta `k6/`, ou seja, o arquivo na raiz do projeto) |
| `TARGET_RATE` | `10` (iterações por segundo do cenário aberto) |

Para sobrescrever algum valor, use `--env` (por exemplo, `k6 run --env TARGET_RATE=20 .\k6\modelo-aberto.js`) ou defina a variável no PowerShell (`$env:BASE_URL = '...'`). Caminhos relativos em `DATA_FILE` são resolvidos a partir da pasta `k6/`.

### Executar pelo VS Code

1. Abra `E-commerce-k6.code-workspace` no VS Code (ou abra esta pasta como workspace).
2. Inicie a API E-commerce em `http://localhost:3000`.
3. Abra **Terminal → Run Task...** (`Ctrl+Shift+P` e procure **Tasks: Run Task**) e escolha um dos dois itens `k6: ...`.
4. Os tasks usam o `k6` disponível no `PATH` e executam os scripts sem `--env`, com os valores padrão listados acima.

O arquivo `massaDeDados.json` fica na raiz do workspace e é carregado em `SharedArray` por `k6/common.js`. O caminho padrão (`../massaDeDados.json`) é resolvido a partir da pasta `k6/`, então o arquivo é encontrado sem depender da pasta atual do terminal.

## Resultados e diagnóstico SLO

Os resultados não são versionados: cada execução gera dados novos, de acordo com o estado da API no momento do teste.

Ao final de cada execução, o k6 mostra no terminal o resumo da carga. Os thresholds de SLO aparecem por endpoint, marcados com ✓ (aprovado) ou ✗ (excedido):

- latência: `p(95)<400` por endpoint e `p(95)<1000` no total da fase de carga;
- erros da aplicação (5xx ou sem resposta): `ecommerce_app_errors` com `rate<0.01` por endpoint e no total;
- checks de status 2xx: `rate>0.99`;
- duração da jornada completa: `p(95)<2000`;
- modelo aberto: nenhuma iteração descartada (`dropped_iterations`).

Se algum threshold for excedido, o k6 termina com exit code `99`. Se todos forem aprovados, termina com `0`.

Para guardar os resultados de uma execução em arquivo:

```powershell
# Resumo das métricas em JSON
k6 run --summary-export resultados.json .\k6\modelo-fechado.js

# Relatório HTML do dashboard web do k6
$env:K6_WEB_DASHBOARD = 'true'
$env:K6_WEB_DASHBOARD_EXPORT = 'report.html'
k6 run .\k6\modelo-aberto.js
```

Os arquivos `report.html` e `resultados.json` estão no `.gitignore`, então os resultados locais não são enviados ao repositório.

## Evidências entregues

A pasta [`evidencias/`](evidencias/) guarda uma execução de referência (07/12/2026) e **é versionada**:

- **Web dashboard do k6 (HTML):** [`evidencias/dashboard-modelo-fechado.html`](evidencias/dashboard-modelo-fechado.html) e [`evidencias/dashboard-modelo-aberto.html`](evidencias/dashboard-modelo-aberto.html), gerados com `K6_WEB_DASHBOARD_EXPORT`.
- **Documento de evidências:** [`evidencias/EVIDENCIAS.md`](evidencias/EVIDENCIAS.md). Também em PDF: [`evidencias/EVIDENCIAS.pdf`](evidencias/EVIDENCIAS.pdf). Mostra os endpoints acima do SLO (`GET /products` com p95 de 818 ms e `GET /search/products` com p95 de 2,02 s, contra o limite de 400 ms), confirma 0% de erros da aplicação e reúne o código das requests, a request reproduzida com curl sem carga e sob carga, os thresholds violados, o resumo JSON e prints dos dashboards.