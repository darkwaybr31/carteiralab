# CarteiraLab — Estudo e Rebalanceamento de Carteira

Aplicação web completa (**FastAPI + SQLite + React + TypeScript + Tailwind CSS**) para estudo, acompanhamento multiativo e rebalanceamento de carteira de investimentos.

## O que está pronto (Versão Institucional Completa — Ondas 1 a 5)
- **Suporte às 5 classes de ativos:** Ações BR (B3), FIIs, Renda Fixa (Prefixado, % CDI e IPCA + taxa), Internacional (EUA/Global em USD) e Criptomoedas.
- **Modelagem por transações, Importador B3 (CSV/XLSX) e Eventos Corporativos:** compras, vendas, proventos, **desdobramentos/grupamentos (`split`)** e **bonificações (`bonus`)** com ajuste automático de preço médio e **Importador oficial B3 (Negociação e Movimentação)** com deduplicação automática.
- **Dados Oficiais do Brasil (Custo Zero):** Curva soberana real do **Tesouro Direto** (Prefixado + IPCA+ + Inflação Implícita/Breakeven), **Boletim Focus ao vivo (BCB Olinda OData)**, **CVM Dados Abertos** (balanços DFP auditados de ações B3 e Informe Mensal oficial de FIIs em cache SQLite) e séries BCB SGS (CDI, IPCA, PTAX).
- **Performance, XIRR vs. TWR & Atribuição Cambial:** sistema de cotas (**TWR**) vs. **XIRR (MWR)** + *Behavior Gap*, comparação com **CDI, IBOV, IPCA e S&P 500 (BRL)**, e decomposição exata de retorno (**Valorização Local + Proventos + Efeito Câmbio USD/BRL**).
- **Motor Tributário IRPF Brasil & Bola de Neve 12m:** Isentômetro mensal R\$ 20k (Ações BR, DARF 6015), ETFs/BDRs (15%, sem isenção), day trade (20%), FIIs (20%, DARF 6015), JCP com IR retido, Exterior **Lei 14.754/2023** (15% anual), Cripto custódia Nacional (R\$ 35k GCAP) vs. Estrangeira, compensação estritamente segregada de prejuízos, **Tax-Loss Harvesting**, relatório **Bens e Direitos** (CSV) e projeção **Bola de Neve de Proventos 12m** com agenda de Datas-Com.
- **Risco & Quant Lab Institucional:** volatilidade, **Sharpe/Sortino**, **Max Drawdown**, Beta, VaR 95%, HHI, Heatmap de Correlação, **Stress Testing de 6 Crises/Choques Macro**, **Fronteira Eficiente de Markowitz** (Mínima Variância, Máximo Sharpe e **Risk Parity ERC**) e **Regressão de Fatores Fama-French** (`obb.famafrench.factors`).
- **Página do ativo:** preço, posição, indicadores comparados às ações ou aos FIIs mais negociados da B3, resultados por trimestre, preço justo com premissas editáveis, tese com preço-teto, extrato, comunicados e notícias, em abas com endereço próprio.
- **Laboratório Fundamentalista Pro & Simulador FIRE:** **DuPont ROE**, **WACC & EVA (ROIC − WACC)**, **Piotroski F-Score (0–9)**, **Altman Z-Score**, Graham, Bazin, Gordon DDM, FCD 2 estágios, **DCF Reverso**, **Matriz de Sensibilidade 5×5**, Caderno de Tese & Preço-Teto e **Simulador Monte Carlo FIRE** (500 cenários).
- **Governança Comportamental, Alertas & Tear-Sheet:** **IPS (Política de Investimentos)** com score automático de aderência, **Diário de Decisões (Pre-Mortem & Post-Mortem)** com retorno desde a decisão, **Central de Alertas Inteligentes** (preço, margem de segurança, concentração e limite fiscal R\$ 20k) e **Tear-Sheet Institucional exportável (HTML/PDF)**.
- **CarteiraLab // Terminal (OpenBB v5 + Bloomberg-Style):** workspace separado com **11 funções (`GP`, `DES/ANR/DVD`, `FA`, `RV`, `YCRV/ECO`, `MOST/HEAT`, `PORT`, `CN`, `ERN`, `OWN`, `OMON`)**, **Curva Tripla (BR × EUA × Zona do Euro ECB)** + **ECO Macro Nowcast** (Atlanta GDPNow, Cleveland Inflation, NY Fed SOFR/GSCPI/CMDI, OECD CLI), **Opções & IV30 (`OMON` Cboe)**, **Watchlists persistidas no SQLite**, **Modo Split** (`GP` + módulo analítico lado a lado), **Modo Imparcial** (carteira como overlay opcional), Command Bar (`/`) e gráficos `lightweight-charts`.

## Como executar localmente

### 1. Backend (FastAPI)
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```
API docs (Swagger): `http://127.0.0.1:8000/docs`

### 2. Frontend (React + Vite)
Em outro terminal:
```powershell
cd frontend
npm.cmd run dev
```
Acesse no navegador: `http://localhost:5173`

