# Fitness Lab — Comida Real, Treino & Progresso (PWA Offline v2)

Web App progressiva (PWA) offline-first, construída em HTML/CSS/ES Modules puros (zero build, zero dados pessoais no código), pensada para Android (instalável no ecrã principal) e sincronizável com um Google Sheet privado via Google Apps Script.

## Funcionalidades v2
- **Design vibrante com modo Claro & Escuro (1 toque):** paleta enérgica esmeralda/solar/azul com alternância instantânea no topo.
- **Hoje:** painel diário de calorias e macros, linha temporal completa do dia (Pequeno-almoço, Meio da manhã, Almoço, Lanche da tarde com pão de mistura ou iogurte, Jantar e Creatina à noite), destaque diário com fotografia e opções sem apetite / refeição livre.
- **Cozinha:** 22 receitas virais e portuguesas de alta proteína com fotos, passos detalhados, **seletor real de molhos com instruções passo a passo**, modo "Escolher ingredientes", filtro `⚡ Só rápidas (≤15 min)`, ligação direta ao **Gemini Web**, despensa portuguesa com 58 ingredientes (Mercadona, Continente, Lidl, Pingo Doce, Auchan), leitor EAN (Open Food Facts) e pesquisa offline na tabela oficial **INSA PortFIR v7.1** (1.376 alimentos).
- **Treino:** protocolo Upper/Lower 4× em fila contínua, agnóstico de ginásio, com 6 exercícios / 16 séries por sessão em todas as fases, demonstração animada offline de 45 exercícios, registo completo multi-série (`S1`, `S2`, `S3`...), cronómetro de descanso manual e automático, e separador **Evolução & Recordes** (e1RM Epley, PRs 🏆, volume e dicas de progressão).
- **Progresso:** gráfico de **Peso & Tendência Real** (EWMA) com explicação clara, importação de histórico CSV da balança RENPHO Health e registo rápido de cintura.
- **Rotina:** check-in diário alinhado (com suporte a passos automáticos via Android Health Connect), citações motivacionais de personalidades históricas (*Dose Diária de Foco*), cartões «Se–Então» interativos e sincronização com Google Sheet.

## Atribuição de Dados
- **Tabela Nutricional Portuguesa:** Base de Dados da Composição de Alimentos, Instituto Nacional de Saúde Doutor Ricardo Jorge, I.P. — INSA, v7.1 (2026).
- **Demonstrações de Exercícios:** Imagens otimizadas do repositório open-source `yuhonas/free-exercise-db` (Unlicense / Public Domain).
