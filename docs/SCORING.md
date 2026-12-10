# Pontuação de oportunidades

Código: `src/modules/scoring/` (fatores, pesos, motor) e `src/modules/opportunities/generate.ts`.

## Unidade pontuada

Cada **grupo de conteúdos semelhantes** (tabela `trends`) gera uma oportunidade. Um conteúdo isolado também forma um grupo (estágio “Descoberta individual”), mas nunca é apresentado como tendência.

## Fatores e pesos iniciais

| Fator | Peso | Cálculo (valor 0–1) | Quando fica “sem dados” |
| --- | --- | --- | --- |
| Crescimento observado | 25% | Maior ganho de visualizações/dia entre a 1ª e a última medição **independente** de um item (observações manuais), em escala log: `log10(1 + views/dia) / 5` (100 mil/dia = 1,0). Medições da API do YouTube são ignoradas | Menos de 2 medições independentes com 12 h de intervalo, ou visualizações indisponíveis |
| Recência | 20% | `0,5 ^ (idade em dias / 14)` da publicação mais recente do grupo | Nenhuma data de publicação conhecida |
| Relevância Pokémon | 20% | Média: título menciona Pokémon (pokemon, ポケモン, 포켓몬, pikachu, nuzlocke…) = 1; só a descrição = 0,6; Palworld = 0,2; nenhuma = 0 | Grupo vazio |
| Originalidade | 15% | `1 / (1 + (criadores − 1) / 3)`: 1 criador = 1,0; 4 = 0,5; 10 = 0,25 | Grupo vazio |
| Lacuna no Brasil | 15% | Pouco explorado = 1,0; Emergente no Brasil = 0,7; Já explorado = 0,2 | “Dados insuficientes” |
| Viabilidade de adaptação | 5% | Avaliação manual (0–1) via `PATCH /api/opportunities/:id` `{ "adaptationFeasibility": 0.8 }` | Até alguém avaliar |

Os pesos ficam em `settings.scoring_weights` e podem ser alterados na tela **Ajustes** ou via `PUT /api/settings/scoring-weights` (todos os fatores, valores entre 0 e 1, soma = 1). As oportunidades são recalculadas na próxima pesquisa (etapa de pontuação, em lotes de 50 grupos).

## Somente evidências independentes (política do YouTube)

Desde o hardening pré-deploy, a pontuação, os grupos, os estágios e a comparação com o Brasil usam **apenas evidências independentes**: importações manuais (observações do Ticos) e, no futuro, fontes cujos termos permitam análise. **Dados da YouTube Data API não alimentam nenhum fator** — nem velocidade de visualizações, nem engajamento, nem rankings derivados — porque a política do YouTube API Services (III.E.4.h) proíbe criar métricas derivadas a partir deles. Eles aparecem no painel apenas como “Dado original do YouTube”. Detalhes em [DATA-SOURCES.md](DATA-SOURCES.md#política-do-youtube-api-services-classificação-e-separação-dos-dados).

Os **pesos não foram alterados**: os fatores já eram genéricos; o que mudou foi a origem permitida dos dados. Consequência prática: sem fonte independente para o Brasil, a comparação com o Brasil fica “Dados insuficientes”; somada à falta de crescimento (sem 2 observações manuais) e de viabilidade (sem avaliação), a cobertura cai para 55% e a pontuação aparece como “Dados insuficientes” — o que é honesto, em vez de usar dados não permitidos.

## Fórmula

```
peso_disponível = Σ pesos dos fatores com dados
cobertura       = peso_disponível / Σ pesos
se cobertura < 0,60 → pontuação = NULL  ("Dados insuficientes")
senão               → pontuação = round(100 × Σ(peso × valor) / peso_disponível)
contribuição(f)     = 100 × peso(f) × valor(f) / peso_disponível
```

- Fatores sem dados são **excluídos** e os demais renormalizados — nunca recebem um valor inventado.
- A soma das contribuições é igual à pontuação (± arredondamento).
- A explicação gravada (`score_breakdown`) traz, por fator: peso, valor, pontos e o motivo em texto. O resumo (`summary`) diz quais fatores faltaram.
- Cobertura mínima: `DEFAULT_MIN_COVERAGE = 0,6`.

Exemplo: sem histórico de métricas (crescimento) e sem avaliação manual (viabilidade), a cobertura é 70% e a pontuação existe, renormalizada sobre os outros quatro fatores. Se também faltar a comparação com o Brasil, a cobertura cai para 55% e o resultado é “Dados insuficientes”.

## Classificações

### Estágio do grupo (`src/modules/discovery/stage.ts`)

| Estágio | Regra (padrões) |
| --- | --- |
| Descoberta individual | Menos de 2 conteúdos ou menos de 2 criadores identificados |
| Formato recorrente | ≥ 2 criadores diferentes |
| Tendência emergente | ≥ 3 criadores e ≥ 50% dos conteúdos publicados nos últimos 30 dias |
| Tendência consolidada | ≥ 6 criadores, ≥ 2 países e ≥ 45 dias entre a primeira e a última publicação |

Criadores sem identificação não contam (evita inflar). Vários vídeos do mesmo criador não fazem uma tendência.

### Lacuna no Brasil (`src/modules/brazil_gap/classify.ts`)

| Classificação | Regra |
| --- | --- |
| Dados insuficientes | Sem evidência classificada por país, ou o Brasil não foi pesquisado na categoria |
| Pouco explorado nas fontes verificadas | Evidência internacional e nenhuma brasileira, com o Brasil pesquisado |
| Emergente no Brasil | 1–2 evidências brasileiras, ou até 5 com ≥ 60% recentes (30 dias) |
| Já explorado | Demais casos com evidência brasileira |

## Agrupamento de conteúdos semelhantes

`src/modules/discovery/similarity.ts`: tokens de título + início da descrição (palavras latinas com 3+ letras sem stopwords; bigramas de caracteres para japonês/coreano/chinês; a própria palavra “Pokémon” é ignorada para não unir tudo). Um conteúdo entra no grupo mais semelhante **da mesma categoria** quando compartilha ≥ 2 tokens e o coeficiente de sobreposição é ≥ 0,5; senão abre um grupo novo. Atribuições existentes não são movidas, mantendo os ids estáveis entre execuções.

## Limitações conhecidas

- As heurísticas (originalidade, similaridade) são aproximações documentadas, não verdades. Revisão humana é esperada.
- Crescimento só aparece a partir da segunda observação independente do mesmo item (12 h de intervalo).
- Itens do YouTube não são pontuados nem agrupados (dado original apenas).
- Um grupo que perdeu todas as evidências independentes volta a “Descoberta individual” com contagem zero e não é pontuado (não é apagado, para preservar o status do fluxo).