### 3. OpenBB Platform v5 REST API (Opcional — ativa dados OpenBB v5 ao vivo no Terminal)
Com o ambiente `.venv-openbb` (Python 3.11.5+, `openbb>=5.0.0`):
```powershell
.\.venv-openbb\Scripts\openbb-api.exe --port 6900
```
Ou para criar do zero:
```powershell
py -3.12 -m venv .venv-openbb
.\.venv-openbb\Scripts\pip install openbb
.\.venv-openbb\Scripts\openbb-build.exe
.\.venv-openbb\Scripts\openbb-api.exe --port 6900
```
A configuração local do OpenBB v5 fica em `openbb.toml`. Provedores v5 suportados: `nasdaq` (padrão), `cboe`, `sec`, `tmx`, `federal_reserve`, `fred` e `ecb` (os provedores legados da v4 como `yfinance`, `fmp`, `polygon` e `intrinio` foram removidos no OpenBB v5).

## Navegação
- **Início** reúne pendências (DARFs, eventos não lançados, alertas, vencimentos, cotações antigas) e os próximos 30 dias.
- **Comunicados** lista fatos relevantes, avisos e proventos entregues à CVM, com link para o documento. **Atualizar** busca os novos.
- Depois de **Sincronizar CVM**, os indicadores usam os últimos 12 meses dos balanços trimestrais.
- **Metas** acompanha objetivos com valor e prazo: quanto falta, o aporte mensal necessário e se o seu ritmo basta. Tudo em dinheiro de hoje.
- **Corretoras** mostra o que está em cada instituição. A corretora vem da importação da B3, do formulário de transação ou do preenchimento em lote.
- **Renda fixa** mostra o valor líquido de IR e IOF de cada título e compara duas ofertas, como CDB e LCI, já com a Lei 15.588/2026.
- **Ocultar valores** esconde valores e quantidades da carteira; preços de mercado e percentuais continuam visíveis.
- O menu lateral mostra todas as telas; no celular, as áreas ficam na barra inferior.
- Clicar no código de um ativo abre a página dele: posição, preço, extrato, indicadores, tese, alertas, diário e notícias.
- **Catálogo de ativos:** ao iniciar, o app baixa por trás a lista de tudo o que é negociado na B3 e nas bolsas dos EUA (cerca de 13,7 mil ativos) e a renova a cada 7 dias. Fica em `backend/data/mercado.db`, separado da carteira e fora dos backups. A situação aparece em **Configurações**.
- **Menu por assunto:** 14 itens em cinco grupos. Páginas do mesmo assunto são abas (ex.: Posições reúne Todas, Renda fixa e Por corretora). Cada ativo mostra se está na carteira, se você o acompanha (estrela) ou se está fora.
- **Resultado:** em todas as telas é a soma da valorização do que você tem, das vendas já feitas e dos proventos. O percentual é sobre tudo o que já foi investido. No gráfico do patrimônio, a distância até a linha tracejada é esse resultado.
- **Aparência:** em **Configurações → Aparência** há seis temas prontos e o **Seu tema**, montado a partir de uma cor, além de modo claro ou escuro, cantos e espaçamento. O botão **Personalizar**, em Início, Posições e Rentabilidade, escolhe os blocos, a ordem e a coluna de cada um. O menu lateral pode ser recolhido. Tudo fica salvo no navegador, fora do backup.
- **Base visual:** letras, tabelas, botões e os temas prontos ficam em `frontend/src/index.css`; o tema próprio é calculado em `frontend/src/utils/theme.ts`, que garante contraste mínimo de 4,5. `tests/visual.test.ts` impede que as telas voltem a usar cores e tamanhos soltos. As janelas usam `Dialog.tsx`, que cuida do foco e da tecla Esc. Só o Terminal tem visual próprio.
- **Explorar ativos** filtra a B3 inteira por tipo, liquidez, P/L, P/VP, yield e ROE. **Atualizar balanços (CVM)** baixa os dados de todas as empresas e FIIs. Preços: arquivo oficial da B3, renovado ao iniciar o app; nos EUA, só os ativos que estão na tela.
- **Ctrl+K** busca ativos (da carteira e do catálogo), telas e ações. No Terminal, a tecla `/` continua abrindo os comandos.
- Cada tela tem endereço próprio (ex.: `#/impostos`, `#/terminal/WEGE3.SA/FA`), então F5, Voltar e favoritos funcionam.
- No Terminal, o endereço guarda também o período, a comparação e o segundo painel (ex.: `?periodo=5A&comparar=^BVSP&painel=FA`).
- Na linha de comando do Terminal, as setas escolhem uma sugestão, Enter executa, Tab completa e Esc fecha.
- Para ações da B3, `ERN` mostra os resultados trimestrais e `CN` os comunicados, ambos da CVM (baixe em **Mercado → Explorar ativos → Atualizar balanços (CVM)** e em **Comunicados → Buscar novos**).

## Backup e segurança dos dados
- Em **Configurações → Backup**, você baixa, salva e restaura todos os dados. As cópias locais ficam em `backend/data/backups/`.
- O app salva uma cópia automática antes de restaurar um backup, de restaurar a carteira de exemplo e de atualizar a estrutura do banco. São mantidas as 10 cópias automáticas mais recentes; as manuais nunca são apagadas.
- A API só aceita alterações vindas de páginas locais (`localhost` / `127.0.0.1`). Para liberar outro endereço, defina `CARTEIRALAB_ALLOWED_HOSTS` (nomes separados por vírgula).
- `CARTEIRALAB_DATA_DIR` muda a pasta do banco. Mudanças em tabelas existentes devem ser registradas em `backend/app/migrations.py`.

## Testes do Backend
```powershell
cd backend
.\.venv\Scripts\pytest.exe
```
