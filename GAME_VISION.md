# MODERN AIR COMBAT — GAME VISION

Versão do documento: 1.0
Projeto: Modern Air Combat
Versão estável de referência: Cycle 3-1

## 1. Visão do jogo

Modern Air Combat é um jogo de combate aéreo que combina imersão cinematográfica, física de voo convincente e jogabilidade arcade acessível.

O objetivo é fazer o jogador sentir que realmente está pilotando uma aeronave de combate, sem exigir conhecimentos técnicos ou transformar a experiência em um simulador cansativo.

A identidade do jogo é:

Realismo na experiência. Arcade na jogabilidade. Imersão no combate.

## 2. Os pilares fundamentais

### 2.1. Sensação de pilotagem

- Física de voo convincente.
- Inércia, aceleração e desaceleração perceptíveis.
- Resposta natural aos comandos.
- Sensação de peso e velocidade da aeronave.
- Assistência de voo configurável.
- Decolagens, manobras e pousos satisfatórios.
- Câmeras que valorizem a imersão.

### 2.2. Sistema avançado de danos

Este deve ser um dos maiores diferenciais do jogo.

Os danos precisam ter consequências visuais e funcionais.

Exemplos:

- Fuselagem com marcas e deformações.
- Asas danificadas afetando estabilidade.
- Motor comprometido causando perda de desempenho.
- Fumaça com intensidade variável.
- Incêndios e falhas visuais.
- Componentes que podem se desprender.
- Vibrações e alterações na resposta da aeronave.
- Efeitos sonoros correspondentes aos danos.

O dano não deve ser apenas uma barra de vida diminuindo.

Cada evento precisa produzir consequências perceptíveis na experiência de pilotagem.

### 2.3. Combate aéreo

- Combates dinâmicos e envolventes.
- Adversários com inteligência artificial convincente.
- Efeitos de impacto satisfatórios.
- Sons e efeitos visuais de alta qualidade.
- Variedade de aeronaves.
- Equipamentos e armamentos inspirados em referências históricas e contemporâneas, adaptados ao equilíbrio do jogo.
- Combates com situações variadas e consequências.

### 2.4. Mundo e cenários

Criar mapas inspirados em regiões geográficas e teatros históricos de conflitos aéreos.

Cada cenário deve ter identidade visual própria:

- Montanhas.
- Oceanos.
- Ilhas.
- Desertos.
- Cidades.
- Bases aéreas.
- Condições climáticas variadas.
- Diferentes períodos do dia.

A inspiração histórica deve ser respeitosa, sem precisar reproduzir integralmente conflitos reais.

### 2.5. Controles e acessibilidade

O jogo precisa ser fácil de aprender e divertido de dominar.

- Controles adaptados para telas sensíveis ao toque.
- Botões bem posicionados.
- Joystick virtual responsivo.
- Sensibilidade configurável.
- Assistência de pilotagem opcional.
- Interface clara.
- Compatibilidade com controles externos quando possível.

O jogador deve conseguir entrar em uma partida e começar a se divertir rapidamente.

## 3. Identidade visual e sonora

O jogo deve buscar uma apresentação cinematográfica e coerente.

Prioridades:

- Cockpit convincente.
- HUD militar estilizado.
- Instrumentos funcionais.
- Sons de motores e alertas.
- Efeitos de turbulência.
- Vibração visual em situações apropriadas.
- Partículas, fumaça e explosões.
- Transições e animações bem trabalhadas.

A apresentação deve contribuir para a imersão, não atrapalhar a leitura da tela.

## 4. Filosofia de desenvolvimento

Toda funcionalidade deve respeitar três perguntas:

1. Isso aumenta a imersão?
2. Isso melhora a experiência de combate?
3. Isso continua divertido e acessível?

Se uma funcionalidade acrescentar realismo, mas tornar o jogo desagradável ou complicado sem necessidade, ela precisa ser repensada.

Não buscar realismo apenas por números e complexidade. Buscar realismo perceptível durante a partida.

## 5. Prioridades de desenvolvimento

Ordem sugerida:

1. Aperfeiçoar a física e a sensação de pilotagem.
2. Desenvolver um sistema modular de danos.
3. Melhorar efeitos visuais e sonoros.
4. Aprimorar a inteligência artificial.
5. Expandir aeronaves e cenários.
6. Desenvolver novos modos de jogo.
7. Otimizar desempenho e controles mobile.

## 6. Requisitos técnicos e qualidade

- Manter boa performance em dispositivos Android.
- Priorizar estabilidade e fluidez.
- Evitar dependências desnecessárias.
- Preservar compatibilidade com GitHub Pages.
- Evitar regressões nas funcionalidades existentes.
- Testar controles em telas pequenas.
- Não comprometer a versão estável para implementar novidades.

## 7. Regras para agentes de IA

Todos os agentes que trabalharem no projeto devem seguir este documento.

- Ler o GAME_VISION.md antes de propor alterações.
- Analisar a arquitetura existente antes de modificar arquivos.
- Não presumir que uma funcionalidade está implementada.
- Não reescrever sistemas inteiros sem necessidade.
- Não remover funcionalidades existentes sem autorização.
- Não misturar versões experimentais com a versão estável.
- Documentar arquivos modificados e problemas encontrados.
- Testar cada atualização antes de considerá-la concluída.

## 8. Política de versões

A Cycle 3-1 é a referência estável atual.

Toda atualização deve:

- Partir da versão estável ou de uma versão experimental aprovada.
- Ser desenvolvida em branch separada.
- Ter relatório de alterações.
- Passar por testes.
- Ser aprovada antes de entrar na versão principal.

A Cycle 4 está descartada e não deve ser reutilizada.

## 9. Objetivo final

Construir um jogo de combate aéreo com identidade própria, que seja visualmente impressionante, tecnicamente consistente, acessível e extremamente satisfatório de jogar.

O jogador não deve apenas controlar um avião.

Ele deve sentir que está pilotando uma aeronave de combate.
