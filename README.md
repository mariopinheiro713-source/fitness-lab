# Fitness Lab (PWA Offline)

Aplicação web progressiva (PWA) pessoal, 100% estática e offline-first, alojada em GitHub Pages. **Não contém quaisquer dados pessoais, registos de peso ou segredos** — todos os dados pessoais ficam exclusivamente no Google Sheet privado do utilizador, sincronizados via Google Apps Script Web App (`POST text/plain` + token local).

## Funcionalidades
- **Hoje:** metas diárias (kcal, proteína, hidratos, gordura), refeições rápidas em 1 toque, sugestão dinâmica de jantar + marmita em **peso cozinhado**, opções de emergência sem apetite (≥30 g proteína, zero leite líquido) e registo de refeição livre.
- **Cozinha (2 modos):** *«Sugere-me hoje»* e *«Escolher ingredientes»* com receitas apetitosas reais, despensa interativa, pesquisa offline na Tabela Portuguesa **INSA PortFIR v7.1 (1.376 alimentos)**, consulta de código de barras EAN via Open Food Facts e lista de compras semanal por supermercado.
- **Treino:** fila contínua Torso/Pernas (`Upper A → Lower A → Upper B → Lower B`), modo Express 35 min, dupla progressão, temporizador de descanso, proteção faseada pós-excisão torácica e demonstrações animadas offline (`0.jpg`/`1.jpg`).
- **Progresso & Rotina:** gráfico peso vs. tendência EWMA, importação de CSV da **RENPHO Health** (calibração inicial 60/40 Mifflin-St Jeor / Katch-McArdle), check-in de sono/passos/humor e recursos oficiais de apoio em Portugal.

## Atribuições & Licenças de Dados
- **Base nutricional PT:** Fonte: Base de Dados da Composição de Alimentos. Instituto Nacional de Saúde Doutor Ricardo Jorge, I. P. - INSA. v 7.1 - 2026.
- **Fotos de exercícios:** [`yuhonas/free-exercise-db`](https://github.com/yuhonas/free-exercise-db) (The Unlicense / Domínio Público).
- **Produtos embalados (EAN):** [Open Food Facts](https://world.openfoodfacts.org/) (ODbL / DbCL).
